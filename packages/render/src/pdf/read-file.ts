import { decodeFilters } from './filters'
import { MAX_OBJECT_NUMBER, PdfLimitError, type ReadBudget } from './limits'
import { isDict, isName, isRef, type PdfDict, type PdfObject, type PdfRef, type PdfValue } from './objects'
import { isRegularCode, isWhitespaceCode, Parser, PdfSyntaxError } from './parser'
import { byteString } from './text-string'
import type { ObjectPlace } from './writer'

export interface PdfFileContents {
  objects: Map<number, PdfObject>
  trailer: PdfDict
  encrypted: boolean
  /** Where the `%PDF-` header stands, which the file's offsets count from. */
  origin: number
  previousXref?: number
  /** For a file whose cross-reference table is damaged: where the search found the objects that stand as they are written. */
  recovered?: Map<number, ObjectPlace>
}

type XrefEntry =
  { kind: 'free' } | { kind: 'offset'; offset: number } | { kind: 'compressed'; container: number; index: number }

interface XrefSection {
  entries: Map<number, XrefEntry>
  trailer: PdfDict
}

interface PlacedObject {
  record: PdfObject
  start: number
  end: number
}

interface PendingStream {
  record: PdfObject
  start: number
  length: PdfRef
}

const FREE: XrefEntry = { kind: 'free' }
const TYPICAL_ENTRY_LIMIT = 1_000_000

const typeName = (value: PdfValue | undefined): string | undefined => {
  const type = isDict(value) ? value.entries.get('Type') : undefined
  return isName(type) ? type.value : undefined
}

const isCount = (value: PdfValue | undefined): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

const isDigit = (code: number): boolean => code >= 0x30 && code <= 0x39

class PdfFileReader {
  readonly source: string
  readonly objects = new Map<number, PdfObject>()
  private endstream = { from: 0, at: -2 }
  private pending: PendingStream[] = []

  constructor(
    readonly bytes: Uint8Array,
    private readonly budget: ReadBudget,
    source?: string,
  ) {
    this.source = source ?? byteString(bytes)
  }

  private readonly resolve = (value: PdfValue | undefined): PdfValue | undefined =>
    isRef(value) ? this.objects.get(value.object)?.value : value

  private parseAt(source: string, offset: number): { value: PdfValue; end: number } | undefined {
    const parser = new Parser(source, offset)
    try {
      const value = parser.parse()
      return { value, end: parser.offset }
    } catch (error) {
      if (error instanceof PdfSyntaxError) return undefined
      throw error
    } finally {
      this.budget.spendParsing(parser.offset - offset)
    }
  }

  private nextEndstream(from: number): number {
    const known = this.endstream
    if (known.at === -2 || from < known.from || (known.at !== -1 && from > known.at))
      this.endstream = { from, at: this.source.indexOf('endstream', from) }
    return this.endstream.at
  }

  private streamBytes(start: number, length: PdfValue | undefined): Uint8Array | undefined {
    if (isCount(length) && start + length <= this.bytes.length) {
      const terminator = /[\0\t\n\f\r ]{0,16}endstream/y
      terminator.lastIndex = start + length
      if (terminator.test(this.source)) return this.bytes.subarray(start, start + length)
    }
    let end = this.nextEndstream(start)
    if (end === -1) return isCount(length) ? this.bytes.subarray(start, start + length) : undefined
    if (end > start && this.bytes[end - 1] === 0x0a) end--
    if (end > start && this.bytes[end - 1] === 0x0d) end--
    return this.bytes.subarray(start, end)
  }

  private bodyAt(object: number, generation: number, start: number): PlacedObject | undefined {
    const parsed = this.parseAt(this.source, start)
    if (!parsed) return undefined
    const record: PdfObject = { object, generation, value: parsed.value }
    const keyword = /[\0\t\n\f\r ]*stream[\t ]*(?:\r\n|\n|\r)/y
    keyword.lastIndex = parsed.end
    if (!isDict(parsed.value) || !keyword.test(this.source)) return { record, start, end: parsed.end }
    const streamStart = keyword.lastIndex
    const length = parsed.value.entries.get('Length')
    const stream = this.streamBytes(streamStart, isRef(length) ? this.resolve(length) : length)
    if (stream) record.stream = stream
    if (isRef(length)) this.pending.push({ record, start: streamStart, length })
    return { record, start, end: streamStart + (stream?.length ?? 0) }
  }

  private settleIndirectLengths(): void {
    for (const { record, start, length } of this.pending) {
      const stream = this.streamBytes(start, this.resolve(length))
      if (stream) record.stream = stream
    }
  }

