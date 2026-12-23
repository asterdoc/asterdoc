import { describe, expect, it } from 'vitest'
import { extractPdfData, inspectAcroFormFields, renderPdf } from '../src/pdf'
import { PdfModel } from '../src/pdf/syntax'
import { compressedCheckboxPdf, rawFormPdf, streamObject, textFieldsPdf } from './pdf-fixtures'

const latin1 = (bytes: Uint8Array) => new TextDecoder('latin1').decode(bytes)
const bytesOf = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0))
const values = async (pdf: Uint8Array) =>
  Object.fromEntries((await inspectAcroFormFields(pdf)).map(({ name, value }) => [name, value]))

function lastTable(pdf: Uint8Array): Map<number, number> {
  const file = latin1(pdf)
  const table = file.slice(Number(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(file)![1])).split('trailer')[0]!
  const places = new Map<number, number>()
  let object = 0
  for (const line of table.split('\n').slice(1)) {
    const [first, second, kind] = line.trim().split(' ')
    if (kind === undefined) object = Number(first)
    else if (kind === 'n') places.set(object++, Number(first))
    else object++
    if (second === undefined) break
  }
  return places
}

const text = (name: string, value: string) =>
  `/FT /Tx /T (${name}) /V (${value}) /Subtype /Widget /Rect [20 20 200 40] /P 3 0 R`

function revisedStreamsPdf(revisions: string[]): Uint8Array {
  let out = '%PDF-1.7\n'
  let previous: number | undefined
  revisions.forEach((value, index) => {
    const members: Array<[number, string]> = [[10, `<< ${text('name', value)} >>`]]
    if (index === 0)
      members.push(
        [1, '<< /Type /Catalog /Pages 2 0 R /AcroForm 4 0 R >>'],
        [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
        [3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Annots [10 0 R] >>'],
        [4, '<< /Fields [10 0 R] >>'],
      )
    const container = 20 + index * 2
    let header = ''
    let body = ''
    for (const [id, source] of members) {
      header += `${id} ${body.length} `
      body += `${source} `
    }
    const containerAt = out.length
    out += `${container} 0 obj\n<< /Type /ObjStm /N ${members.length} /First ${header.length} /Length ${header.length + body.length} >>\nstream\n${header}${body}\nendstream\nendobj\n`
    const at = out.length
    const rows: Array<[number, number, number, number]> = [
      ...members.map(([id], position): [number, number, number, number] => [id, 2, container, position]),
      [container, 1, containerAt, 0],
      [container + 1, 1, at, 0],
    ]
    const table = rows
      .map(([, type, second, third]) => String.fromCharCode(type, second >> 8, second & 255, third))
      .join('')
    const prev = previous === undefined ? '' : ` /Prev ${previous}`
    out += `${container + 1} 0 obj\n<< /Type /XRef /Size 40 /Root 1 0 R /W [1 2 1] /Index [${rows.map(([id]) => `${id} 1`).join(' ')}]${prev} /Length ${table.length} >>\nstream\n${table}\nendstream\nendobj\nstartxref\n${at}\n%%EOF\n`
    previous = at
  })
  return bytesOf(out)
}

describe('reading a PDF', () => {
  it('takes each object from the newest revision when revisions keep it in object streams', async () => {
    expect(await values(revisedStreamsPdf(['Old', 'New']))).toEqual({ name: 'New' })
    expect(await values(revisedStreamsPdf(['One', 'Two', 'Three']))).toEqual({ name: 'Three' })
  })

  it('never takes an object from the bytes of a stream', async () => {
    const attached = latin1(rawFormPdf([text('name', 'From the attachment')]))
    const outer = rawFormPdf([text('name', 'From the form')], {}, [
      streamObject(30, bytesOf(attached), '/Type /EmbeddedFile'),
    ])
    expect(await values(outer)).toEqual({ name: 'From the form' })
    const model = await PdfModel.load(outer)
    expect(model.objects.get(30)?.stream).toHaveLength(attached.length)
  })

  it('reads the fields a hybrid file keeps only in its cross-reference stream', async () => {
    expect(await values(compressedCheckboxPdf(['agree', 'decline']))).toEqual({ agree: false, decline: false })
  })

  it('leaves out an object a later revision deletes', async () => {
    const base = rawFormPdf([text('kept', 'Yes'), text('gone', 'Yes')])
    const previous = /startxref\s+(\d+)/.exec(latin1(base))![1]
    const update = `xref\n11 1\n0000000000 00001 f \ntrailer\n<< /Size 12 /Root 1 0 R /Prev ${previous} >>\nstartxref\n${base.length}\n%%EOF\n`
    expect(await values(bytesOf(latin1(base) + update))).toEqual({ kept: 'Yes' })
  })

  it('follows a chain that points back at itself once', async () => {
    const base = latin1(rawFormPdf([text('name', 'Ada')]))
    const start = /startxref\s+(\d+)/.exec(base)![1]!
    expect(await values(bytesOf(base.replace('/Root 1 0 R', `/Root 1 0 R /Prev ${start}`)))).toEqual({ name: 'Ada' })
  })

  it('reads a file with bytes before its header', async () => {
    expect(await values(bytesOf(`junk\r\n\r\n${latin1(rawFormPdf([text('name', 'Ada')]))}`))).toEqual({ name: 'Ada' })
  })

  it.each([
    ['points nowhere', (file: string) => file.replace(/startxref\s+\d+/, 'startxref\n999999')],
    ['is missing', (file: string) => file.slice(0, file.lastIndexOf('xref\n0'))],
    ['names wrong offsets', (file: string) => file.replace(/\d{10} 00000 n/g, '0000000012 00000 n')],
  ])(
    'finds the objects of a damaged file whose cross-reference %s, and appends one that lists them',
    async (_case, damage) => {
      const damaged = bytesOf(damage(latin1(rawFormPdf([text('name', 'Ada')]))))
      expect(await values(damaged)).toEqual({ name: 'Ada' })
      const filled = await renderPdf({ template: damaged, data: { name: 'Grace' }, bindings: { name: 'name' } })
      expect(await values(filled)).toEqual({ name: 'Grace' })
      expect(latin1(filled).startsWith(latin1(damaged))).toBe(true)
      const listed = lastTable(filled)
      expect([...listed.keys()].sort((a, b) => a - b)).toEqual(
        [...(await PdfModel.load(filled)).objects.keys()].sort((a, b) => a - b),
      )
      for (const [object, at] of listed) expect(latin1(filled).slice(at)).toMatch(new RegExp(`^${object} 0 obj`))
    },
  )

  it('reads back a file this package updated several times', async () => {
    let pdf: Uint8Array = textFieldsPdf(['a', 'b'])
    for (const value of ['one', 'two', 'three'])
      pdf = await renderPdf({ template: pdf, data: { a: value }, bindings: { a: 'a' } })
    expect(latin1(pdf).match(/%%EOF/g)).toHaveLength(4)
    const form = { kind: 'form', name: 'f', fields: { a: { type: 'text' } } } as never
    expect((await extractPdfData({ pdf, form, bindings: { a: 'a' } })).data.fields).toEqual({ a: 'three' })
  })
})
