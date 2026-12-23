import { describe, expect, it } from 'vitest'
import {
  embedPdfSignature,
  flattenPdf,
  inspectAcroFormFields,
  preparePdfSignature,
  readPdfSignature,
  renderPdf,
  type PdfSignatureOptions,
} from '../src/pdf'
import { rawFormPdf, streamObject } from './pdf-fixtures'

const latin1 = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1')
const bytesOf = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0))
const signing = (name: string): PdfSignatureOptions => ({ contentsSize: 64, signingTime: new Date(0), name })
const sign = async (pdf: Uint8Array, name: string) =>
  embedPdfSignature(await preparePdfSignature(pdf, signing(name)), bytesOf(`signed by ${name}`))

const field = '/FT /Tx /T (a) /Subtype /Widget /Rect [20 20 200 40] /P 3 0 R'
const entryOf = (file: string, object: number) => {
  const at = file.indexOf(`\n${object} 0 obj`) + 1
  return `${String(at).padStart(10, '0')} 00000 n`
}

function withMovedEntry(object: number, by: number): Uint8Array {
  const file = latin1(rawFormPdf([field], {}, [{ id: 30, body: 'null' }, streamObject(31, 'q Q')]))
  const entry = entryOf(file, object)
  const moved = `${String(Number(entry.slice(0, 10)) + by).padStart(10, '0')}${entry.slice(10)}`
  return bytesOf(file.replace(entry, moved))
}

describe('changing a signed PDF whose cross-reference table names a wrong offset', () => {
  it.each([
    ['an object nothing uses', 30, 3],
    ['the page', 3, 2],
    ['a stream', 31, 5],
  ])('keeps the signed bytes when the offset is of %s', async (_case, object, by) => {
    const damaged = withMovedEntry(object, by)
    const signed = await sign(damaged, 'Ada')
    expect(latin1(signed).startsWith(latin1(damaged))).toBe(true)
    const first = (await readPdfSignature(signed))!

    const refilled = await renderPdf({ template: signed, data: { a: 'Ada' }, bindings: { a: 'a' } })
    expect((await inspectAcroFormFields(refilled))[0]?.value).toBe('Ada')
    const again = await sign(refilled, 'Grace')
    const flat = await flattenPdf(signed)
    for (const changed of [refilled, again, flat]) expect(latin1(changed).startsWith(latin1(signed))).toBe(true)

    expect(await readPdfSignature(refilled)).toMatchObject({ name: 'Ada', byteRange: first.byteRange })
    expect(await readPdfSignature(again)).toMatchObject({ name: 'Grace' })
  })

  it('keeps them in a file with bytes before its header', async () => {
    const damaged = bytesOf(`junk\r\n${latin1(withMovedEntry(3, 2))}`)
    const signed = await sign(await sign(damaged, 'Ada'), 'Grace')
    expect(latin1(signed).startsWith(latin1(damaged))).toBe(true)
    expect((await inspectAcroFormFields(signed)).map(({ name }) => name)).toEqual(['a'])
    const start = Number(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(latin1(signed))![1])
    expect(latin1(signed).slice(start + 'junk\r\n'.length)).toMatch(/^xref/)
  })
})
