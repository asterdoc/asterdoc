import { describe, expect, it } from 'vitest'
import { flattenPdf, PdfModel, renderPdf, selectPdfPages } from '../src/pdf'
import { rawFormPdf, streamObject } from './pdf-fixtures'

const text = '/FT /Tx /T (a) /Subtype /Widget /Rect [20 20 200 40] /P 3 0 R'
const sig = { id: 30, body: '<< /Type /Sig /Filter /Adobe.PPKLite /ByteRange [0 1 2 3] /Contents <00> >>' }
const latin1 = (bytes: Uint8Array) => new TextDecoder('latin1').decode(bytes)

async function permissions(pdf: Uint8Array): Promise<string[] | undefined> {
  const model = await PdfModel.load(pdf)
  const entry = model.dict(model.catalog()!.value)!.entries.get('Perms')
  return entry === undefined ? undefined : [...model.dict(entry)!.entries.keys()]
}

const fill = (template: Uint8Array) => renderPdf({ template, data: { a: 'x' }, bindings: { a: 'a' } })

describe('a file Adobe granted reader rights', () => {
  const granted = rawFormPdf([text], { catalog: '/Perms << /UR3 30 0 R >>' }, [sig])

  it('loses them when it is filled, drawn on or flattened, so a reader shows no broken-rights warning', async () => {
    expect(await permissions(granted)).toEqual(['UR3'])
    expect(await permissions(await fill(granted))).toBeUndefined()
    expect(await permissions(await flattenPdf(granted))).toBeUndefined()
    const overlays = [{ page: 1, x: 10, y: 10, text: 'x' }]
    expect(await permissions(await renderPdf({ template: granted, data: {}, overlays }))).toBeUndefined()
  })

  it('loses them when some of its pages are selected', async () => {
    const pages = rawFormPdf([text], { catalog: '/Perms << /UR3 30 0 R >>' }, [
      sig,
      { id: 31, body: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 9 9] >>' },
    ])
    const twoPages = Uint8Array.from(
      latin1(pages).replace('/Kids [3 0 R] /Count 1', '/Kids [3 0 R 31 0 R] /Count 2'),
      (char) => char.charCodeAt(0),
    )
    expect(await permissions(await selectPdfPages(twoPages, [1]))).toBeUndefined()
  })

  it('keeps them when nothing in it changes', async () => {
    expect(await renderPdf({ template: granted, data: {} })).toEqual(granted)
  })
})

describe('a certified or signed file', () => {
  const xfa = streamObject(40, '<xdp/>')

  it('keeps its certification when it is changed', async () => {
    const certified = rawFormPdf([text], { catalog: '/Perms << /DocMDP 30 0 R /UR3 30 0 R >>' }, [sig])
    expect(await permissions(await fill(certified))).toEqual(['DocMDP'])
  })

  it.each([
    ['certified', '/Perms << /DocMDP 30 0 R >>', []],
    ['signed', '', ['/FT /Sig /T (s) /V 30 0 R /Subtype /Widget /Rect [0 0 0 0] /P 3 0 R']],
  ])('keeps the bytes a signature covers when it is %s and carries an XFA form', async (_case, catalog, fields) => {
    const template = rawFormPdf([text, ...fields], { catalog, form: '/XFA 40 0 R' }, [sig, xfa])
    const filled = await fill(template)
    expect(filled.slice(0, template.length)).toEqual(template)
    const model = await PdfModel.load(filled)
    expect(model.dict({ kind: 'ref', object: 4, generation: 0 })!.entries.has('XFA')).toBe(false)
  })
})
