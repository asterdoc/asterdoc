import type { Form } from '@asterdoc/types'
import { describe, expect, it } from 'vitest'
import {
  checkPdfBindingChoices,
  extractPdfData,
  inspectAcroFormFields,
  pdfPrintFailures,
  PdfFieldFillError,
  readPdfPrintProfile,
  renderPdf,
} from '../src/pdf'
import { acroFieldsPdf, acroFormPdf, rawFormPdf } from './pdf-fixtures'

const COMBO = 1 << 17
const EDIT = 1 << 18
const MULTI = 1 << 21

const box = (state: string, y: number) =>
  `/Parent 10 0 R /Subtype /Widget /Rect [20 ${y} 30 ${y + 10}] /P 3 0 R /AS /Off /AP << /N << /${state} null /Off null >> >>`

const yesNo = rawFormPdf(['/FT /Btn /T (answer) /Kids [11 0 R 12 0 R]', box('Y', 50), box('N', 70)], {
  roots: [10],
  annotations: [11, 12],
})

const formOf = (fields: Record<string, unknown>) => ({ kind: 'form', name: 'f', fields }) as unknown as Form
const answer = formOf({
  answer: {
    type: 'enum',
    enum: [
      { value: 'Y', label: 'Yes' },
      { value: 'N', label: 'No' },
    ],
  },
})
const bindings = { answer: 'answer' }

const fill = (template: Uint8Array, value: unknown, form?: Form) =>
  renderPdf({
    template,
    ...(form && { form }),
    data: form ? { fields: { answer: value } } : { answer: value },
    bindings,
  })

async function states(pdf: Uint8Array): Promise<string[]> {
  return [...new TextDecoder('latin1').decode(pdf).matchAll(/\/AS \/(\w+)/g)].map((match) => match[1]!).slice(-2)
}

describe('a checkbox field whose widgets have different on states', () => {
  it('is a choice that names its states', async () => {
    const [field] = await inspectAcroFormFields(yesNo)
    expect(field).toMatchObject({
      type: 'radio',
      options: [
        { value: 'Y', label: 'Y' },
        { value: 'N', label: 'N' },
      ],
    })
    expect(field!.value).toBeUndefined()
  })

  it.each([
    ['Y', ['Y', 'Off']],
    ['N', ['Off', 'N']],
    ['', ['Off', 'Off']],
  ])('selects only the widget "%s" names, and reads it back', async (value, shown) => {
    const filled = await fill(yesNo, value, answer)
    expect(await states(filled)).toEqual(shown)
    const { data } = await extractPdfData({ pdf: filled, form: answer, bindings })
    expect(data.fields).toEqual(value === '' ? {} : { answer: value })
  })

  it('refuses true, which names neither', async () => {
    await expect(fill(yesNo, true)).rejects.toMatchObject({ reason: 'unknown-option', options: ['Y', 'N'] })
  })

  it('keeps an answer that is already there', async () => {
    const filled = await fill(yesNo, 'N')
    const again = await renderPdf({
      template: filled,
      data: { answer: 'Y' },
      bindings,
      preserveWhenFilled: new Set(['answer']),
    })
    expect((await inspectAcroFormFields(again))[0]?.value).toBe('N')
  })
})

