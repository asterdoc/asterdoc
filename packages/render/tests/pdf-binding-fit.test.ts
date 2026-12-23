/**
 * The authoring check finds bindings whose values cannot fill their PDF text
 * fields, measuring with the same layout code filling uses.
 *
 * Each overflow the check reports is confirmed by filling: the widest value it
 * names fails with the same reason, and a value it passes fills.
 */

import { describe, expect, it } from 'vitest'
import type { Bindings, Form, FormField } from '@asterdoc/types'
import { checkPdfBindingFit, PdfFieldFillError, renderPdf, TYPICAL_TEXT } from '../src/pdf'
import { analyzePattern } from '../src/pdf/pattern-bounds'
import { syntheticFont } from './font-fixtures'
import { acroFieldsPdf, pagePdf, type FixtureField } from './pdf-fixtures'

const COMB = 1 << 24
const MULTILINE = 1 << 12

/** The first `length` characters of the repeated typical text. */
const typical = (length: number) => TYPICAL_TEXT.repeat(Math.ceil(length / TYPICAL_TEXT.length)).slice(0, length)

const formOf = (fields: Record<string, FormField>): Form =>
  ({ kind: 'form', name: 'fit', version: '1.0.0', title: 'Fit', fields }) as Form

/** A text field `name` whose box is `width` × `height` points, at the origin of a page. */
const box = (name: string, width: number, height: number, extra: Partial<FixtureField> = {}): FixtureField => ({
  name,
  rect: [20, 20, 20 + width, 20 + height],
  ...extra,
})

async function check(fields: FixtureField[], form: Form, bindings?: Bindings, layerFont?: Uint8Array) {
  return checkPdfBindingFit({
    template: acroFieldsPdf(fields),
    form,
    ...(bindings && { bindings }),
    ...(layerFont && { layerFont: { bytes: layerFont, source: 'layer.ttf' } }),
  })
}

async function fillFails(fields: FixtureField[], form: Form, bindings: Bindings, data: Record<string, unknown>) {
  const error = await renderPdf({ template: acroFieldsPdf(fields), form, data, bindings }).then(
    () => undefined,
    (caught: unknown) => caught,
  )
  return error instanceof PdfFieldFillError ? error.reason : undefined
}

