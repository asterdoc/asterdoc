import type { DefsSection } from '@asterdoc/types'
import { describe, expect, it } from 'vitest'
import { pdfBindingPages, PdfBindingSyntaxError } from '../src/pdf'
import { assemblePdf, pagePdf } from './pdf-fixtures'

const twoPages = assemblePdf([
  { id: 1, body: '<< /Type /Catalog /Pages 2 0 R /AcroForm 12 0 R >>' },
  { id: 2, body: '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>' },
  {
    id: 3,
    body: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << >> /Annots [5 0 R 6 0 R 10 0 R] >>',
  },
  {
    id: 4,
    body: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << >> /Annots [7 0 R 8 0 R 11 0 R] >>',
  },
  { id: 5, body: '<< /FT /Tx /T (name) /Subtype /Widget /Rect [20 20 120 40] /P 3 0 R >>' },
  { id: 6, body: '<< /FT /Tx /T (city) /Subtype /Widget /Rect [20 60 120 80] /P 3 0 R >>' },
  { id: 7, body: '<< /FT /Tx /T (receipt) /Subtype /Widget /Rect [20 20 120 40] >>' },
  { id: 8, body: '<< /FT /Btn /T (agree) /Subtype /Widget /Rect [20 60 40 80] /P 4 0 R >>' },
  { id: 9, body: '<< /FT /Tx /T (total) /Kids [10 0 R 11 0 R] >>' },
  { id: 10, body: '<< /Parent 9 0 R /Subtype /Widget /Rect [20 100 120 120] /P 3 0 R >>' },
  { id: 11, body: '<< /Parent 9 0 R /Subtype /Widget /Rect [20 100 120 120] /P 4 0 R >>' },
  { id: 12, body: '<< /Fields [5 0 R 6 0 R 7 0 R 8 0 R 9 0 R] >>' },
])

describe('pdfBindingPages', () => {
  it('gives the page of each bound path, without the fields root', async () => {
    const pages = await pdfBindingPages({
      template: twoPages,
      bindings: { name: 'fields.name', agree: 'agree', receipt: 'parties.client.name' },
    })
    expect([...pages]).toEqual([
      ['name', [1]],
      ['agree', [2]],
      ['parties.client.name', [2]],
    ])
  })

  it('reads the page from the page that lists a widget when the widget does not name its page', async () => {
    expect(
      (await pdfBindingPages({ template: twoPages, bindings: { receipt: 'receiptNumber' } })).get('receiptNumber'),
    ).toEqual([2])
  })

  it('gives every page of a field with a widget on each', async () => {
    expect((await pdfBindingPages({ template: twoPages, bindings: { total: 'total' } })).get('total')).toEqual([1, 2])
  })

  it('gives every page a path prints on, across bindings, in page order', async () => {
    const pages = await pdfBindingPages({
      template: twoPages,
      bindings: { agree: 'status:yes', name: 'status:no', receipt: 'ssn:1', city: 'ssn:2' },
    })
    expect(pages.get('status')).toEqual([1, 2])
    expect(pages.get('ssn')).toEqual([1, 2])
  })

  it('gives each path a template prints the page of its field', async () => {
    const pages = await pdfBindingPages({
      template: twoPages,
      bindings: {
        receipt: { template: '{{fields.home.locality}}, {{fields.home.region}}' },
        name: { path: 'home.line1' },
      },
    })
    expect([...pages]).toEqual([
      ['home.locality', [2]],
      ['home.region', [2]],
      ['home.line1', [1]],
    ])
  })

  it('leaves out a binding whose field the PDF does not have, and a PDF with no form', async () => {
    expect([...(await pdfBindingPages({ template: twoPages, bindings: { missing: 'name' } }))]).toEqual([])
    expect([...(await pdfBindingPages({ template: pagePdf([[300, 300]]), bindings: { name: 'name' } }))]).toEqual([])
  })

  it('gives the path of a list row the same form from a template as from a path', async () => {
    const pages = await pdfBindingPages({
      template: twoPages,
      bindings: {
        name: { template: '{{fields.designees[1].name}} {{parties.witness[0].name}}' },
        receipt: 'designees[1].name',
      },
    })
    expect([...pages]).toEqual([
      ['designees[1].name', [1, 2]],
      ['parties.witness[0].name', [1]],
    ])
  })

  it('refuses a binding it cannot parse', async () => {
    await expect(pdfBindingPages({ template: twoPages, bindings: { name: 'first, last' } })).rejects.toThrow(
      PdfBindingSyntaxError,
    )
  })
})

