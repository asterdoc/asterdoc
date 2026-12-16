import { createFormatter } from '@asterdoc/format'
import type { Form, LayerFormat } from '@asterdoc/types'
import { describe, expect, it } from 'vitest'
import { extractPdfData } from '../src/pdf'
import { acroFormPdf } from './pdf-fixtures'

const noSymbol: LayerFormat = { money: { currencyDisplay: 'none' } }

async function read(
  value: string,
  { currency = 'USD', locale, format }: { currency?: string | null; locale?: string; format?: LayerFormat } = {},
) {
  const form = {
    kind: 'form',
    name: 'income',
    version: '1.0.0',
    title: 'Income',
    fields: { income: { type: 'money', label: 'Income', ...(currency !== null && { currency }) } },
  } as unknown as Form
  const result = await extractPdfData({
    pdf: acroFormPdf([{ kind: 'text', name: 'income', value }]),
    form,
    bindings: { income: 'income' },
    ...(format && { format }),
    ...(locale && { formatter: createFormatter({ locale }) }),
  })
  return { entry: result.report.entries[0]!, value: result.data.fields.income }
}

describe('an amount typed into a box whose field declares its currency', () => {
  it.each([
    ['78400', 78400],
    ['78,400', 78400],
    ['78,400.00', 78400],
    ['78400.5', 78400.5],
    ['$78,400', 78400],
    ['$ 78,400.00', 78400],
    ['USD 78,400', 78400],
    ['78,400 usd', 78400],
    ['USD $78,400.25', 78400.25],
    ['1,234,567.89', 1234567.89],
    ['78 400', 78400],
    ['0', 0],
    ['-78,400', -78400],
    ['−78,400', -78400],
    ['-$78,400', -78400],
    ['$-78,400', -78400],
    ['($78,400.00)', -78400],
    ['$(78,400)', -78400],
  ])('reads %s, with or without a symbol in the layer format', async (text, amount) => {
    for (const format of [undefined, noSymbol]) {
      const result = await read(text, { format })
      expect(result.entry).toMatchObject({ status: 'recovered', lossy: false })
      expect(result.value).toEqual({ amount, currency: 'USD' })
    }
  })

  it.each([
    ['another currency symbol', '€78,400'],
    ['another currency code', 'EUR 78,400'],
    ['another dollar', 'CA$78,400'],
    ['two currencies', '$78,400 CAD'],
    ['a point that groups thousands', '78.400'],
    ['a comma before the cents', '1,50'],
    ['European separators', '78.400,00'],
    ['groups of the wrong size', '7,8400'],
    ['mixed separators', '1 234,567'],
    ['a symbol inside the digits', '78$400'],
    ['two amounts', '78,400 / 80,000'],
    ['words', 'about 78,400'],
    ['an abbreviation', '78.4k'],
    ['two signs', '--78,400'],
    ['no digits', '$'],
    ['N/A', 'N/A'],
  ])('refuses %s', async (_case, text) => {
    for (const format of [undefined, noSymbol]) {
      const result = await read(text, { format })
      expect(result.entry).toMatchObject({
        status: 'unparseable',
        sources: [{ field: 'income', value: text }],
        reason: 'The text is not clearly an amount in USD, the currency the field declares.',
      })
      expect(result.value).toBeUndefined()
    }
  })

  it("reads the separators of the formatter's locale", async () => {
    for (const text of ['78400', '78.400', '78.400,00', '78.400 €', '78400,00 EUR'])
      expect((await read(text, { currency: 'EUR', locale: 'de-DE' })).value).toEqual({ amount: 78400, currency: 'EUR' })
    for (const text of ['78,400', '78.40'])
      expect((await read(text, { currency: 'EUR', locale: 'de-DE' })).entry.status).toBe('unparseable')
    for (const text of ['78 400', '78 400,00 €'])
      expect((await read(text, { currency: 'EUR', locale: 'fr-FR' })).value).toEqual({ amount: 78400, currency: 'EUR' })
    expect((await read('7,84,000', { currency: 'INR', locale: 'en-IN' })).value).toEqual({
      amount: 784000,
      currency: 'INR',
    })
  })

  it('refuses a fraction the currency does not have', async () => {
    expect((await read('1,000', { currency: 'JPY' })).value).toEqual({ amount: 1000, currency: 'JPY' })
    expect((await read('1,000.50', { currency: 'JPY' })).entry.status).toBe('unparseable')
  })

  it('refuses a bare dollar sign when the field declares another dollar', async () => {
    expect((await read('$78,400', { currency: 'CAD' })).entry.status).toBe('unparseable')
    expect((await read('CA$78,400', { currency: 'CAD' })).value).toEqual({ amount: 78400, currency: 'CAD' })
  })

  it('keeps an amount typed under a whole-dollar format lossy, since its cents may have been dropped', async () => {
    const result = await read('78400', { format: { money: { fractionDigits: 0 } } })
    expect(result.entry).toMatchObject({ status: 'recovered', lossy: true })
    expect(result.value).toEqual({ amount: 78400, currency: 'USD' })
  })
})

it('still refuses a typed amount with no currency when the field declares none', async () => {
  for (const text of ['78400', '78,400.00'])
    expect((await read(text, { currency: null })).entry).toMatchObject({
      status: 'unparseable',
      reason: expect.stringContaining('currency cannot be determined'),
    })
})