describe('checkPdfBindingFit', () => {
  it('passes a bounded text field whose widest value fits its box', async () => {
    const form = formOf({ name: { type: 'text', maxLength: 10 } })
    expect(await check([box('name', 200, 14)], form, { name: 'name' })).toEqual([])
  })

  it('reports a maxLength whose typical value cannot fit the box at the minimum size, as filling does', async () => {
    const fields = [box('amountSource', 48, 12)]
    const form = formOf({ amountSource: { type: 'text', maxLength: 200 } })
    const issues = await check(fields, form, { amountSource: 'amountSource' })
    expect(issues).toEqual([
      expect.objectContaining({
        field: 'amountSource',
        paths: ['fields.amountSource'],
        severity: 'error',
        reason: 'overflow',
        value: 'typical',
        limit: 6,
        length: 200,
      }),
    ])
    expect(issues[0]!.message).toContain('the typical value fields.amountSource accepts under maxLength 200')
    expect(issues[0]!.message).toContain('48 × 12 pt box')
    expect(await fillFails(fields, form, { amountSource: 'amountSource' }, { amountSource: typical(200) })).toBe(
      'overflow',
    )
  })

  it('checks a fields.-prefixed binding as the bare path, and a split part with space after its colon', async () => {
    const fields = [box('amountSource', 48, 12)]
    const form = formOf({ amountSource: { type: 'text', maxLength: 200 } })
    expect(await check(fields, form, { amountSource: 'fields.amountSource' })).toEqual([
      expect.objectContaining({ paths: ['fields.amountSource'], reason: 'overflow', severity: 'error' }),
    ])
    expect(await check(fields, form, { amountSource: 'fields.amountSource: 1' })).toEqual([
      expect.objectContaining({ reason: 'overflow', severity: 'error' }),
    ])
  })

  it('refuses a binding it cannot parse instead of skipping it', async () => {
    const form = formOf({ first: { type: 'text', maxLength: 10 }, last: { type: 'text', maxLength: 10 } })
    await expect(check([box('name', 200, 14)], form, { name: 'first, last' })).rejects.toThrow(
      'joins several paths with a comma',
    )
    await expect(
      check([box('name', 200, 14)], form, { name: { template: '{{#if fields.first != null}}{{fields.first}}' } }),
    ).rejects.toThrow('has a template that does not parse')
  })

  it('warns when a typical value fits but the widest value, all W, does not', async () => {
    // Ten typical characters fit a 40 pt box at 6 pt in Helvetica; ten of `W` do not.
    const fields = [box('code', 40, 12)]
    const form = formOf({ code: { type: 'text', maxLength: 10 } })
    const issues = await check(fields, form, { code: 'code' })
    expect(issues).toEqual([
      expect.objectContaining({ severity: 'warning', reason: 'overflow', value: 'widest', length: 10 }),
    ])
    expect(issues[0]!.message).toContain('"WWWWWWWWWW"')
    expect(await fillFails(fields, form, { code: 'code' }, { code: typical(10) })).toBeUndefined()
    expect(await fillFails(fields, form, { code: 'code' }, { code: 'W'.repeat(10) })).toBe('overflow')
  })

  it('measures a pattern with the characters it allows', async () => {
    const form = formOf({ code: { type: 'text', maxLength: 10, pattern: '^\\d{10}$' } })
    expect(await check([box('code', 40, 12)], form, { code: 'code' })).toEqual([])
  })

  it('measures with the font the layer declares', async () => {
    // Every glyph of the synthetic font is 600 units wide; Helvetica's W is 944.
    const font = syntheticFont({
      name: 'Narrow',
      characters: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789',
    })
    const fields = [box('code', 50, 12)]
    const form = formOf({ code: { type: 'text', maxLength: 10 } })
    expect(await check(fields, form, { code: 'code' })).toEqual([
      expect.objectContaining({ severity: 'warning', value: 'widest' }),
    ])
    expect(await check(fields, form, { code: 'code' }, font)).toEqual([])
  })

  it('passes a maxLength whose typical and widest values both fit', async () => {
    const form = formOf({ code: { type: 'text', maxLength: 6 } })
    expect(await check([box('code', 40, 12)], form, { code: 'code' })).toEqual([])
  })

  it('reports a comb field with fewer boxes than a pattern allows characters', async () => {
    const fields = [box('ssn', 180, 14, { flags: COMB, maxLen: 9 })]
    const form = formOf({ ssn: { type: 'text', pattern: '^\\d{3}-\\d{2}-\\d{4}$' } })
    const issues = await check(fields, form, { ssn: 'ssn' })
    expect(issues).toEqual([
      expect.objectContaining({ severity: 'error', reason: 'comb-length', limit: 9, length: 11 }),
    ])
    expect(issues[0]!.message).toContain('9 comb boxes')
    expect(await fillFails(fields, form, { ssn: 'ssn' }, { ssn: '123-45-6789' })).toBe('comb-length')
  })

  it('passes a comb field whose boxes hold every character the pattern allows', async () => {
    const form = formOf({ ssn: { type: 'text', pattern: '^\\d{9}$' } })
    expect(await check([box('ssn', 180, 14, { flags: COMB, maxLen: 9 })], form, { ssn: 'ssn' })).toEqual([])
  })

  it('checks a split binding against the matching part of the pattern', async () => {
    const fields = [
      box('ssnArea', 60, 14, { flags: COMB, maxLen: 3 }),
      box('ssnSerial', 60, 14, { flags: COMB, maxLen: 3 }),
    ]
    const form = formOf({ ssn: { type: 'text', pattern: '^\\d{3}-\\d{2}-\\d{4}$' } })
    const issues = await check(fields, form, { ssnArea: 'ssn:1', ssnSerial: 'ssn:3' })
    expect(issues).toEqual([
      expect.objectContaining({ field: 'ssnSerial', reason: 'comb-length', limit: 3, length: 4 }),
    ])
    expect(issues[0]!.message).toContain('(part 3)')
    expect(await fillFails(fields, form, { ssnSerial: 'ssn:3' }, { ssn: '123-45-6789' })).toBe('comb-length')
  })

  it('bounds a split part by the whole maxLength when the pattern does not fix the parts', async () => {
    const fields = [box('part', 60, 14, { flags: COMB, maxLen: 3 })]
    const form = formOf({ ref: { type: 'text', maxLength: 7 } })
    expect(await check(fields, form, { part: 'ref:1' })).toEqual([
      expect.objectContaining({ reason: 'comb-length', length: 7 }),
    ])
  })

  it('reports an enum option value too wide for its box', async () => {
    const fields = [box('status', 30, 12)]
    const form = formOf({ status: { type: 'enum', enum: [{ value: 'A' }, { value: 'WITHDRAWN_BY_APPLICANT' }] } })
    const issues = await check(fields, form, { status: 'status' })
    expect(issues).toEqual([expect.objectContaining({ reason: 'overflow', severity: 'error' })])
    expect(issues[0]!.message).toContain('the longest value fields.status accepts under its widest option value')
    expect(issues[0]!.message).toContain('WITHDRAWN_BY_APPLICANT')
    expect(await fillFails(fields, form, { status: 'status' }, { status: 'WITHDRAWN_BY_APPLICANT' })).toBe('overflow')
  })

  it('passes enum option values that fit, and ignores a qualified binding that fills a checkbox', async () => {
    const form = formOf({ status: { type: 'enum', enum: [{ value: 'A' }, { value: 'B' }] } })
    expect(
      await check([box('status', 30, 12), box('statusA', 4, 4)], form, { status: 'status', statusA: 'status:A' }),
    ).toEqual([])
  })

  it('checks a multiselect by its widest allowed selection', async () => {
    const values = [{ value: 'alpha' }, { value: 'bravo' }, { value: 'charlie' }]
    const fields = [box('picks', 40, 12)]
    expect(
      await check(fields, formOf({ picks: { type: 'multiselect', enum: values, max: 1 } }), { picks: 'picks' }),
    ).toEqual([])
    expect(await check(fields, formOf({ picks: { type: 'multiselect', enum: values } }), { picks: 'picks' })).toEqual([
      expect.objectContaining({ reason: 'overflow' }),
    ])
  })

  it('lets a multiline field wrap the widest value over its lines', async () => {
    const form = formOf({ notes: { type: 'text', maxLength: 200 } })
    expect(await check([box('notes', 200, 100, { flags: MULTILINE })], form, { notes: 'notes' })).toEqual([])
    expect(await check([box('notes', 200, 14)], form, { notes: 'notes' })).toEqual([
      expect.objectContaining({ severity: 'error', reason: 'overflow' }),
    ])
  })

  it('does not hold free text with no maxLength to the size of a box with no MaxLen', async () => {
    const fields = [box('memo', 100, 12)]
    expect(await check(fields, formOf({ memo: { type: 'text' } }), { memo: 'memo' })).toEqual([])
    expect(await check(fields, formOf({ memo: { type: 'email' } }), { memo: 'memo' })).toEqual([])
    expect(await check(fields, formOf({ memo: { type: 'text', maxLength: 200 } }), { memo: 'memo' })).toEqual([
      expect.objectContaining({ severity: 'error', reason: 'overflow' }),
    ])
  })

  it('warns when free text with no maxLength fills a box with its own MaxLen or comb boxes', async () => {
    const form = formOf({ memo: { type: 'text' } })
    const capped = await check([box('memo', 100, 12, { maxLen: 30 })], form, { memo: 'memo' })
    expect(capped).toEqual([
      expect.objectContaining({ severity: 'warning', reason: 'max-length', limit: 30, paths: ['fields.memo'] }),
    ])
    expect(capped[0]!.message).toContain("more characters than the field's MaxLen of 30")
    const combed = await check([box('memo', 100, 12, { flags: COMB, maxLen: 9 })], form, { memo: 'memo' })
    expect(combed).toEqual([
      expect.objectContaining({ severity: 'warning', reason: 'comb-length', limit: 9, paths: ['fields.memo'] }),
    ])
    expect(combed[0]!.message).toContain("more characters than the field's 9 comb boxes")
  })

  it('checks a number at the text it prints, with its grouping separator', async () => {
    const form = formOf({ count: { type: 'number', min: 0, max: 99999, step: 1 } })
    const fields = [box('count', 100, 14, { flags: COMB, maxLen: 5 })]
    const issues = await check(fields, form, { count: 'count' })
    expect(issues).toEqual([
      expect.objectContaining({ field: 'count', severity: 'error', reason: 'comb-length', limit: 5, length: 6 }),
    ])
    expect(issues[0]!.message).toContain(
      'the longest value fields.count accepts under min 0 and max 99999 (6 characters: "99,999")',
    )
    expect(await fillFails(fields, form, { count: 'count' }, { count: 99999 })).toBe('comb-length')
    expect(await check([box('count', 100, 14, { flags: COMB, maxLen: 6 })], form, { count: 'count' })).toEqual([])
  })

  it('checks a number at its sign and the fraction digits its step allows', async () => {
    const fields = [box('amount', 100, 14, { flags: COMB, maxLen: 6 })]
    expect(
      await check(fields, formOf({ amount: { type: 'number', min: -9999, max: 0, step: 1 } }), { amount: 'amount' }),
    ).toEqual([])
    expect(
      await check(
        [box('amount', 100, 14, { flags: COMB, maxLen: 5 })],
        formOf({ amount: { type: 'number', min: -9999, max: 0, step: 1 } }),
        { amount: 'amount' },
      ),
    ).toEqual([expect.objectContaining({ reason: 'comb-length', length: 6 })])
    const cents = formOf({ amount: { type: 'number', min: 0, max: 999, step: 0.01 } })
    expect(await check(fields, cents, { amount: 'amount' })).toEqual([])
    const narrow = [box('amount', 100, 14, { flags: COMB, maxLen: 5 })]
    const issues = await check(narrow, cents, { amount: 'amount' })
    expect(issues).toEqual([expect.objectContaining({ reason: 'comb-length', length: 6 })])
    expect(issues[0]!.message).toContain('"998.99"')
    expect(await fillFails(narrow, cents, { amount: 'amount' }, { amount: 998.99 })).toBe('comb-length')
    const free = await check(fields, formOf({ amount: { type: 'number', min: 0, max: 999 } }), { amount: 'amount' })
    expect(free).toEqual([expect.objectContaining({ reason: 'comb-length', length: 7 })])
    expect(free[0]!.message).toContain('"998.999"')
  })

  it('checks money of one currency at the text it prints, and skips money of any currency', async () => {
    const fee = { type: 'money', currency: 'USD', min: 0, max: 99999.99 } as const
    const fields = [box('fee', 100, 14, { flags: COMB, maxLen: 9 })]
    const issues = await check(fields, formOf({ fee }), { fee: 'fee' })
    expect(issues).toEqual([expect.objectContaining({ reason: 'comb-length', length: 10 })])
    expect(issues[0]!.message).toContain('"$99,999.99"')
    expect(await check([box('fee', 100, 14, { flags: COMB, maxLen: 10 })], formOf({ fee }), { fee: 'fee' })).toEqual([])
    expect(await check(fields, formOf({ fee: { type: 'money', min: 0, max: 99999.99 } }), { fee: 'fee' })).toEqual([])
  })

  it('warns about a number with no min or no max, which bounds its length', async () => {
    const fields = [box('count', 100, 14)]
    const above = await check(fields, formOf({ count: { type: 'number', min: 0 } }), { count: 'count' })
    expect(above).toEqual([
      expect.objectContaining({ severity: 'warning', reason: 'unbounded', paths: ['fields.count'] }),
    ])
    expect(above[0]!.message).toContain('has no max that bounds its length')
    expect(
      (await check(fields, formOf({ count: { type: 'number', max: 9 } }), { count: 'count' }))[0]!.message,
    ).toContain('has no min that bounds')
    expect((await check(fields, formOf({ count: { type: 'number' } }), { count: 'count' }))[0]!.message).toContain(
      'has no min or max that bounds',
    )
    expect(await check(fields, formOf({ count: { type: 'number', min: 0, max: 9 } }), { count: 'count' })).toEqual([])
  })

  it('warns when a value has more characters than the MaxLen of a box that is not a comb', async () => {
    const form = formOf({ name: { type: 'text', maxLength: 12 } })
    expect(await check([box('name', 300, 14, { maxLen: 12 })], form, { name: 'name' })).toEqual([])
    const issues = await check([box('name', 300, 14, { maxLen: 10 })], form, { name: 'name' })
    expect(issues).toEqual([
      expect.objectContaining({ field: 'name', severity: 'warning', reason: 'max-length', limit: 10, length: 12 }),
    ])
    expect(issues[0]!.message).toContain("has more characters than the field's MaxLen of 10")
    expect(await check([box('name', 300, 14)], form, { name: 'name' })).toEqual([])
  })

  it("does not hold a maxLength of the box's own MaxLen to the box size; a long value is refused when it is given", async () => {
    const own = [box('name', 174, 12, { maxLen: 255 })]
    const form = formOf({ name: { type: 'text', maxLength: 255 } })
    expect(await check(own, form, { name: 'name' })).toEqual([])
    expect(await check([box('name', 174, 12, { maxLen: 300 })], form, { name: 'name' })).toEqual([])
    expect(await fillFails(own, form, { name: 'name' }, { name: typical(61) })).toBeUndefined()
    expect(await fillFails(own, form, { name: 'name' }, { name: typical(255) })).toBe('overflow')
  })

  it('takes the MaxLen of one row of a list as the limit of every row, whose boxes may have none', async () => {
    const rows = (maxLength: number) =>
      formOf({
        rows: {
          type: 'list',
          maxItems: 2,
          item: { type: 'fieldset', fields: { name: { type: 'text', maxLength } } },
        } as FormField,
      })
    const fields = [box('first', 174, 12), box('second', 174, 12, { maxLen: 255 })]
    const bindings = { first: 'rows[0].name', second: 'rows[1].name' }
    expect(await check(fields, rows(255), bindings)).toEqual([])
    expect(await check(fields, rows(255), { first: 'rows[0].name', second: 'rows.1.name' })).toEqual([])
    expect(await check(fields, rows(256), bindings)).toEqual([
      expect.objectContaining({ field: 'first', severity: 'error', reason: 'overflow' }),
      expect.objectContaining({ field: 'second', severity: 'warning', reason: 'max-length', limit: 255 }),
    ])
    expect(
      await check(fields, rows(255), { first: 'rows[0].name', second: { template: '{{fields.rows[1].name}}!' } }),
    ).toEqual([
      expect.objectContaining({ field: 'first', severity: 'error', reason: 'overflow' }),
      expect.objectContaining({ field: 'second', severity: 'error', reason: 'overflow' }),
    ])
  })

  it("warns when a maxLength is above the box's own MaxLen, and does not call it an overflow", async () => {
    const form = formOf({ name: { type: 'text', maxLength: 256 } })
    const issues = await check([box('name', 174, 12, { maxLen: 255 })], form, { name: 'name' })
    expect(issues).toEqual([
      expect.objectContaining({ severity: 'warning', reason: 'max-length', limit: 255, length: 256 }),
    ])
  })

  it('still refuses a maxLength in a box with no MaxLen, a pattern, a mask, or a comb that cannot print', async () => {
    const stated = await check([box('name', 174, 12)], formOf({ name: { type: 'text', maxLength: 255 } }), {
      name: 'name',
    })
    expect(stated).toEqual([expect.objectContaining({ severity: 'error', reason: 'overflow', value: 'typical' })])
    const code = formOf({ code: { type: 'text', maxLength: 10, pattern: '^\\d{10}$' } })
    expect(await check([box('code', 20, 12, { maxLen: 10 })], code, { code: 'code' })).toEqual([
      expect.objectContaining({ severity: 'error', reason: 'overflow' }),
    ])
    const masked = formOf({ ssn: { type: 'text', mask: '###-##-####' } })
    expect(await check([box('ssn', 20, 12, { maxLen: 11 })], masked, { ssn: 'ssn' })).toEqual([
      expect.objectContaining({ severity: 'error', reason: 'overflow' }),
    ])
    const comb = formOf({ ref: { type: 'text', maxLength: 10 } })
    expect(await check([box('ref', 20, 12, { flags: COMB, maxLen: 10 })], comb, { ref: 'ref' })).toEqual([
      expect.objectContaining({ severity: 'error', reason: 'overflow' }),
    ])
    const template = { template: 'Name: {{fields.name}}' }
    expect(
      await check([box('name', 174, 12, { maxLen: 255 })], formOf({ name: { type: 'text', maxLength: 200 } }), {
        name: template,
      }),
    ).toEqual([expect.objectContaining({ severity: 'error', reason: 'overflow' })])
  })

  it('checks a template binding at the text it prints: each value and the text between them', async () => {
    const form = formOf({ city: { type: 'text', maxLength: 20 }, state: { type: 'text', maxLength: 2 } })
    const place = { template: '{{fields.city}}, {{fields.state}}' }
    expect(await check([box('place', 300, 14)], form, { place })).toEqual([])
    const issues = await check([box('place', 60, 12)], form, { place })
    expect(issues).toEqual([
      expect.objectContaining({
        reason: 'overflow',
        binding: place.template,
        paths: ['fields.city', 'fields.state'],
        length: 24,
      }),
    ])
    expect(issues[0]!.message).toContain(
      'the typical text the template prints from fields.city, fields.state (24 characters',
    )
    expect(await fillFails([box('place', 60, 12)], form, { place }, { city: typical(20), state: 'IL' })).toBe(
      'overflow',
    )
  })

  it('counts the text of a template itself', async () => {
    const form = formOf({ code: { type: 'text', maxLength: 10, pattern: '^\\d{10}$' } })
    expect(await check([box('code', 40, 12)], form, { code: { template: '{{fields.code}}' } })).toEqual([])
    expect(await check([box('code', 40, 12)], form, { code: { template: 'Number {{fields.code}}' } })).toEqual([
      expect.objectContaining({ severity: 'error', reason: 'overflow', length: 17 }),
    ])
  })

  it("checks the text of every combination of a template's blocks", async () => {
    const digits = { type: 'text', maxLength: 10, pattern: '^\\d{10}$' } as const
    const form = formOf({ first: digits, second: digits })
    const optional = { template: '{{fields.first}}{{#if fields.second != null}}, {{fields.second}}{{/if}}' }
    expect(await check([box('both', 40, 12)], form, { both: optional })).toEqual([
      expect.objectContaining({
        severity: 'error',
        reason: 'overflow',
        paths: ['fields.first', 'fields.second'],
        length: 22,
      }),
    ])
    expect(await check([box('both', 80, 12)], form, { both: optional })).toEqual([])
    const either = { template: '{{#if fields.second != null}}{{fields.second}}{{else}}{{fields.first}}{{/if}}' }
    expect(await check([box('both', 40, 12)], form, { both: either })).toEqual([])
  })

  it("measures a template's own text in the case the binding prints it", async () => {
    const form = formOf({ code: { type: 'text', maxLength: 2, pattern: '^\\d{2}$' } })
    const lower = { template: 'iiiiiiiiiiiiiiiiiiii{{fields.code}}' }
    expect(await check([box('code', 40, 12)], form, { code: lower })).toEqual([])
    expect(await check([box('code', 40, 12)], form, { code: { ...lower, format: { case: 'upper' } } })).toEqual([
      expect.objectContaining({ reason: 'overflow' }),
    ])
  })

  it('checks a placeholder under its own format modifiers and part', async () => {
    const form = formOf({
      dob: { type: 'date' },
      kind: { type: 'enum', enum: [{ value: 'a', label: 'A long label for the first option' }] },
    })
    expect(
      await check([box('year', 30, 12)], form, { year: { template: '{{fields.dob | date.pattern="YYYY"}}' } }),
    ).toEqual([])
    expect(
      await check([box('year', 8, 12)], form, { year: { template: '{{fields.dob | date.pattern="YYYY"}}' } }),
    ).toEqual([expect.objectContaining({ reason: 'overflow', length: 4 })])
    expect(await check([box('kind', 30, 12)], form, { kind: { template: '{{fields.kind}}' } })).toEqual([])
    expect(
      await check([box('kind', 30, 12)], form, { kind: { template: '{{fields.kind | choice.display="label"}}' } }),
    ).toEqual([expect.objectContaining({ reason: 'overflow' })])
  })

  it('does not check a template that prints a computed value', async () => {
    const form = formOf({ city: { type: 'text', maxLength: 200 } })
    expect(await check([box('place', 20, 12)], form, { place: { template: '{{upper(fields.city)}}' } })).toEqual([])
  })

  it('leaves a template with free text alone, and warns once when its box has a MaxLen', async () => {
    const form = formOf({ memo: { type: 'text' }, code: { type: 'text', maxLength: 4 } })
    const bindings = (maxLen?: number) =>
      check([box('memo', 100, 12, maxLen === undefined ? {} : { maxLen })], form, {
        memo: { template: '{{fields.code}}: {{fields.memo}}{{#if fields.code != null}} ({{fields.memo}}){{/if}}' },
      })
    expect(await bindings()).toEqual([])
    expect(await bindings(40)).toEqual([
      expect.objectContaining({ severity: 'warning', reason: 'max-length', limit: 40, paths: ['fields.memo'] }),
    ])
  })

  it('warns about a number with no max in a template, even beside free text', async () => {
    const form = formOf({ memo: { type: 'text' }, count: { type: 'number', min: 0 } })
    expect(
      await check([box('memo', 100, 12)], form, { memo: { template: '{{fields.memo}} {{fields.count}}' } }),
    ).toEqual([expect.objectContaining({ severity: 'warning', reason: 'unbounded', paths: ['fields.count'] })])
  })

  it('fills same-named fields when the layer declares no bindings', async () => {
    expect(
      await check([box('amountSource', 48, 12)], formOf({ amountSource: { type: 'text', maxLength: 200 } })),
    ).toEqual([expect.objectContaining({ field: 'amountSource', reason: 'overflow' })])
  })

  it('has nothing to check in a PDF without an AcroForm', async () => {
    expect(
      await checkPdfBindingFit({
        template: pagePdf([[612, 792]]),
        form: formOf({ a: { type: 'text', maxLength: 500 } }),
      }),
    ).toEqual([])
  })
})

