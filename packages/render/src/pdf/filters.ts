import { inflateWithin } from '../inflate'
import type { ReadBudget } from './limits'
import { isDict, isName, type PdfDict, type PdfValue } from './objects'
import { isWhitespaceCode } from './parser'

const MAX_FILTERS = 8

type Resolve = (value: PdfValue | undefined) => PdfValue | undefined

export function inflate(bytes: Uint8Array, budget: ReadBudget): Uint8Array {
  const header = ((bytes[0] ?? 0) << 8) | (bytes[1] ?? 0)
  if ((header & 0x0f00) !== 0x0800 || header % 31 !== 0) throw new Error('A FlateDecode stream holds no zlib data')
  const inflated = inflateWithin(bytes.subarray(2), budget.streamLimit(), () => budget.exceeded())
  budget.spendDecoded(inflated.length)
  return inflated
}

function hexDigit(code: number): number | undefined {
  if (code >= 0x30 && code <= 0x39) return code - 0x30
  const letter = code | 0x20
  return letter >= 0x61 && letter <= 0x66 ? letter - 0x61 + 10 : undefined
}

function asciiHex(bytes: Uint8Array): Uint8Array {
  const output = new Uint8Array(Math.ceil(bytes.length / 2))
  let digits = 0
  for (const code of bytes) {
    if (code === 0x3e) break
    const digit = hexDigit(code)
    if (digit === undefined) continue
    output[digits >> 1]! |= digits % 2 === 0 ? digit << 4 : digit
    digits++
  }
  return output.slice(0, Math.ceil(digits / 2))
}

function ascii85Length(bytes: Uint8Array): number {
  let zeroGroups = 0
  let digits = 0
  for (const code of bytes) {
    if (code === 0x7a) zeroGroups++
    else if (!isWhitespaceCode(code)) digits++
  }
  return 4 * (zeroGroups + Math.floor(digits / 5)) + Math.max(0, (digits % 5) - 1)
}

function ascii85(encoded: Uint8Array, budget: ReadBudget): Uint8Array {
  const end = encoded.indexOf(0x7e)
  const bytes = end === -1 ? encoded : encoded.subarray(0, end)
  const length = ascii85Length(bytes)
  if (length > budget.streamLimit()) budget.exceeded()
  const output = new Uint8Array(length)
  let written = 0
  let value = 0
  let digits = 0
  const flush = (count: number) => {
    for (let index = 0; index < count; index++) output[written++] = Math.floor(value / 256 ** (3 - index)) & 0xff
    value = 0
    digits = 0
  }
  for (const code of bytes) {
    if (isWhitespaceCode(code)) continue
    if (code === 0x7a && digits === 0) {
      written += 4
      continue
    }
    if (code < 0x21 || code > 0x75) throw new Error('An ASCII85Decode stream holds a byte outside its alphabet')
    value = value * 85 + code - 0x21
    digits++
    if (digits === 5) flush(4)
  }
  if (digits > 1) {
    const count = digits - 1
    for (; digits < 5; digits++) value = value * 85 + 84
    flush(count)
  }
  return output
}

function paeth(left: number, above: number, upperLeft: number): number {
  const estimate = left + above - upperLeft
  const leftDistance = Math.abs(estimate - left)
  const aboveDistance = Math.abs(estimate - above)
  const upperLeftDistance = Math.abs(estimate - upperLeft)
  if (leftDistance <= aboveDistance && leftDistance <= upperLeftDistance) return left
  return aboveDistance <= upperLeftDistance ? above : upperLeft
}

function pngPrediction(filter: number, left: number, above: number, upperLeft: number): number {
  if (filter === 1) return left
  if (filter === 2) return above
  if (filter === 3) return (left + above) >> 1
  if (filter === 4) return paeth(left, above, upperLeft)
  return 0
}

function unpredict(bytes: Uint8Array, parms: PdfDict | undefined, resolve: Resolve): Uint8Array {
  const setting = (key: string, fallback: number): number => {
    const value = resolve(parms?.entries.get(key))
    return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : fallback
  }
  const predictor = setting('Predictor', 1)
  if (predictor === 1) return bytes
  const bits = setting('BitsPerComponent', 8)
  const samples = setting('Colors', 1)
  const pixel = Math.max(1, Math.ceil((samples * bits) / 8))
  const row = Math.ceil((setting('Columns', 1) * samples * bits) / 8)
  if (predictor === 2) {
    if (bits !== 8) throw new Error(`The TIFF predictor is not supported for ${bits}-bit components`)
    const output = bytes.slice()
    for (let index = 0; index < output.length; index++)
      if (index % row >= pixel) output[index] = output[index]! + output[index - pixel]!
    return output
  }
  const rows = Math.ceil(bytes.length / (row + 1))
  const output = new Uint8Array(Math.max(0, bytes.length - rows))
  for (let line = 0; line < rows; line++) {
    const from = line * (row + 1)
    const to = line * row
    const filter = bytes[from]!
    const width = Math.min(row, bytes.length - from - 1)
    for (let column = 0; column < width; column++) {
      const left = column >= pixel ? output[to + column - pixel]! : 0
      const above = line > 0 ? output[to + column - row]! : 0
      const upperLeft = line > 0 && column >= pixel ? output[to + column - row - pixel]! : 0
      output[to + column] = bytes[from + 1 + column]! + pngPrediction(filter, left, above, upperLeft)
    }
  }
  return output
}

function list(value: PdfValue | undefined, resolve: Resolve): Array<PdfValue | undefined> {
  const resolved = resolve(value)
  if (resolved === undefined || resolved === null) return []
  return Array.isArray(resolved) ? resolved.map((entry) => resolve(entry)) : [resolved]
}

export function decodeFilters(dict: PdfDict, raw: Uint8Array, resolve: Resolve, budget: ReadBudget): Uint8Array {
  const filters = list(dict.entries.get('Filter'), resolve)
  const parms = list(dict.entries.get('DecodeParms'), resolve)
  if (filters.length > MAX_FILTERS) throw new Error(`A stream names ${filters.length} filters`)
  let bytes = raw
  filters.forEach((filter, index) => {
    const name = isName(filter) ? filter.value : undefined
    if (name === 'FlateDecode') {
      const own = parms[index]
      bytes = unpredict(inflate(bytes, budget), isDict(own) ? own : undefined, resolve)
    } else if (name === 'ASCIIHexDecode') bytes = asciiHex(bytes)
    else if (name === 'ASCII85Decode') bytes = ascii85(bytes, budget)
    else throw new Error(`Unsupported stream filter: ${name ?? 'unnamed'}`)
    if (name !== 'FlateDecode') budget.spendDecoded(bytes.length)
  })
  if (filters.length === 0) budget.spendDecoded(bytes.length)
  return bytes
}
