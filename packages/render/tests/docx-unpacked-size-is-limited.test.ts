import { createTypeEnv } from '@asterdoc/expr'
import { zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { checkDocxTemplate, renderDocx } from '../src/docx'
import { MAX_DOCX_BYTES, unpackDocx } from '../src/docx/package'
import { docx, docxPackage, paragraph, wordPart } from './docx-fixtures'

const env = createTypeEnv({})

function declareSize(archive: Uint8Array, size: number): Uint8Array {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength)
  for (let offset = 0; offset < archive.length - 4; offset++) {
    if (view.getUint32(offset, true) === 0x02014b50) view.setUint32(offset + 24, size, true)
  }
  return archive
}

describe('a Word file that unpacks past the limit', () => {
  const template = docxPackage({
    'word/document.xml': wordPart('document', `<w:body>${paragraph('Hello')}</w:body>`),
    'word/media/a.bin': new Uint8Array(MAX_DOCX_BYTES / 2),
    'word/media/b.bin': new Uint8Array(MAX_DOCX_BYTES / 2),
  })

  it('is refused by render and reported by check', async () => {
    await expect(renderDocx({ template, data: {}, layer: 'contract' })).rejects.toMatchObject({
      name: 'TemplateError',
      code: 'package',
      layer: 'contract',
      message: expect.stringContaining('unpacks to more than 100 MB'),
    })
    expect(checkDocxTemplate(template, env)).toEqual([expect.objectContaining({ code: 'package' })])
  })
})

describe('a Word file that declares a wrong size for a part', () => {
  const declaringNothing = (length: number) => declareSize(zipSync({ 'word/media/a.bin': new Uint8Array(length) }), 0)

  it('is refused when the part unpacks past the limit', () => {
    expect(() => unpackDocx(declaringNothing(MAX_DOCX_BYTES + 1))).toThrow('unpacks to more than 100 MB')
  })

  it('is read whole when it does not', () => {
    expect(unpackDocx(declaringNothing(5_000_000))['word/media/a.bin']).toHaveLength(5_000_000)
  })
})

it('counts a part again for each name that points to it', () => {
  const archive = zipSync({ a: new Uint8Array(MAX_DOCX_BYTES / 2 + 1), b: new Uint8Array(1) })
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength)
  const entries = [...archive.keys()].filter(
    (offset) => offset < archive.length - 4 && view.getUint32(offset, true) === 0x02014b50,
  )
  view.setUint32(entries[1]! + 20, view.getUint32(entries[0]! + 20, true), true)
  view.setUint32(entries[1]! + 42, view.getUint32(entries[0]! + 42, true), true)
  view.setUint16(entries[1]! + 10, 8, true)
  expect(() => unpackDocx(archive)).toThrow('unpacks to more than 100 MB')
})

it('reads the parts another tool packed, stored or compressed, with names outside ASCII', () => {
  const parts = {
    'word/document.xml': new TextEncoder().encode('<w:document/>'),
    'word/media/größe 図.bin': new Uint8Array([1, 2, 3]),
    'word/empty.xml': new Uint8Array(0),
  }
  for (const level of [0, 6] as const) expect(unpackDocx(zipSync(parts, { level }))).toEqual(parts)
})

describe('a Word file with a zip64 directory', () => {
  const ZIP64_END_LENGTH = 56
  const ZIP64_LOCATOR_LENGTH = 20
  const MOVED_32 = 0xffffffff
  const MOVED_16 = 0xffff

  function zip64(archive: Uint8Array): Uint8Array {
    const source = new DataView(archive.buffer, archive.byteOffset, archive.byteLength)
    const end = archive.length - 22
    const directory = source.getUint32(end + 16, true)
    const entries: Uint8Array[] = []
    for (let offset = directory; offset < end;) {
      const nameEnd = offset + 46 + source.getUint16(offset + 28, true)
      const entry = new Uint8Array(nameEnd - offset + 28)
      entry.set(archive.subarray(offset, nameEnd))
      const view = new DataView(entry.buffer)
      const extra = nameEnd - offset
      view.setUint16(extra, 1, true)
      view.setUint16(extra + 2, 24, true)
      view.setBigUint64(extra + 4, BigInt(source.getUint32(offset + 24, true)), true)
      view.setBigUint64(extra + 12, BigInt(source.getUint32(offset + 20, true)), true)
      view.setBigUint64(extra + 20, BigInt(source.getUint32(offset + 42, true)), true)
      view.setUint32(20, MOVED_32, true)
      view.setUint32(24, MOVED_32, true)
      view.setUint16(30, 28, true)
      view.setUint32(42, MOVED_32, true)
      entries.push(entry)
      offset = nameEnd + source.getUint16(offset + 30, true)
    }
    const directoryLength = entries.reduce((total, entry) => total + entry.length, 0)
    const tail = new Uint8Array(ZIP64_END_LENGTH + ZIP64_LOCATOR_LENGTH + 22)
    const view = new DataView(tail.buffer)
    view.setUint32(0, 0x06064b50, true)
    view.setBigUint64(4, 44n, true)
    view.setBigUint64(24, BigInt(entries.length), true)
    view.setBigUint64(32, BigInt(entries.length), true)
    view.setBigUint64(40, BigInt(directoryLength), true)
    view.setBigUint64(48, BigInt(directory), true)
    view.setUint32(56, 0x07064b50, true)
    view.setBigUint64(64, BigInt(directory + directoryLength), true)
    view.setUint32(72, 1, true)
    view.setUint32(76, 0x06054b50, true)
    view.setUint16(84, MOVED_16, true)
    view.setUint16(86, MOVED_16, true)
    view.setUint32(88, MOVED_32, true)
    view.setUint32(92, MOVED_32, true)
    return new Uint8Array(Buffer.concat([archive.subarray(0, directory), ...entries, tail]))
  }

  it('is read like any other', () => {
    const parts = { 'word/document.xml': new TextEncoder().encode('<w:document/>'), 'word/a.bin': new Uint8Array(9) }
    for (const level of [0, 6] as const) expect(unpackDocx(zip64(zipSync(parts, { level })))).toEqual(parts)
  })

  it('is refused when it unpacks past the limit', () => {
    expect(() => unpackDocx(zip64(zipSync({ a: new Uint8Array(MAX_DOCX_BYTES + 1) })))).toThrow(
      'unpacks to more than 100 MB',
    )
  })
})

it('reports bytes that are not a Word file', async () => {
  const template = new TextEncoder().encode('not a zip file, only some text that is long enough')
  expect(checkDocxTemplate(template, env)).toEqual([
    { code: 'package', message: 'The file is not a readable Word (.docx) file.' },
  ])
  await expect(renderDocx({ template, data: {} })).rejects.toMatchObject({ code: 'package' })
})

it('renders a file under the limit', async () => {
  await expect(renderDocx({ template: docx(paragraph('Hello')), data: {} })).resolves.toBeInstanceOf(Uint8Array)
})
