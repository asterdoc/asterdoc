import { createFormatter } from '@asterdoc/format'
import type { Form } from '@asterdoc/types'
import { describe, expect, it } from 'vitest'
import { extractPdfData, inspectAcroFormFields, pdfFontMetrics, PdfFieldFillError, renderPdf } from '../src/pdf'
import { syntheticFont } from './font-fixtures'
import { acroFieldsPdf, pagePdf } from './pdf-fixtures'

const template = acroFieldsPdf([{ name: 'a', rect: [20, 20, 300, 40], da: '/Helv 10 Tf 0 g' }])
const latin1 = (bytes: Uint8Array) => new TextDecoder('latin1').decode(bytes)
const fill = (value: string) => renderPdf({ template, data: { a: value }, bindings: { a: 'a' } })
const shown = (pdf: Uint8Array) =>
  [...latin1(pdf).matchAll(/\(((?:\\.|[^\\)])*)\) Tj/g)].map((match) => match[1]).join('')

describe('a character no font of the field has', () => {
  it.each([
    ['a narrow no-break space', '1\u202f234', '1 234'],
    ['a thin space', '1\u2009234', '1 234'],
    ['a minus sign', '\u22125', '-5'],
    ['a no-break hyphen', '555\u20110100', '555-0100'],
    ['a figure dash', '555\u20120100', '555\\2260100'],
    ['a zero-width space', 'Ada\u200bLovelace', 'AdaLovelace'],
    ['a byte order mark', '\ufeffAda', 'Ada'],
    ['a direction mark', 'Ada\u200e', 'Ada'],
    ['a letter with its accent apart', 'Jose\u0301', 'Jos\\351'],
  ])('is drawn as one that shows the same: %s', async (_case, value, drawn) => {
    const filled = await fill(value)
    expect(shown(filled)).toBe(drawn)
    expect((await inspectAcroFormFields(filled))[0]?.value).toBe(value)
  })

  it.each(['Ł', '✓', '👍', 'x\u0307'])('is still refused when nothing shows the same: %s', async (value) => {
    await expect(fill(value)).rejects.toMatchObject({ reason: 'missing-glyph' })
    await expect(fill(value)).rejects.toThrow(PdfFieldFillError)
  })

  it('is drawn as it is when a font has it', async () => {
    const layerFont = { bytes: syntheticFont({ name: 'Minus', characters: '\u22125' }), source: 'minus.ttf' }
    const filled = await renderPdf({ template, data: { a: '\u22125' }, bindings: { a: 'a' }, layerFont })
    expect(latin1(filled)).toContain('<2212>')
    expect(pdfFontMetrics(layerFont).canDraw('\u22125\u200b')).toBe(true)
    expect(pdfFontMetrics(layerFont).canDraw('6')).toBe(false)
  })

  it('is drawn the same way in a text overlay', async () => {
    const drawn = await renderPdf({
      template: pagePdf([[300, 300]]),
      data: {},
      overlays: [{ page: 1, x: 10, y: 10, text: '1\u202f234\u2028end' }],
    })
    expect(shown(drawn)).toBe('1 234 end')
  })
})

it('fills and reads back amounts in a locale that groups digits with a narrow space', async () => {
  const form = {
    kind: 'form',
    name: 'f',
    fields: { a: { type: 'money', currency: 'EUR' } },
  } as unknown as Form
  const formatter = createFormatter({ locale: 'fr-FR' })
  const data = { fields: { a: { amount: -1234567.5, currency: 'EUR' } } }
  const filled = await renderPdf({ template, form, data, bindings: { a: 'a' }, formatter })
  expect((await extractPdfData({ pdf: filled, form, bindings: { a: 'a' }, formatter })).data).toEqual(data)
})
