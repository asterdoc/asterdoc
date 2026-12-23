import { describe, expect, it } from 'vitest'
import { inspectAcroFormFields, PdfFieldFillError, renderPdf } from '../src/pdf'
import { acroFields } from '../src/pdf/acroform'
import { normalAppearance } from '../src/pdf/widget-appearance'
import { PdfModel } from '../src/pdf/syntax'
import { rawFormPdf } from './pdf-fixtures'

const COMB = 1 << 24
const COMBO = 1 << 17

async function drawn(widget: string, value = 'Ada', rect = '20 20 120 40') {
  const template = rawFormPdf([`/T (a) /Subtype /Widget /Rect [${rect}] /P 3 0 R ${widget}`], {
    form: '/DA (/Helv 10 Tf 0 g)',
  })
  const model = await PdfModel.load(await renderPdf({ template, data: { a: value }, bindings: { a: 'a' } }))
  const record = model.record(normalAppearance(model, acroFields(model)!.fields[0]!.widgets[0]!, undefined))!
  const operators = new TextDecoder('latin1').decode(record.stream)
  const [before, text] = operators.split('/Tx BMC')
  const entries = model.dict(record.value)!.entries
  return { box: before!, text: text!, bounds: entries.get('BBox'), matrix: entries.get('Matrix') }
}

describe('the box of a filled field', () => {
  it('is drawn as the PDF declares it, under the text', async () => {
    const { box, text } = await drawn('/FT /Tx /MK << /BC [0 0 1] /BG [0.9] >> /BS << /W 1 /S /S >>')
    expect(box).toBe('q\n0.9 g\n0 0 100 20 re f\n0 0 1 RG\n1 w\n0.5 0.5 99 19 re S\nQ\n')
    expect(text).toContain('(Ada) Tj')
  })

  it('is left out when the PDF declares no colour for it, whatever width it states', async () => {
    expect((await drawn('/FT /Tx')).box).toBe('')
    expect((await drawn('/FT /Tx /BS << /W 3 /S /S >> /MK << /CA (x) >>')).box).toBe('')
    expect((await drawn('/FT /Tx /MK << /BC [0] >> /BS << /W 0 >>')).box).toBe('')
    expect((await drawn('/FT /Tx /MK << /BC [] /BG [] >>')).box).toBe('')
  })

  it('has a line between the boxes of a comb', async () => {
    const { box } = await drawn(`/FT /Tx /Ff ${COMB} /MaxLen 4 /MK << /BC [0] >>`)
    expect(box.match(/ m /g)).toHaveLength(3)
    expect(box).toContain('25 0 m 25 20 l S')
    expect(box).toContain('75 0 m 75 20 l S')
  })

  it.each([
    ['dashed', '/BS << /W 1 /S /D /D [4 2] >>', '[4 2] 0 d'],
    ['underlined', '/BS << /W 2 /S /U >>', '0 1 m 100 1 l S'],
    ['bevelled', '/BS << /W 1 /S /B >>', '1 g\n1 1 m'],
    ['inset', '/BS << /W 1 /S /I >>', '0.5 g\n1 1 m'],
    ['stated the old way', '/Border [0 0 2]', '2 w'],
    ['dashed the old way', '/Border [0 0 1 [5]]', '[5] 0 d'],
  ])('is drawn %s', async (_style, border, operators) => {
    expect((await drawn(`/FT /Tx /MK << /BC [0] >> ${border}`)).box).toContain(operators)
  })

  it('is drawn for a dropdown', async () => {
    const { box, text } = await drawn(`/FT /Ch /Ff ${COMBO} /Opt [(Ada) (Bo)] /MK << /BC [1 0 0] >>`)
    expect(box).toContain('1 0 0 RG')
    expect(text).toContain('(Ada) Tj')
  })

  it('keeps the text where it was for a border one point wide, and inside a wider one', async () => {
    const start = (text: string) => Number(/1 0 0 1 ([\d.]+)/.exec(text)![1])
    expect(start((await drawn('/FT /Tx')).text)).toBe(2)
    expect(start((await drawn('/FT /Tx /MK << /BC [0] >>')).text)).toBe(2)
    expect(start((await drawn('/FT /Tx /MK << /BC [0] >> /BS << /W 4 >>')).text)).toBe(5)
  })
})

describe('a field whose widget is turned', () => {
  it.each([
    [90, [0, 0, 100, 20], [0, 1, -1, 0, 20, 0]],
    [270, [0, 0, 100, 20], [0, -1, 1, 0, 0, 100]],
    [-90, [0, 0, 100, 20], [0, -1, 1, 0, 0, 100]],
  ])('lays its text along the box at %i degrees', async (turn, bounds, matrix) => {
    const turned = await drawn(`/FT /Tx /MK << /R ${turn} >>`, 'Lovelace', '20 20 40 120')
    expect(turned.bounds).toEqual(bounds)
    expect(turned.matrix).toEqual(matrix)
    expect(turned.text).toContain('/PdrFontHelvetica 10 Tf')
  })

  it('turns text upside down at 180 degrees, and leaves an upright field without a matrix', async () => {
    expect((await drawn('/FT /Tx /MK << /R 180 >>')).matrix).toEqual([-1, 0, 0, -1, 100, 20])
    expect((await drawn('/FT /Tx')).matrix).toBeUndefined()
  })

  it('refuses text too long for the turned box, naming the field', async () => {
    const attempt = drawn(
      '/FT /Tx /MK << /R 90 >>',
      'A name far too long for this box of a hundred points',
      '20 20 40 120',
    )
    await expect(attempt).rejects.toThrow(PdfFieldFillError)
    await expect(attempt).rejects.toMatchObject({ field: 'a', reason: 'overflow' })
  })
})

it('stores the value beside the drawing', async () => {
  const template = rawFormPdf(['/FT /Tx /T (a) /Subtype /Widget /Rect [20 20 120 40] /P 3 0 R /MK << /BC [0] /R 90 >>'])
  const filled = await renderPdf({ template, data: { a: 'A' }, bindings: { a: 'a' } })
  expect((await inspectAcroFormFields(filled))[0]?.value).toBe('A')
})
