import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { flattenPdf, pageTextRuns, renderPdf, type PdfOverlay } from '../src/pdf'
import { pageContent } from '../src/pdf/page-content'
import { documentPages } from '../src/pdf/page-tree'
import { PdfModel } from '../src/pdf/syntax'
import { assemblePdf, rawFormPdf, streamObject } from './pdf-fixtures'

const fixtures = join(fileURLToPath(new URL('.', import.meta.url)), 'fixtures')
const latin1 = (bytes: Uint8Array) => new TextDecoder('latin1').decode(bytes)

function contentPdf(content: string, mediaBox = '0 0 300 300'): Uint8Array {
  return assemblePdf([
    { id: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' },
    { id: 2, body: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
    {
      id: 3,
      body: `<< /Type /Page /Parent 2 0 R /MediaBox [${mediaBox}] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>`,
    },
    streamObject(4, content),
    { id: 5, body: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>' },
  ])
}

const draw = (template: Uint8Array, ...overlays: PdfOverlay[]) => renderPdf({ template, data: {}, overlays })
const at = (text: string, x: number, y: number): PdfOverlay => ({ page: 1, x, y, text, fontSize: 10 })

async function place(pdf: Uint8Array, text: string) {
  const [page] = await pageTextRuns(pdf)
  const run = page!.runs.find((item) => item.text.includes(text))
  return run && { x: Math.round(run.x), y: Math.round(run.y), height: Math.round(run.height) }
}

async function content(pdf: Uint8Array): Promise<string> {
  const model = await PdfModel.load(pdf)
  return latin1(pageContent(model, model.dict(documentPages(model)[0]!.ref)!))
}

describe('drawing added to a page', () => {
  it('lands where it is asked on a page Chrome made, which leaves a scale and a flip active', async () => {
    const chrome = new Uint8Array(await readFile(join(fixtures, 'spike-puppeteer.pdf')))
    const first = await draw(chrome, at('First', 100, 100))
    const second = await draw(first, at('Second', 200, 150))
    expect(await place(second, 'First')).toEqual({ x: 100, y: 100, height: 10 })
    expect(await place(second, 'Second')).toEqual({ x: 200, y: 150, height: 10 })
  })

  it.each([
    ['a scale outside any save', '2 0 0 2 10 10 cm'],
    ['a save left open', 'q 2 0 0 2 10 10 cm q 3 0 0 3 0 0 cm'],
    ['a restore with nothing to restore', 'Q 2 0 0 2 10 10 cm Q Q'],
    ['a text object left open', '2 0 0 2 0 0 cm BT /F1 9 Tf 20 20 Td (Own) Tj'],
    ['a q and a Q inside a string', '2 0 0 2 0 0 cm BT /F1 9 Tf (Q q \\) Q) Tj ET'],
  ])('ignores the state the page leaves behind: %s', async (_case, own) => {
    expect(await place(await draw(contentPdf(own), at('Added', 100, 100)), 'Added')).toEqual({
      x: 100,
      y: 100,
      height: 10,
    })
  })

  it("keeps the page's own drawing as it was", async () => {
    const own = 'BT /F1 9 Tf 20 20 Td (Own) Tj ET Q BT /F1 9 Tf 40 60 Td (Later) Tj ET'
    const drawn = await draw(contentPdf(own), at('Added', 100, 100))
    expect(await place(drawn, 'Own')).toEqual({ x: 20, y: 20, height: 9 })
    expect(await place(drawn, 'Later')).toEqual({ x: 40, y: 60, height: 9 })
  })

  it('closes the page once however many drawings one call adds', async () => {
    const widget = (x: number) =>
      `/FT /Tx /T (f${x}) /V (v) /Subtype /Widget /Rect [${x} 20 ${x + 50} 40] /P 3 0 R /AP << /N 20 0 R >>`
    const template = rawFormPdf([widget(20), widget(90), widget(160)], { page: '/Contents 21 0 R' }, [
      streamObject(20, 'BT ET', '/Type /XObject /Subtype /Form /BBox [0 0 50 20]'),
      streamObject(21, '2 0 0 2 0 0 cm'),
    ])
    const flat = await content(await flattenPdf(template))
    expect(flat.match(/ Do\b/g)).toHaveLength(3)
    expect(flat.match(/\bq\b/g)).toHaveLength(4)
    expect(flat.match(/\bQ\b/g)).toHaveLength(4)
    expect(flat.indexOf('Q')).toBeLessThan(flat.indexOf('/PdrA0 Do'))
  })

  it("measures from the corner of the page's MediaBox, as inspectPdf and locate do", async () => {
    const shifted = contentPdf('', '50 70 350 370')
    expect(await place(await draw(shifted, at('Added', 10, 20)), 'Added')).toEqual({ x: 60, y: 90, height: 10 })
  })
})