describe('pdfBindingPages for a box that prints a computed value', () => {
  const pagesOf = async (defs: DefsSection, bound = 'defs.box') => {
    const pages = await pdfBindingPages({ template: twoPages, bindings: { receipt: bound }, defs })
    return Object.fromEntries([...pages].filter(([path]) => !path.startsWith('defs.')))
  }
  const text = (value: string) => ({ type: 'string' as const, value })

  it('gives a phone its page when the box prints part of its number', async () => {
    const box = text('isEmpty(fields.mobile) ? null : substring(fields.mobile.number, 2)')
    expect(await pagesOf({ box })).toEqual({ 'mobile.number': [2] })
  })

  it('gives a choice its page when the box prints a literal for each answer', async () => {
    expect(await pagesOf({ box: text('fields.sex == "female" ? "1" : "2"') })).toEqual({ sex: [2] })
  })

  it('follows a computed value that reads another one', async () => {
    const defs = {
      box: text('isEmpty(cityLine) ? "N/A" : cityLine'),
      cityLine: text('fields.home.city + ", " + fields.home.state'),
    }
    expect(await pagesOf(defs)).toEqual({ 'home.city': [2], 'home.state': [2] })
  })

  it('gives each value that can be the outcome of a condition or a fallback its page', async () => {
    const box = text('fields.kind == "a" ? coalesce(fields.first, trim(fields.second)) : fields.rows[1].name')
    expect(await pagesOf({ box })).toEqual({ first: [2], second: [2], 'rows[1].name': [2] })
  })

  it('gives the one input of a calculation its page', async () => {
    const box = { type: 'number' as const, value: 'floor(fields.fee.amount)' }
    expect(await pagesOf({ box })).toEqual({ 'fee.amount': [2] })
  })

  it('gives no page to a field that only decides whether another value prints', async () => {
    expect(await pagesOf({ box: text('fields.filerType == "joint" ? fields.spouseName : null') })).toEqual({
      spouseName: [2],
    })
    expect(await pagesOf({ box: text('fields.isJoint ? fields.spouseName : null') })).toEqual({ spouseName: [2] })
  })

  it('gives no page to the inputs of a total, whose own values never print', async () => {
    const defs = {
      box: { type: 'number' as const, value: 'coalesce(fields.wages, 0) + subtotal' },
      subtotal: { type: 'number' as const, value: 'fields.tips * 2' },
    }
    expect(await pagesOf(defs)).toEqual({})
  })

  it('gives no page to the numbers that a text adds or rounds', async () => {
    expect(await pagesOf({ box: text('floor(fields.fee) + " " + fields.name') })).toEqual({ name: [2] })
    const total = text('"Total: " + (fields.wages.amount + coalesce(fields.tips.amount, 0))')
    expect(await pagesOf({ box: total })).toEqual({})
    expect(await pagesOf({ box: text('fields.wages.amount + " and " + fields.tips.amount') })).toEqual({
      'wages.amount': [2],
      'tips.amount': [2],
    })
  })

  it('gives no page to numbers that a text adds through a condition or another computed value', async () => {
    const conditional = text('"Total: " + ((fields.isJoint ? fields.wages.amount : null) + fields.tips.amount)')
    expect(await pagesOf({ box: conditional })).toEqual({})
    const defs = {
      box: text('"Total: " + (wages + fields.tips.amount)'),
      wages: { type: 'number' as const, value: 'fields.wages.amount' },
    }
    expect(await pagesOf(defs)).toEqual({})
  })

  it('gives no page to the inputs of a difference, a product or a negative number in a text', async () => {
    for (const number of ['fields.a - fields.b', 'fields.a * fields.b', 'fields.a / fields.b', 'fields.a % fields.b'])
      expect(await pagesOf({ box: text(`"Net " + (${number}) + fields.name`) })).toEqual({ name: [2] })
    expect(await pagesOf({ box: text('"Net " + -fields.a + fields.name') })).toEqual({ name: [2] })
    for (const number of ['fields.a - fields.b', 'fields.a * fields.b', '-fields.a'])
      expect(await pagesOf({ box: text(`"Net " + ((${number}) + fields.c.amount)`) })).toEqual({})
  })

  it('gives no page to the value that decides a separator or a fixed number', async () => {
    for (const separator of [', ', ' & ', '-', ' / '])
      expect(await pagesOf({ box: text(`fields.filingStatus == "joint" ? "${separator}" : null`) })).toEqual({})
    const limit = { type: 'number' as const, value: 'fields.isJoint ? 500000 : 1000000' }
    expect(await pagesOf({ box: limit })).toEqual({})
  })

  it('gives the value that decides a mark, a text or a check its page', async () => {
    for (const mark of ['X', '*', 'Same as above', '0'])
      expect(await pagesOf({ box: text(`fields.attached ? "${mark}" : null`) })).toEqual({ attached: [2] })
    for (const value of ['fields.kind == "a"', 'fields.kind == "a" ? true : false', 'not isEmpty(fields.kind)'])
      expect(await pagesOf({ box: { type: 'boolean' as const, value } })).toEqual({ kind: [2] })
  })

  it('gives a value that prints elsewhere no second page for what it is only an input of', async () => {
    const defs = {
      tax: { type: 'number' as const, value: 'fields.income.amount * 21 / 100' },
      mark: text('fields.kind == "a" ? "X" : null'),
    }
    const printsOn = async (bindings: Record<string, string>) =>
      Object.fromEntries(
        [...(await pdfBindingPages({ template: twoPages, bindings, defs }))].filter(
          ([path]) => !path.startsWith('defs.'),
        ),
      )
    expect(await printsOn({ name: 'income.amount', receipt: 'defs.tax' })).toEqual({ 'income.amount': [1] })
    expect(await printsOn({ name: 'income', receipt: 'defs.tax' })).toEqual({ income: [1] })
    expect(await printsOn({ name: 'kind', receipt: 'defs.mark' })).toEqual({ kind: [1] })
    expect(await printsOn({ name: 'kindOther', receipt: 'defs.mark' })).toEqual({ kindOther: [1], kind: [2] })
    expect(await printsOn({ name: 'defs.mark', receipt: 'defs.mark' })).toEqual({ kind: [1, 2] })
  })

  it('gives a list no page for the total or the count of its rows', async () => {
    for (const value of [
      'sum(fields.receipts.amount.amount)',
      'avg(fields.receipts.amount.amount)',
      'length(fields.receipts)',
      'any(fields.receipts, fields.receipts.kind == "cash") ? 1 : 0',
      'count(fields.receipts, fields.receipts.kind == "cash")',
      'max(fields.receipts.amount.amount)',
    ])
      expect(await pagesOf({ box: { type: 'number' as const, value } })).toEqual({})
    const defs = {
      box: { type: 'number' as const, value: 'total * 2' },
      total: { type: 'number' as const, value: 'sum(fields.receipts.amount.amount)' },
    }
    expect(await pagesOf(defs)).toEqual({})
    const readTwice = {
      box: { type: 'number' as const, value: 'coalesce(amounts, 0) * 1 + sum(amounts)' },
      amounts: { type: 'number' as const, value: 'fields.receipts.amount.amount' },
    }
    expect(await pagesOf(readTwice)).toEqual({})
  })

  it('gives the one input of a limit its page', async () => {
    const box = { type: 'number' as const, value: 'min(fields.fee.amount, 500)' }
    expect(await pagesOf({ box })).toEqual({ 'fee.amount': [2] })
  })

  it('gives no page to the inputs or the currency of a computed amount of money', async () => {
    const box = {
      type: 'money' as const,
      value: { amount: 'fields.wages.amount + fields.tips.amount', currency: 'fields.wages.currency' },
    }
    expect(await pagesOf({ box })).toEqual({})
    expect(await pagesOf({ box }, 'defs.box.amount')).toEqual({})
  })

  it('keeps the page of a value that prints and also decides a condition', async () => {
    const box = text('isNotEmpty(fields.first) and fields.kind in ["a"] ? fields.first + fields.last : null')
    expect(await pagesOf({ box })).toEqual({ first: [2], last: [2] })
    const after = text('coalesce(fields.first, fields.first == "x" ? fields.last : null)')
    expect(await pagesOf({ box: after })).toEqual({ first: [2], last: [2] })
  })

  it('counts a value and a member of it as one input', async () => {
    const box = { type: 'number' as const, value: 'isEmpty(fields.fee) ? 0 : floor(fields.fee.amount)' }
    expect(await pagesOf({ box })).toEqual({ 'fee.amount': [2] })
  })

  it('reads only the member of a computed value that the box prints', async () => {
    const box = {
      type: 'phone' as const,
      value: { number: 'fields.mobile.number', extension: 'fields.desk.extension' },
    }
    expect(await pagesOf({ box }, 'defs.box.extension')).toEqual({ 'desk.extension': [2] })
    expect(await pagesOf({ box })).toEqual({ 'mobile.number': [2], 'desk.extension': [2] })
  })

  it('ends on computed values that read each other, and skips one that does not parse or is not there', async () => {
    const defs = { box: text('coalesce(fields.name, other)'), other: text('coalesce(box, fields.alias)') }
    expect(await pagesOf(defs)).toEqual({ name: [2], alias: [2] })
    expect(await pagesOf({ box: text('fields.name +') })).toEqual({})
    expect(await pagesOf({}, 'defs.missing')).toEqual({})
  })
})