  objectAt(offset: number): PlacedObject | undefined {
    const header = /[\0\t\n\f\r ]*(\d{1,10})[\0\t\n\f\r ]+(\d{1,5})[\0\t\n\f\r ]+obj/y
    header.lastIndex = offset
    const match = header.exec(this.source)
    if (!match || isRegularCode(this.source.charCodeAt(header.lastIndex))) return undefined
    const start = header.lastIndex
    const object = Number(match[1])
    const generation = Number(match[2])
    return this.bodyAt(object, generation, start) ?? { record: { object, generation, value: null }, start, end: start }
  }

  private compressedObjects(container: PdfObject): { content: string; offsets: Map<number, number>; order: number[] } {
    if (!isDict(container.value) || !container.stream) return { content: '', offsets: new Map(), order: [] }
    const { entries } = container.value
    const count = this.resolve(entries.get('N'))
    const first = this.resolve(entries.get('First'))
    if (!isCount(count) || !isCount(first)) return { content: '', offsets: new Map(), order: [] }
    let decoded: Uint8Array
    try {
      decoded = decodeFilters(container.value, container.stream, this.resolve, this.budget)
    } catch (error) {
      if (error instanceof PdfLimitError) throw error
      throw new Error(
        `PDF object stream ${container.object} cannot be read: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      )
    }
    this.budget.allowParsing(decoded.length)
    const content = byteString(decoded)
    const offsets = new Map<number, number>()
    const order: number[] = []
    const pair = /[\0\t\n\f\r ]*(\d+)[\0\t\n\f\r ]+(\d+)/y
    while (order.length < count && pair.lastIndex < first) {
      const match = pair.exec(content)
      if (!match) break
      const object = Number(match[1])
      order.push(object)
      if (!offsets.has(object)) offsets.set(object, first + Number(match[2]))
    }
    return { content, offsets, order }
  }

  private setCompressed(content: string, object: number, offset: number): void {
    if (object > MAX_OBJECT_NUMBER) return
    const parsed = this.parseAt(content, offset)
    if (parsed) this.objects.set(object, { object, generation: 0, value: parsed.value })
  }

  private xrefTable(offset: number): XrefSection | undefined {
    const start = /[\0\t\n\f\r ]*xref(?=[\0\t\n\f\r ])/y
    start.lastIndex = offset
    if (!start.test(this.source)) return undefined
    const entries = new Map<number, XrefEntry>()
    const subsection = /[\0\t\n\f\r ]*(\d+)[\0\t\n\f\r ]+(\d+)(?=[\0\t\n\f\r ])/y
    const entry = /[\0\t\n\f\r ]*(\d{1,10})[\0\t\n\f\r ]+(\d{1,5})[\0\t\n\f\r ]+([nf])/y
    let position = start.lastIndex
    while (true) {
      subsection.lastIndex = position
      const head = subsection.exec(this.source)
      if (!head) break
      position = subsection.lastIndex
      const first = Number(head[1])
      const count = Number(head[2])
      for (let index = 0; index < count; index++) {
        entry.lastIndex = position
        const match = entry.exec(this.source)
        if (!match) return undefined
        position = entry.lastIndex
        const object = first + index
        if (object > MAX_OBJECT_NUMBER || entries.has(object)) continue
        const at = Number(match[1])
        entries.set(object, match[3] === 'n' && at > 0 ? { kind: 'offset', offset: at } : FREE)
      }
    }
    const keyword = /[\0\t\n\f\r ]*trailer/y
    keyword.lastIndex = position
    if (!keyword.test(this.source)) return undefined
    const trailer = this.parseAt(this.source, keyword.lastIndex)?.value
    return isDict(trailer) ? { entries, trailer } : undefined
  }

  private xrefStream(offset: number): XrefSection | undefined {
    const record = this.objectAt(offset)?.record
    if (!record?.stream || !isDict(record.value) || typeName(record.value) !== 'XRef') return undefined
    const { entries: dict } = record.value
    const widths = dict.get('W')
    if (!Array.isArray(widths) || widths.length < 3 || !widths.every(isCount)) return undefined
    const [typeWidth, secondWidth, thirdWidth] = widths as number[]
    const width = (widths as number[]).reduce((total, item) => total + item, 0)
    if (width === 0) return undefined
    let data: Uint8Array
    try {
      data = decodeFilters(record.value, record.stream, this.resolve, this.budget)
    } catch (error) {
      if (error instanceof PdfLimitError) throw error
      return undefined
    }
    const size = dict.get('Size')
    const index = dict.get('Index') ?? [0, isCount(size) ? size : 0]
    if (!Array.isArray(index) || !index.every(isCount)) return undefined
    const entries = new Map<number, XrefEntry>()
    let position = 0
    const read = (bytes: number): number => {
      let value = 0
      for (let step = 0; step < bytes; step++) value = value * 256 + data[position++]!
      return value
    }
    for (let section = 0; section + 1 < index.length; section += 2) {
      const first = index[section] as number
      const count = index[section + 1] as number
      for (let item = 0; item < count && position + width <= data.length; item++) {
        const after = position + width
        const type = typeWidth === 0 ? 1 : read(typeWidth!)
        const second = read(secondWidth!)
        const third = read(thirdWidth!)
        position = after
        const object = first + item
        if (object > MAX_OBJECT_NUMBER || entries.has(object)) continue
        if (type === 1 && second > 0) entries.set(object, { kind: 'offset', offset: second })
        else if (type === 2) entries.set(object, { kind: 'compressed', container: second, index: third })
        else entries.set(object, FREE)
        if (entries.size > TYPICAL_ENTRY_LIMIT + this.source.length)
          throw new PdfLimitError('parsing', 'its cross-reference stream lists more objects than its size explains')
      }
    }
    return { entries, trailer: record.value }
  }

  private xrefChain(
    startxref: number,
    origin: number,
  ): { entries: Map<number, XrefEntry>; trailers: PdfDict[] } | undefined {
    const entries = new Map<number, XrefEntry>()
    const trailers: PdfDict[] = []
    const seen = new Set<number>()
    let offset: number | undefined = startxref
    while (offset !== undefined && !seen.has(offset)) {
      seen.add(offset)
      const table = this.xrefTable(offset + origin)
      const section: XrefSection | undefined = table ?? this.xrefStream(offset + origin)
      if (!section) return undefined
      const hybrid = table?.trailer.entries.get('XRefStm')
      if (table && isCount(hybrid)) {
        const hidden = this.xrefStream(hybrid + origin)
        if (!hidden) return undefined
        for (const [object, entry] of hidden.entries)
          if ((table.entries.get(object) ?? FREE).kind === 'free') table.entries.set(object, entry)
      }
      for (const [object, entry] of section.entries) if (!entries.has(object)) entries.set(object, entry)
      trailers.push(section.trailer)
      const previous: PdfValue | undefined = section.trailer.entries.get('Prev')
      offset = isCount(previous) && previous > 0 ? previous : undefined
    }
    return { entries, trailers }
  }

  indexed(startxref: number, origin: number): PdfFileContents | undefined {
    const chain = this.xrefChain(startxref, origin)
    if (!chain) return undefined
    const trailer = chain.trailers[0]!
    const contents = (): PdfFileContents => ({
      objects: this.objects,
      trailer,
      encrypted: chain.trailers.some((dict) => dict.entries.has('Encrypt')),
      origin,
      previousXref: startxref,
    })
    if (contents().encrypted) return contents()
    const placed = [...chain.entries].flatMap(([object, entry]) =>
      entry.kind === 'offset' ? [{ object, offset: entry.offset + origin }] : [],
    )
    for (const { object, offset } of placed.sort((left, right) => left.offset - right.offset)) {
      const found = this.objectAt(offset)
      if (found?.record.object !== object) return undefined
      if (found.end > found.start) this.objects.set(object, found.record)
    }
    this.settleIndirectLengths()
    const compressed = new Map<number, Array<{ object: number; index: number }>>()
    for (const [object, entry] of chain.entries) {
      if (entry.kind !== 'compressed') continue
      const members = compressed.get(entry.container)
      if (members) members.push({ object, index: entry.index })
      else compressed.set(entry.container, [{ object, index: entry.index }])
    }
    const containers = [...compressed].map(([number, members]) => ({ container: this.objects.get(number), members }))
    for (const { container, members } of containers) {
      if (!container?.stream || typeName(container.value) !== 'ObjStm') return undefined
      const { content, offsets, order } = this.compressedObjects(container)
      for (const { object } of members) {
        const offset = offsets.get(object)
        if (offset !== undefined) this.setCompressed(content, object, offset)
      }
      if (order.length === 0) return undefined
    }
    this.settleIndirectLengths()
    const root = this.resolve(trailer.entries.get('Root'))
    return isDict(root) && isDict(this.resolve(root.entries.get('Pages'))) ? contents() : undefined
  }

  private headerBefore(
    keyword: number,
    floor: number,
  ): { object: number; generation: number; start: number } | undefined {
    const back = (from: number, accepts: (code: number) => boolean): number => {
      let at = from
      while (at > floor && accepts(this.source.charCodeAt(at - 1))) at--
      return at
    }
    const generationEnd = back(keyword, isWhitespaceCode)
    const generationStart = back(generationEnd, isDigit)
    const objectEnd = back(generationStart, isWhitespaceCode)
    const start = back(objectEnd, isDigit)
    if (generationEnd === keyword || generationStart === generationEnd || objectEnd === generationStart)
      return undefined
    if (start === objectEnd || objectEnd - start > 10 || generationEnd - generationStart > 5) return undefined
    const before = start - 1
    const separated =
      before < 0 ||
      !isRegularCode(this.source.charCodeAt(before)) ||
      this.source.startsWith('endobj', start - 'endobj'.length)
    if (!separated) return undefined
    return {
      object: Number(this.source.slice(start, objectEnd)),
      generation: Number(this.source.slice(generationStart, generationEnd)),
      start,
    }
  }

  scanned(startxref: number | undefined, origin: number): PdfFileContents {
    const found: PlacedObject[] = []
    const places = new Map<number, ObjectPlace>()
    const trailers: { offset: number; dict: PdfDict }[] = []
    let from = 0
    let gap = 0
    let next = this.source.indexOf('trailer')
    const readTrailers = (end: number): void => {
      while (next !== -1 && next < end) {
        const parsed = next < gap ? undefined : this.parseAt(this.source, next + 'trailer'.length)
        if (parsed && isDict(parsed.value)) trailers.push({ offset: next, dict: parsed.value })
        next = this.source.indexOf('trailer', Math.max(gap, parsed?.end ?? next + 'trailer'.length))
      }
    }
    for (let at = this.source.indexOf('obj'); at !== -1; at = this.source.indexOf('obj', from)) {
      const header = isRegularCode(this.source.charCodeAt(at + 3)) ? undefined : this.headerBefore(at, from)
      from = at + 3
      if (!header || header.object > MAX_OBJECT_NUMBER) continue
      const placed = this.bodyAt(header.object, header.generation, from)
      if (!placed) continue
      this.objects.set(header.object, placed.record)
      places.set(header.object, { offset: header.start - origin, generation: header.generation })
      found.push(placed)
      readTrailers(header.start)
      from = placed.end
      gap = placed.end
    }
    readTrailers(this.source.length)
    this.settleIndirectLengths()
    const sections = found.filter(({ record }) => typeName(record.value) === 'XRef')
    const dictionaries = [
      ...trailers,
      ...sections.map(({ start, record }) => ({ offset: start, dict: record.value as PdfDict })),
    ].sort((left, right) => left.offset - right.offset)
    const encrypted = dictionaries.some(({ dict }) => dict.entries.has('Encrypt'))
    if (!encrypted) for (const object of this.expandScanned(found)) places.delete(object)
    for (const { object, value, stream } of this.objects.values())
      if (stream && isDict(value) && this.resolve(value.entries.get('Length')) !== stream.length) places.delete(object)
    const holdsRoot = ({ dict }: { dict: PdfDict }): boolean => isDict(this.resolve(dict.entries.get('Root')))
    const named = this.startsSection(startxref) ? dictionaries.find(({ offset }) => offset >= startxref) : undefined
    const trailer =
      named && holdsRoot(named) ? named : (dictionaries.filter(holdsRoot).at(-1) ?? named ?? dictionaries.at(-1))
    return {
      objects: this.objects,
      trailer: trailer?.dict ?? { kind: 'dict', entries: new Map() },
      encrypted,
      origin,
      recovered: places,
    }
  }

  private startsSection(offset: number | undefined): offset is number {
    return (
      offset !== undefined &&
      /^[\0\t\n\f\r ]*(?:xref|\d+[\0\t\n\f\r ]+\d+[\0\t\n\f\r ]+obj)/.test(this.source.slice(offset, offset + 64))
    )
  }

  private expandScanned(found: readonly PlacedObject[]): Set<number> {
    const compressed = new Set<number>()
    const lastPlace = new Map<number, number>()
    for (const { record, start } of found)
      if (this.objects.get(record.object) === record) lastPlace.set(record.object, start)
    for (const { record, start } of found) {
      if (typeName(record.value) !== 'ObjStm') continue
      const { content, offsets } = this.compressedObjects(record)
      for (const [object, offset] of offsets) {
        if ((lastPlace.get(object) ?? -1) > start) continue
        this.setCompressed(content, object, offset)
        lastPlace.set(object, start)
        compressed.add(object)
      }
    }
    this.settleIndirectLengths()
    return compressed
  }
}

function lastStartxref(source: string): number | undefined {
  const at = source.lastIndexOf('startxref')
  if (at === -1) return undefined
  const value = /^[\0\t\n\f\r ]*(\d{1,15})/.exec(
    source.slice(at + 'startxref'.length, at + 'startxref'.length + 64),
  )?.[1]
  return value === undefined ? undefined : Number(value)
}

export function readPdfFile(bytes: Uint8Array, budget: ReadBudget): PdfFileContents {
  const source = byteString(bytes)
  const startxref = lastStartxref(source)
  const header = Math.max(0, source.slice(0, 1024).indexOf('%PDF-'))
  if (startxref !== undefined) {
    for (const origin of header > 0 ? [0, header] : [0]) {
      const contents = new PdfFileReader(bytes, budget, source).indexed(startxref, origin)
      if (contents) return contents
    }
  }
  return new PdfFileReader(bytes, budget, source).scanned(startxref, header)
}
