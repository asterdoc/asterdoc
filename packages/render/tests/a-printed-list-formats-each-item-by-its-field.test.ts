import { createFormatter } from '@asterdoc/format'
import type { Form } from '@asterdoc/types'
import { describe, expect, it } from 'vitest'
import { renderDocx } from '../src/docx'
import { inspectAcroFormFields, renderPdf } from '../src/pdf'
import { renderText } from '../src/text'
import { bodyOf, docx, paragraph } from './docx-fixtures'
import { acroFormPdf, pagePdf } from './pdf-fixtures'

const form = {
  kind: 'form',
  name: 'rates',
  version: '1.0.0',
  title: 'Rates',
  fields: {
    small: { type: 'list', label: 'Small', item: { type: 'number', step: 1e-7 } },
    rates: { type: 'list', label: 'Rates', item: { type: 'percentage', precision: 2 } },
    grid: { type: 'list', label: 'Grid', item: { type: 'list', item: { type: 'percentage' } } },
    services: {
      type: 'list',
      label: 'Services',
      item: { type: 'enum', enum: [{ value: 'a', label: 'Plumbing' }, { value: 'b' }] },
    },
    dates: { type: 'list', label: 'Dates', item: { type: 'date' } },
    emails: { type: 'list', label: 'Emails', item: { type: 'email' } },
    names: { type: 'list', label: 'Names', item: { type: 'text' } },
    rows: {
      type: 'list',
      label: 'Rows',
      item: { type: 'fieldset', fields: { shares: { type: 'list', item: { type: 'percentage', precision: 1 } } } },
    },
  },
} as unknown as Form

const data = {
  fields: {
    small: [0.0000001, 0.0000333],
    rates: [6.8756, 1],
    grid: [[1.5, 2], [3]],
    services: ['a', 'b'],
    dates: ['2026-01-02', '2026-01-03'],
    emails: ['ada@example.com'],
    names: ['Ada', 'Bob'],
    rows: [{ shares: [6.8756, 1] }, { shares: [2] }],
  },
}

const cases = [
  ['{{fields.small}}', '0.0000001, 0.0000333'],
  ['{{fields.rates}}', '6.88%, 1%'],
  ['{{fields.grid}}', '1.5%, 2%, 3%'],
  ['{{fields.services}}', 'Plumbing, b'],
  ['{{fields.dates}}', 'Jan 2, 2026, Jan 3, 2026'],
  ['{{coalesce(fields.rates, fields.small)}}', '6.88%, 1%'],
  ['{{#each fields.rows}}[{{item.shares}}]{{/each}}', '[6.9%, 1%][2%]'],
  ['{{#each coalesce(fields.rows, fields.rows)}}[{{item.shares}}]{{/each}}', '[6.9%, 1%][2%]'],
] as const

describe('a whole list printed in one place', () => {
  it.each(['text/plain', 'text/html', 'text/markdown'])('prints each item as its field prints in %s', (mimeType) => {
    for (const [template, text] of cases) expect(renderText({ form, data, template, mimeType })).toContain(text)
  })

  it('prints each item as its field prints in a Word template', async () => {
    const template = docx(paragraph('{{fields.rates}} and {{fields.small}}'))
    expect(bodyOf(await renderDocx({ template, form, data }))).toBe(paragraph('6.88%, 1% and 0.0000001, 0.0000333'))
  })

  it('prints the same text in a PDF box from a path and from a template', async () => {
    const template = acroFormPdf(['path', 'template', 'upper'].map((name) => ({ kind: 'text', name })))
    const bindings = {
      path: 'rates',
      template: { template: '{{fields.rates}}' },
      upper: { path: 'names', format: { case: 'upper' as const } },
    }
    const pdf = await renderPdf({ template, form, data, bindings })
    expect((await inspectAcroFormFields(pdf)).map(({ value }) => value)).toEqual(['6.88%, 1%', '6.88%, 1%', 'ADA, BOB'])
  })

  it('prints the same text in an overlay on a PDF page', async () => {
    const pdf = await renderPdf({
      template: pagePdf([[300, 300]]),
      form,
      data,
      bindings: {},
      overlays: [{ page: 1, x: 20, y: 20, field: 'rates' }],
    })
    expect(new TextDecoder('latin1').decode(pdf)).toContain('(6.88%, 1%) Tj')
  })

  it('prints in the locale of the layer', () => {
    const formatter = createFormatter({ locale: 'de-DE' })
    expect(renderText({ form, data, template: '{{fields.rates}}', formatter })).toBe('6,88\u00a0%, 1\u00a0%')
  })

  it('follows the case of the layer, and keeps the case of an email', () => {
    const format = { case: 'upper' as const }
    expect(renderText({ form, data, template: '{{fields.names}}', format })).toBe('ADA, BOB')
    expect(renderText({ form, data, template: '{{fields.emails}}', format })).toBe('ada@example.com')
  })

  it('prints a list no field declares by the type of each value', () => {
    expect(renderText({ data: { fields: { rates: [6.8756, 1] } }, template: '{{fields.rates}}' })).toBe('6.8756, 1')
  })
})
