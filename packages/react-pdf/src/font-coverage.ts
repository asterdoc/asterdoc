import { brotliDecompressSync, inflateSync } from 'node:zlib'

const WOFF2_KNOWN_TAGS =
  'cmap head hhea hmtx maxp name OS/2 post cvt_ fpgm glyf loca prep CFF_ VORG EBDT EBLC gasp hdmx kern LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL SVG_ sbix acnt avar bdat bloc bsln cvar fdsc feat fmtx fvar gvar hsty just lcar mort morx opbd prop trak Zapf Silf Glat Gloc Feat Sill'.split(
    ' ',
  )
const WOFF2_CUSTOM_TAG = 63
const LAST_CODEPOINT = 0x10ffff
const SYMBOL_BASE = 0xf000

function viewOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

function tagAt(view: DataView, offset: number): string {
  return String.fromCharCode(...[0, 1, 2, 3].map((index) => view.getUint8(offset + index)))
}

function sfntCmaps(bytes: Uint8Array): Uint8Array[] {
  const view = viewOf(bytes)
  const starts =
    tagAt(view, 0) === 'ttcf'
      ? Array.from({ length: view.getUint32(8) }, (_, index) => view.getUint32(12 + index * 4))
      : [0]
  return starts.flatMap((start) =>
    Array.from({ length: view.getUint16(start + 4) }, (_, index) => start + 12 + index * 16)
      .filter((record) => tagAt(view, record) === 'cmap')
      .map((record) => {
        const offset = view.getUint32(record + 8)
        return bytes.subarray(offset, offset + view.getUint32(record + 12))
      }),
  )
}

interface WoffTable {
  record: number
  data: Uint8Array
}

function woffTables(bytes: Uint8Array): WoffTable[] {
  const view = viewOf(bytes)
  return Array.from({ length: view.getUint16(12) }, (_, index) => 44 + index * 20).map((record) => {
    const offset = view.getUint32(record + 4)
    const stored = bytes.subarray(offset, offset + view.getUint32(record + 8))
    return {
      record,
      data: stored.length < view.getUint32(record + 12) ? new Uint8Array(inflateSync(stored)) : stored,
    }
  })
}

export function withoutWoffPacking(bytes: Uint8Array): Uint8Array {
  const packed = viewOf(bytes)
  if (tagAt(packed, 0) !== 'wOFF') return bytes
  const tables = woffTables(bytes)
  const aligned = (length: number) => (length + 3) & ~3
  const headerLength = 12 + tables.length * 16
  const font = new Uint8Array(tables.reduce((length, { data }) => length + aligned(data.length), headerLength))
  const view = viewOf(font)
  const searchable = 2 ** Math.floor(Math.log2(tables.length))
  view.setUint32(0, packed.getUint32(4))
  view.setUint16(4, tables.length)
  view.setUint16(6, searchable * 16)
  view.setUint16(8, Math.log2(searchable))
  view.setUint16(10, (tables.length - searchable) * 16)
  let offset = headerLength
  for (const [index, { record, data }] of tables.entries()) {
    const at = 12 + index * 16
    view.setUint32(at, packed.getUint32(record))
    view.setUint32(at + 4, packed.getUint32(record + 16))
    view.setUint32(at + 8, offset)
    view.setUint32(at + 12, data.length)
    font.set(data, offset)
    offset += aligned(data.length)
  }
  return font
}

function woffCmaps(bytes: Uint8Array): Uint8Array[] {
  const view = viewOf(bytes)
  return woffTables(bytes)
    .filter(({ record }) => tagAt(view, record) === 'cmap')
    .map(({ data }) => data)
}

