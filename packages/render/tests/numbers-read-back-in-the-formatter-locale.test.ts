import { createFormatter } from '@asterdoc/format'
import type { Form } from '@asterdoc/types'
import { describe, expect, it } from 'vitest'
import { extractPdfData, renderPdf } from '../src/pdf'
import { acroFormPdf } from './pdf-fixtures'

const form = {
  kind: 'form',
  name: 'numbers',
  version: '1.0.0',
  title: 'Numbers',
  fields: {
    count: { type: 'number', label: 'Count' },
    share: { type: 'percentage', label: 'Share' },
    spot: { type: 'coordinate', label: 'Spot' },
    fee: { type: 'money', label: 'Fee' },
  },
} as unknown as Form
const bindings = { count: 'count', share: 'share', lat: 'spot.lat', fee: 'fee.amount' }

const read = async (values: Record<string, string>, locale = 'en-US') =>
  extractPdfData({
    pdf: acroFormPdf(Object.keys(bindings).map((name) => ({ kind: 'text', name, value: values[name] }))),
    form,
    bindings,
    formatter: createFormatter({ locale }),
  })

describe('numbers read back from a PDF', () => {
  it.each(['en-US', 'de-DE', 'es-ES', 'en-IN', 'pt-BR'])('reads what fill printed in %s', async (locale) => {
    const formatter = createFormatter({ locale })
    for (const value of [0, 12.5, 1234, -1234, 12345, 1234567.5]) {
      const data = { count: value, share: value, spot: { lat: 1.234, lon: 1 }, fee: { amount: value, currency: 'USD' } }
      const template = acroFormPdf(Object.keys(bindings).map((name) => ({ kind: 'text', name })))
      const pdf = await renderPdf({ template, form, data, bindings, formatter })
      const result = await extractPdfData({ pdf, form, bindings, formatter })
      expect(result.data.fields).toEqual({ count: value, share: value, spot: { lat: 1.234 }, fee: { amount: value } })
    }
  })

  it.each([
    ['1500', 1500],
    ['1,500', 1500],
    ['1 500', 1500],
    ['1,234,567.89', 1234567.89],
    ['−1,500', -1500],
    ['+12.5', 12.5],
    ['1.234', 1.234],
  ])('reads %s typed by hand', async (text, value) => {
    const result = await read({ count: text, share: `${text}%`, lat: text, fee: text })
    expect(result.data.fields).toEqual({ count: value, share: value, spot: { lat: value }, fee: { amount: value } })
  })

  it.each(['1,50', '7,8400', '1,2345', '12 34', '1.234,5', '1,234 567', '1,,234', '12abc', '-'])(
    'refuses %s rather than reading another number',
    async (text) => {
      const result = await read({ count: text, share: `${text}%`, lat: text, fee: text })
      expect(result.report.entries.map((item) => item.status)).toEqual(Array(4).fill('unparseable'))
      expect(result.data.fields).toEqual({})
    },
  )

  it('reads a decimal point where the locale writes a comma only when it cannot group thousands', async () => {
    expect((await read({ count: '12.5', share: '1234.5%' }, 'de-DE')).data.fields).toEqual({
      count: 12.5,
      share: 1234.5,
    })
    expect((await read({ count: '1.234' }, 'de-DE')).data.fields).toEqual({ count: 1234 })
  })
})
