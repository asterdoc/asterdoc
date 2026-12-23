import { createFormatter } from '@asterdoc/format'
import type { Form, FormField } from '@asterdoc/types'
import { describe, expect, it } from 'vitest'
import { extractPdfData, inspectAcroFormFields, renderPdf } from '../src/pdf'
import { formatDefinitionValue, formatFieldValue } from '../src/text/field-formatter'
import { acroFormPdf } from './pdf-fixtures'

const formatter = createFormatter()
const printed = (field: Record<string, unknown>, value: number, using = formatter) =>
  String(formatFieldValue(using, { label: 'A', ...field } as FormField, value, 'a'))

describe('a number or percentage field value', () => {
  it('prints every digit given when the field states no limit', () => {
    expect(printed({ type: 'percentage' }, 6.875)).toBe('6.875%')
    expect(printed({ type: 'percentage' }, 0.0712345)).toBe('0.0712345%')
    expect(printed({ type: 'number' }, 0.0333)).toBe('0.0333')
    expect(printed({ type: 'number' }, 1234.56789012)).toBe('1,234.56789012')
    expect(printed({ type: 'percentage' }, 7)).toBe('7%')
  })

  it('prints no floating-point noise of a computed input', () => {
    expect(printed({ type: 'number' }, 0.1 + 0.2)).toBe('0.3')
    expect(printed({ type: 'percentage' }, 0.1 * 3)).toBe('0.3%')
    expect(printed({ type: 'percentage' }, 14.000000000000002)).toBe('14%')
    expect(printed({ type: 'number', step: 1e-7 }, 1e-7 * 3)).toBe('0.0000003')
  })

  it('prints at most the digits the field allows, and adds none', () => {
    expect(printed({ type: 'percentage', precision: 3 }, 6.875)).toBe('6.875%')
    expect(printed({ type: 'percentage', precision: 2 }, 6.875)).toBe('6.88%')
    expect(printed({ type: 'percentage', precision: 0 }, 6.875)).toBe('7%')
    expect(printed({ type: 'percentage', precision: 3 }, 7)).toBe('7%')
    expect(printed({ type: 'number', step: 0.0001 }, 0.0333)).toBe('0.0333')
    expect(printed({ type: 'number', step: 0.01 }, 0.1 + 0.2)).toBe('0.3')
    expect(printed({ type: 'number', step: 1e-7 }, 0.0000001)).toBe('0.0000001')
  })

  it('follows a digit option of the formatter over the field', () => {
    const fixed = createFormatter({ percentage: { minimumFractionDigits: 1, maximumFractionDigits: 1 } })
    expect(printed({ type: 'percentage', precision: 3 }, 6.875, fixed)).toBe('6.9%')
  })

  it('prints a computed value with a short fraction whole and rounds a long one', () => {
    const computed = (type: string, value: number) => String(formatDefinitionValue(formatter, type, value, 'a'))
    expect(computed('percentage', 6.875)).toBe('6.875%')
    expect(computed('number', 1 / 3)).toBe('0.333')
    expect(computed('percentage', 100 / 3)).toBe('33.33%')
  })
})

describe('a percentage printed into a PDF box', () => {
  const form = {
    kind: 'form',
    name: 'loan',
    version: '1.0.0',
    title: 'Loan',
    fields: {
      rate: { type: 'percentage', label: 'Rate' },
      share: { type: 'percentage', label: 'Share', precision: 2 },
    },
  } as unknown as Form
  const bindings = { rate: 'rate', share: 'share' }

  it('reads back whole, and is marked lossy only where the field limits its digits', async () => {
    const template = acroFormPdf(Object.keys(bindings).map((name) => ({ kind: 'text', name })))
    const pdf = await renderPdf({ template, form, data: { rate: 6.875, share: 6.875 }, bindings, formatter })
    expect((await inspectAcroFormFields(pdf)).map(({ value }) => value)).toEqual(['6.875%', '6.88%'])
    const { data, report } = await extractPdfData({ pdf, form, bindings, formatter })
    expect(data.fields).toEqual({ rate: 6.875, share: 6.88 })
    expect(report.entries.map(({ path, lossy }) => [path, lossy])).toEqual([
      ['rate', false],
      ['share', true],
    ])
  })
})