function woff2Cmaps(bytes: Uint8Array): Uint8Array[] {
  const view = viewOf(bytes)
  let position = 48
  const base128 = (): number => {
    let value = 0
    let byte: number
    do {
      byte = view.getUint8(position++)
      value = value * 128 + (byte & 0x7f)
    } while (byte & 0x80)
    return value
  }
  const base255 = (): number => {
    const code = view.getUint8(position++)
    if (code === 253) {
      position += 2
      return view.getUint16(position - 2)
    }
    if (code === 254) return view.getUint8(position++) + 506
    return code === 255 ? view.getUint8(position++) + 253 : code
  }
  const found: { offset: number; length: number }[] = []
  let offset = 0
  for (let index = 0; index < view.getUint16(12); index++) {
    const flags = view.getUint8(position++)
    let tag = WOFF2_KNOWN_TAGS[flags & 0x3f]
    if ((flags & 0x3f) === WOFF2_CUSTOM_TAG) {
      tag = tagAt(view, position)
      position += 4
    }
    const version = flags >> 6
    let length = base128()
    if (tag === 'glyf' || tag === 'loca' ? version !== 3 : version !== 0) length = base128()
    if (tag === 'cmap') found.push({ offset, length })
    offset += length
  }
  if (tagAt(view, 4) === 'ttcf') {
    position += 4
    for (let fonts = base255(); fonts > 0; fonts--) {
      const tables = base255()
      position += 4
      for (let index = 0; index < tables; index++) base255()
    }
  }
  const data = new Uint8Array(brotliDecompressSync(bytes.subarray(position, position + view.getUint32(20))))
  return found.map((table) => data.subarray(table.offset, table.offset + table.length))
}

function addSubtable(view: DataView, start: number, add: (codepoint: number) => void): void {
  const format = view.getUint16(start)
  if (format === 0) {
    for (let code = 0; code < 256; code++) if (view.getUint8(start + 6 + code) !== 0) add(code)
  } else if (format === 4) {
    const segments = view.getUint16(start + 6) / 2
    const ends = start + 14
    const starts = ends + segments * 2 + 2
    for (let segment = 0; segment < segments; segment++) {
      const first = view.getUint16(starts + segment * 2)
      const last = view.getUint16(ends + segment * 2)
      const delta = view.getUint16(starts + (segments + segment) * 2)
      const rangeAt = starts + (segments * 2 + segment) * 2
      const range = view.getUint16(rangeAt)
      for (let code = first; code <= last && code !== 0xffff; code++) {
        const glyph = range === 0 ? code : view.getUint16(rangeAt + range + (code - first) * 2)
        if (glyph !== 0 && ((glyph + delta) & 0xffff) !== 0) add(code)
      }
    }
  } else if (format === 6 || format === 10) {
    const wide = format === 10
    const first = wide ? view.getUint32(start + 12) : view.getUint16(start + 6)
    const count = wide ? view.getUint32(start + 16) : view.getUint16(start + 8)
    for (let index = 0; index < count; index++) {
      if (view.getUint16(start + (wide ? 20 : 10) + index * 2) !== 0) add(first + index)
    }
  } else if (format === 12 || format === 13) {
    for (let group = 0; group < view.getUint32(start + 12); group++) {
      const at = start + 16 + group * 12
      const first = view.getUint32(at)
      const last = Math.min(view.getUint32(at + 4), LAST_CODEPOINT)
      const glyph = view.getUint32(at + 8)
      for (let code = first; code <= last; code++) {
        if (glyph + (format === 12 ? code - first : 0) !== 0) add(code)
      }
    }
  }
}

export function fontCoverage(bytes: Uint8Array): ReadonlySet<number> {
  const signature = tagAt(viewOf(bytes), 0)
  const cmaps = signature === 'wOF2' ? woff2Cmaps(bytes) : signature === 'wOFF' ? woffCmaps(bytes) : sfntCmaps(bytes)
  const covered = new Set<number>()
  for (const cmap of cmaps) {
    const view = viewOf(cmap)
    for (let index = 0; index < view.getUint16(2); index++) {
      const record = 4 + index * 8
      const platform = view.getUint16(record)
      const encoding = view.getUint16(record + 2)
      if (platform !== 0 && !(platform === 3 && (encoding === 0 || encoding === 1 || encoding === 10))) continue
      const isSymbol = platform === 3 && encoding === 0
      addSubtable(view, view.getUint32(record + 4), (codepoint) => {
        covered.add(codepoint)
        if (isSymbol && codepoint >= SYMBOL_BASE) covered.add(codepoint - SYMBOL_BASE)
      })
    }
  }
  return covered
}
