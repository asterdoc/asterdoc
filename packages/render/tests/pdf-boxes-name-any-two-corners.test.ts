import { describe, expect, it } from 'vitest'
import { flattenPdf, inspectAcroFormFields, inspectPdf, pageTextRuns, renderPdf } from '../src/pdf'
import { assemblePdf, rawFormPdf } from './pdf-fixtures'

const pageWith = (mediaBox: string) =>
  assemblePdf([
    { id: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' },
    { id: 2, body: `<< /Type /Pages /Kids [3 0 R] /Count 1 /MediaBox ${mediaBox} >>` },
    { id: 3, body: '<< /Type /Page /Parent 2 0 R >>' },
    { id: 4, body: '792' },
  ])

describe('a page box that starts at another corner', () => {
  it.each([
    ['its lower left corner', '[0 0 612 792]', [0, 0]],
    ['its upper left corner', '[0 792 612 0]', [0, 0]],
    ['its upper right corner', '[612 792 0 0]', [0, 0]],
    ['another origin, from the top', '[10 812 622 20]', [10, 20]],
    ['a number kept in an object of its own', '[0 4 0 R 612 0]', [0, 0]],
  ])('puts overlays and page sizes where they belong when it starts at %s', async (_case, box, [left, bottom]) => {
    const template = pageWith(box)
    expect((await inspectPdf(template)).pages).toEqual([{ page: 1, width: 612, height: 792 }])
    const stamped = await renderPdf({ template, data: {}, overlays: [{ page: 1, x: 100, y: 50, text: 'Hi' }] })
    const [page] = await pageTextRuns(stamped)
    expect(page!.runs.map(({ x, y }) => [x, y])).toEqual([[left! + 100, bottom! + 50]])
    expect(page!.mediaBox).toEqual([left, bottom, left! + 612, bottom! + 792])
  })

  it('reports the rectangle of a field from its lower left corner, and draws in it', async () => {
    const template = rawFormPdf(['/FT /Tx /T (a) /V (Ada) /Subtype /Widget /Rect [120 40 20 20] /P 3 0 R'])
    expect((await inspectAcroFormFields(template))[0]?.rect).toEqual([20, 20, 120, 40])
    const [page] = await pageTextRuns(await flattenPdf(template))
    expect(page!.runs[0]!.x).toBeCloseTo(22)
  })
})