describe('a value its PDF field has no state or option for', () => {
  const radio = acroFormPdf([{ kind: 'radio', name: 'answer', states: ['0', '1'] }])
  const checkbox = acroFormPdf([{ kind: 'checkbox', name: 'answer', onState: 'On' }])
  const dropdown = acroFormPdf([{ kind: 'choice', name: 'answer', options: [['CA', 'California'], 'NY'] }])

  it.each<[string, Uint8Array, string, string[]]>([
    ['a radio group', radio, 'yes', ['0', '1']],
    ['a checkbox', checkbox, 'no', ['On']],
    ['a dropdown', dropdown, 'California', ['CA', 'NY']],
  ])('is refused by %s, naming the field, the value and what it can hold', async (_kind, template, value, options) => {
    const error = await fill(template, value).then(
      () => undefined,
      (raw: unknown) => raw,
    )
    expect(error).toBeInstanceOf(PdfFieldFillError)
    expect(error).toMatchObject({ field: 'answer', reason: 'unknown-option', options, paths: ['fields.answer'] })
    expect((error as Error).message).toContain(JSON.stringify(value))
    for (const option of options) expect((error as Error).message).toContain(JSON.stringify(option))
  })

  it('takes true and false in a checkbox with one state, and the name of the state', async () => {
    const value = async (given: unknown) => (await inspectAcroFormFields(await fill(checkbox, given)))[0]?.value
    expect([await value(true), await value('On'), await value(false), await value('Off')]).toEqual([
      true,
      true,
      false,
      false,
    ])
  })

  it('is taken by a combo box a person can type in, and by a dropdown that lists no options', async () => {
    const template = (flags: number, options?: string[]) =>
      acroFieldsPdf([{ name: 'answer', type: 'Ch', flags, rect: [20, 20, 200, 40], ...(options && { options }) }])
    const value = async (pdf: Uint8Array) => (await inspectAcroFormFields(await fill(pdf, 'Other')))[0]?.value
    expect(await value(template(COMBO | EDIT, ['A']))).toEqual(['Other'])
    expect(await value(template(COMBO))).toEqual(['Other'])
    await expect(fill(template(COMBO, ['A']), 'Other')).rejects.toThrow(PdfFieldFillError)
    await expect(fill(template(EDIT, ['A']), 'Other')).rejects.toThrow(PdfFieldFillError)
  })

  it('is found among several selected in a list box', async () => {
    const template = acroFieldsPdf([
      { name: 'answer', type: 'Ch', flags: MULTI, rect: [20, 20, 200, 90], options: ['A', 'B', 'C'] },
    ])
    expect((await inspectAcroFormFields(await fill(template, ['A', 'C'])))[0]?.value).toEqual(['A', 'C'])
    await expect(fill(template, ['A', 'D'])).rejects.toThrow('"D"')
  })

  it('is left out of the message when the field is sensitive', async () => {
    const form = formOf({ answer: { type: 'text', sensitive: true } })
    const error = await fill(radio, '123-45-6789', form).catch((raw: Error) => raw)
    expect((error as Error).message).toContain('fields.answer')
    expect((error as Error).message).not.toContain('123-45-6789')
    const profile = await readPdfPrintProfile({ template: radio, form, bindings })
    const failures = pdfPrintFailures(profile, { data: { fields: { answer: '123-45-6789' } } })
    expect(failures.map((failure) => failure.message)).toEqual([(error as Error).message])
  })
})

describe('checkPdfBindingChoices', () => {
  const check = (template: Uint8Array, form: Form, bound: Record<string, string> = bindings) =>
    checkPdfBindingChoices({ template, form, bindings: bound })
  const options = (...values: string[]) => values.map((value) => ({ value, label: value }))

  it('passes a layer whose values are all states or options of their PDF fields', async () => {
    expect(await check(yesNo, answer)).toEqual([])
    const several = acroFormPdf([
      { kind: 'checkbox', name: 'a' },
      { kind: 'checkbox', name: 'b' },
      { kind: 'choice', name: 'c', options: ['x', 'y'] },
      { kind: 'radio', name: 'd', states: ['1', '2', '3'] },
    ])
    const form = formOf({
      yes: { type: 'boolean' },
      pick: { type: 'multiselect', enum: options('x', 'y') },
      one: { type: 'enum', enum: options('x', 'y') },
      stars: { type: 'rating', max: 3 },
    })
    expect(await check(several, form, { a: 'yes', b: 'pick:x', c: 'one', d: 'stars' })).toEqual([])
  })

  it('lists the values a binding can give and its PDF field cannot hold', async () => {
    const form = formOf({ answer: { type: 'enum', enum: options('Y', 'Maybe', 'No') } })
    expect(await check(yesNo, form)).toEqual([
      expect.objectContaining({ field: 'answer', path: 'fields.answer', values: ['Maybe', 'No'], options: ['Y', 'N'] }),
    ])
    expect(await check(yesNo, formOf({ answer: { type: 'boolean' } }))).toEqual([
      expect.objectContaining({ values: [true, false] }),
    ])
    expect(await check(yesNo, answer, { answer: 'answer:Y' })).toEqual([
      expect.objectContaining({ values: [true, false] }),
    ])
  })

  it('agrees with filling about every value it lists', async () => {
    const template = acroFormPdf([{ kind: 'choice', name: 'answer', options: ['A', 'B'] }])
    const form = formOf({ answer: { type: 'multiselect', enum: options('A', 'B', 'C') } })
    const [issue] = await check(template, form)
    expect(issue!.values).toEqual([['C'], ['A', 'B']])
    for (const value of issue!.values) await expect(fill(template, value, form)).rejects.toThrow(PdfFieldFillError)
    await expect(fill(template, ['A'], form)).resolves.toBeDefined()
  })

  it('leaves out a binding whose values cannot be listed', async () => {
    expect(await check(yesNo, formOf({ answer: { type: 'text' } }))).toEqual([])
  })
})
