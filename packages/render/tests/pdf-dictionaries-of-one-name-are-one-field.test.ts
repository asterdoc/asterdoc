import { describe, expect, it } from 'vitest'
import { extractPdfData, flattenPdf, inspectAcroFormFields, pageTextRuns, renderPdf } from '../src/pdf'
import { acroFields } from '../src/pdf/acroform'
import { PdfModel } from '../src/pdf/syntax'
import { rawFormPdf } from './pdf-fixtures'

const at = (y: number) => `/Subtype /Widget /Rect [20 ${y} 200 ${y + 20}] /P 3 0 R`
const form = { kind: 'form', name: 'f', fields: { name: { type: 'text' } } } as never
const bindings = { name: 'name' }

const drawings = async (pdf: Uint8Array) => {
  const model = await PdfModel.load(pdf)
  return acroFields(model)!.fields.flatMap((field) => field.widgets.map((widget) => widget.dict.entries.has('AP')))
}

describe('AcroForm dictionaries with the same full name', () => {
  it.each([
    ['listed side by side', [`/FT /Tx /T (name) ${at(20)}`, `/FT /Tx /T (name) ${at(60)}`], [10, 11]],
    [
      'reached through a parent, whose widgets repeat its type',
      [
        '/FT /Tx /T (name) /Kids [11 0 R 12 0 R]',
        `/FT /Tx /Parent 10 0 R ${at(20)}`,
        `/FT /Tx /Parent 10 0 R ${at(60)}`,
      ],
      [10],
    ],
  ])('are one field with every widget when %s', async (_case, fields, roots) => {
    const template = rawFormPdf(fields, { roots })
    const inspected = await inspectAcroFormFields(template)
    expect(inspected.map(({ name, widgets }) => [name, widgets.length])).toEqual([['name', 2]])

    const filled = await renderPdf({ template, form, data: { fields: { name: 'Ada' } }, bindings })
    expect(await drawings(filled)).toEqual([true, true])
    expect((await inspectAcroFormFields(filled))[0]?.value).toBe('Ada')
    expect((await extractPdfData({ pdf: filled, form, bindings })).data.fields).toEqual({ name: 'Ada' })
  })

  it('leave no old value in any of them', async () => {
    const template = rawFormPdf([`/FT /Tx /T (name) /V (Old) ${at(20)}`, `/FT /Tx /T (name) /V (Old) ${at(60)}`])
    const model = await PdfModel.load(await renderPdf({ template, data: { name: 'New' }, bindings }))
    expect([10, 11].map((id) => model.dict({ kind: 'ref', object: id, generation: 0 })?.entries.get('V'))).toEqual([
      'New',
      'New',
    ])
  })

  it('stay apart when their full names or their kinds differ', async () => {
    const template = rawFormPdf(
      ['/T (a) /Kids [12 0 R]', '/T (b) /Kids [13 0 R]', `/FT /Tx /T (name) ${at(20)}`, `/FT /Tx /T (name) ${at(60)}`],
      { roots: [10, 11], annotations: [12, 13] },
    )
    expect((await inspectAcroFormFields(template)).map(({ name }) => name)).toEqual(['a.name', 'b.name'])
  })

  it('keep the widgets of a field that also has child fields', async () => {
    const template = rawFormPdf(['/FT /Tx /T (name) /Kids [11 0 R 12 0 R]', at(20), `/T (more) ${at(60)}`], {
      roots: [10],
      annotations: [11, 12],
    })
    expect((await inspectAcroFormFields(template)).map(({ name }) => name).sort()).toEqual(['name', 'name.more'])
  })
})

describe('AcroForm dictionaries with the same full name and other settings', () => {
  const COMB = 1 << 24
  const plain = `/FT /Tx /T (name) ${at(20)}`
  const combed = (boxes: number) => `/FT /Tx /T (name) /Ff ${COMB} /MaxLen ${boxes} ${at(60)}`
  const linesOf = async (fields: string[], value: string) => {
    const filled = await renderPdf({ template: rawFormPdf(fields), data: { name: value }, bindings })
    const [page] = await pageTextRuns(await flattenPdf(filled))
    const lines = new Map<number, string[]>()
    for (const { text, y } of page!.runs) lines.set(y < 50 ? 20 : 60, [...(lines.get(y < 50 ? 20 : 60) ?? []), text])
    return Object.fromEntries(lines)
  }

  it.each([
    ['the comb is second', [plain, combed(4)]],
    ['the comb is first', [combed(4), plain]],
  ])('each draw the value by their own settings when %s', async (_case, fields) => {
    expect(await linesOf(fields, 'Ada')).toEqual({ 20: ['Ada'], 60: ['A', 'd', 'a'] })
  })

  it('refuse a value one of them cannot hold, and say the least length', async () => {
    const fields = [plain, combed(4)]
    await expect(linesOf(fields, 'Augusta')).rejects.toMatchObject({ reason: 'comb-length', limit: 4 })
    expect((await inspectAcroFormFields(rawFormPdf(fields)))[0]?.maxLen).toBe(4)
  })

  it('hold the first value that is not empty', async () => {
    const template = rawFormPdf([`/FT /Tx /T (name) /V () ${at(20)}`, `/FT /Tx /T (name) /V (Jane) ${at(60)}`])
    expect((await inspectAcroFormFields(template))[0]?.value).toBe('Jane')
    const kept = await renderPdf({
      template,
      data: { name: 'New' },
      bindings,
      preserveWhenFilled: new Set(['name']),
    })
    expect((await inspectAcroFormFields(kept))[0]?.value).toBe('Jane')
  })
})