describe('analyzePattern', () => {
  const length = (text: string) => text.length
  const first = () => 'x'

  it('bounds lengths through classes, groups, alternation, and quantifiers', () => {
    expect(analyzePattern('^\\d{3}-\\d{2}-\\d{4}$')!.shape(length, first).maxLength).toBe(11)
    expect(analyzePattern('^(?:[A-Z]{2}|\\d{5})(-\\d{4})?$')!.shape(length, first).maxLength).toBe(10)
    expect(analyzePattern('^[^@]+@example\\.com$')!.shape(length, first).maxLength).toBe(Infinity)
  })

  it('splits a pattern on fixed hyphens, and declines when a hyphen can fall anywhere', () => {
    expect(analyzePattern('^\\d{3}-\\d{2}-\\d{4}$')!.part(2, length, first)!.maxLength).toBe(4)
    expect(analyzePattern('^[A-Z]{2}-\\d{3}$')!.part(1, length, (set) => (set.any ? '?' : set.chars[0]!))!.value).toBe(
      '000',
    )
    expect(analyzePattern('^[\\d-]{11}$')!.part(0, length, first)).toBeUndefined()
  })

  it('leaves a pattern outside the supported subset unanalyzed', () => {
    expect(analyzePattern('^(a)\\1$')).toBeUndefined()
  })
})
