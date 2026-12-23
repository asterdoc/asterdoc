import { strFromU8 } from 'fflate'
import { inflateWithin } from '../inflate'
import { TemplateError } from '../template/errors'

export const MAX_DOCX_BYTES = 100 * 1024 * 1024

const TEMPLATE_PARTS = /^word\/(?:document\d*|header\d*|footer\d*|footnotes|endnotes)\.xml$/

const ZIP_END = 0x06054b50
const ZIP_END_LENGTH = 22
const ZIP_LONGEST_COMMENT = 65_535
const ZIP_ENTRY = 0x02014b50
const ZIP_ENTRY_LENGTH = 46
const ZIP_LOCAL_HEADER_LENGTH = 30
const ZIP64_END = 0x06064b50
const ZIP64_LOCATOR = 0x07064b50
const ZIP64_LOCATOR_LENGTH = 20
const ZIP64_EXTRA = 1
const HELD_IN_ZIP64 = 0xffffffff
const UTF8_NAME = 0x0800
const STORED = 0
const DEFLATED = 8

function tooLarge(): never {
  throw new TemplateError({
    code: 'package',
    message: `The Word file unpacks to more than ${MAX_DOCX_BYTES / 1024 / 1024} MB; reduce its images.`,
  })
}

function zipEnd(view: DataView): number {
  const last = view.byteLength - ZIP_END_LENGTH
  for (let offset = last; offset >= Math.max(0, last - ZIP_LONGEST_COMMENT); offset--)
    if (view.getUint32(offset, true) === ZIP_END) return offset
  throw new Error('The file has no zip directory')
}

function uint64(view: DataView, offset: number): number {
  return Number(view.getBigUint64(offset, true))
}

function zipDirectory(view: DataView): { entries: number; offset: number } {
  const end = zipEnd(view)
  const locator = end - ZIP64_LOCATOR_LENGTH
  if (locator < 0 || view.getUint32(locator, true) !== ZIP64_LOCATOR)
    return { entries: view.getUint16(end + 8, true), offset: view.getUint32(end + 16, true) }
  const zip64End = uint64(view, locator + 8)
  if (view.getUint32(zip64End, true) !== ZIP64_END) throw new Error('The zip64 directory is damaged')
  return { entries: uint64(view, zip64End + 24), offset: uint64(view, zip64End + 48) }
}

function zip64Extra(view: DataView, from: number, to: number): number | undefined {
  for (let offset = from; offset + 4 <= to; offset += 4 + view.getUint16(offset + 2, true))
    if (view.getUint16(offset, true) === ZIP64_EXTRA) return offset + 4
  return undefined
}

function entryPlace(view: DataView, entry: number, nameEnd: number): { size: number; header: number } {
  const size = view.getUint32(entry + 20, true)
  const header = view.getUint32(entry + 42, true)
  const extra = zip64Extra(view, nameEnd, nameEnd + view.getUint16(entry + 30, true))
  if (extra === undefined) return { size, header }
  let next = extra + (view.getUint32(entry + 24, true) === HELD_IN_ZIP64 ? 8 : 0)
  const held = (value: number): number => {
    if (value !== HELD_IN_ZIP64) return value
    next += 8
    return uint64(view, next - 8)
  }
  return { size: held(size), header: held(header) }
}

function unzip(bytes: Uint8Array): Record<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const directory = zipDirectory(view)
  const files: Record<string, Uint8Array> = {}
  let left = MAX_DOCX_BYTES
  let offset = directory.offset
  for (let entries = directory.entries; entries > 0; entries--) {
    if (view.getUint32(offset, true) !== ZIP_ENTRY) throw new Error('The zip directory is damaged')
    const isUtf8 = (view.getUint16(offset + 8, true) & UTF8_NAME) !== 0
    const method = view.getUint16(offset + 10, true)
    const nameEnd = offset + ZIP_ENTRY_LENGTH + view.getUint16(offset + 28, true)
    const name = strFromU8(bytes.subarray(offset + ZIP_ENTRY_LENGTH, nameEnd), !isUtf8)
    const { size, header } = entryPlace(view, offset, nameEnd)
    const start =
      header + ZIP_LOCAL_HEADER_LENGTH + view.getUint16(header + 26, true) + view.getUint16(header + 28, true)
    if (start + size > bytes.length) throw new Error('A zip entry ends after the file')
    const packed = bytes.subarray(start, start + size)
    if (method !== STORED && method !== DEFLATED) throw new Error(`Unknown zip compression ${method}`)
    if (method === STORED && size > left) tooLarge()
    const file = method === STORED ? packed.slice() : inflateWithin(packed, left, tooLarge)
    left -= file.length
    files[name] = file
    offset = nameEnd + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true)
  }
  return files
}

export function unpackDocx(template: Uint8Array): Record<string, Uint8Array> {
  try {
    return unzip(template)
  } catch (error) {
    if (error instanceof TemplateError) throw error
    throw new TemplateError({ code: 'package', message: 'The file is not a readable Word (.docx) file.' })
  }
}

export function templateParts(files: Record<string, Uint8Array>): Array<{ part: string; source: string }> {
  return Object.keys(files)
    .filter((part) => TEMPLATE_PARTS.test(part))
    .map((part) => {
      try {
        return { part, source: new TextDecoder('utf-8', { fatal: true }).decode(files[part]) }
      } catch {
        throw new TemplateError({ code: 'package', message: 'The part is not UTF-8 text.', location: part })
      }
    })
}
