import type { PdfDict, PdfName, PdfRef, PdfValue } from './objects'
import { byteString } from './text-string'

const MAX_VALUE_DEPTH = 256

const WHITESPACE = 1
const DELIMITER = 2
const NUMERIC = 4

const CLASSES = new Uint8Array(256)
for (const code of [0, 9, 10, 12, 13, 32]) CLASSES[code] = WHITESPACE
for (const char of '()<>[]{}/%') CLASSES[char.charCodeAt(0)] = DELIMITER
for (const char of '0123456789+-.') CLASSES[char.charCodeAt(0)] = NUMERIC

export const isWhitespaceCode = (code: number): boolean => CLASSES[code] === WHITESPACE
export const isRegularCode = (code: number): boolean =>
  !Number.isNaN(code) && CLASSES[code] !== WHITESPACE && CLASSES[code] !== DELIMITER
const isNumericCode = (code: number): boolean => CLASSES[code] === NUMERIC

const ESCAPES: Readonly<Record<string, string>> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' }
const OBJECT_KEYWORDS = new Set(['obj', 'endobj', 'stream', 'endstream', 'xref', 'trailer', 'startxref'])

export class PdfSyntaxError extends Error {
  constructor(problem: string, position: number) {
    super(`${problem} at byte ${position}`)
    this.name = 'PdfSyntaxError'
  }
}

export class Parser {
  private depth = 0

  constructor(
    private readonly source: string,
    private position = 0,
  ) {}

  get offset(): number {
    return this.position
  }

  parse(): PdfValue {
    this.skip()
    const char = this.source[this.position]
    if (char === '<')
      return this.source[this.position + 1] === '<' ? this.nested(() => this.dictionary()) : this.hexString()
    if (char === '[') return this.nested(() => this.array())
    if (char === '/') return this.name()
    if (char === '(') return this.literalString()
    if (isNumericCode(this.source.charCodeAt(this.position))) return this.numberOrRef()
    const start = this.position
    const word = this.word()
    if (word === 'true') return true
    if (word === 'false') return false
    if (word === 'null') return null
    throw new PdfSyntaxError(word === '' ? 'Unexpected end of PDF data or delimiter' : 'Unknown PDF keyword', start)
  }

  private nested<T>(read: () => T): T {
    if (++this.depth > MAX_VALUE_DEPTH) throw new PdfSyntaxError('PDF value nested too deeply', this.position)
    const value = read()
    this.depth--
    return value
  }

  private dictionary(): PdfDict {
    this.position += 2
    const entries = new Map<string, PdfValue>()
    while (true) {
      this.skip()
      this.assertNotAtEnd()
      if (this.source.startsWith('>>', this.position)) {
        this.position += 2
        return { kind: 'dict', entries }
      }
      if (this.source[this.position] !== '/') {
        this.skipStrayWord()
        continue
      }
      const key = this.name().value
      this.skip()
      entries.set(key, this.source.startsWith('>>', this.position) ? null : this.parse())
    }
  }

  private skipStrayWord(): void {
    const start = this.position
    const word = this.word()
    if (word === '' || OBJECT_KEYWORDS.has(word)) throw new PdfSyntaxError('Malformed PDF dictionary', start)
  }

  private array(): PdfValue[] {
    this.position++
    const values: PdfValue[] = []
    while (true) {
      this.skip()
      this.assertNotAtEnd()
      if (this.source[this.position] === ']') {
        this.position++
        return values
      }
      values.push(this.parse())
    }
  }

  private word(): string {
    const start = this.position
    while (isRegularCode(this.source.charCodeAt(this.position))) this.position++
    return this.source.slice(start, this.position)
  }

  private name(): PdfName {
    this.position++
    const text = this.word()
    return {
      kind: 'name',
      value: text.includes('#')
        ? text.replace(/#([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))
        : text,
    }
  }

  private literalString(): string {
    const start = this.position++
    let depth = 1
    let result = ''
    let run = this.position
    while (this.position < this.source.length) {
      const char = this.source[this.position++]!
      if (char === '(') depth++
      else if (char === ')') {
        if (--depth === 0) return result + this.source.slice(run, this.position - 1)
      } else if (char === '\\') {
        result += this.source.slice(run, this.position - 1) + this.escape()
        run = this.position
      }
    }
    throw new PdfSyntaxError('Unterminated PDF string', start)
  }

  private escape(): string {
    const escaped = this.source[this.position++] ?? ''
    if (escaped === '\n') return ''
    if (escaped === '\r') {
      if (this.source[this.position] === '\n') this.position++
      return ''
    }
    if (escaped < '0' || escaped > '7') return ESCAPES[escaped] ?? escaped
    let octal = escaped
    while (octal.length < 3 && /[0-7]/.test(this.source[this.position] ?? '')) octal += this.source[this.position++]
    return String.fromCharCode(Number.parseInt(octal, 8) & 0xff)
  }

  private hexString(): string {
    const start = this.position++
    const end = this.source.indexOf('>', start)
    if (end === -1) {
      this.position = this.source.length
      throw new PdfSyntaxError('Unterminated PDF hex string', start)
    }
    this.position = end + 1
    let hex = this.source.slice(start + 1, end).replace(/[^0-9a-f]/gi, '')
    if (hex.length % 2 === 1) hex += '0'
    const bytes = new Uint8Array(hex.length / 2)
    for (let index = 0; index < bytes.length; index++)
      bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16)
    return byteString(bytes)
  }

  private numberOrRef(): number | PdfRef {
    const first = this.number()
    if (!Number.isInteger(first) || first < 0) return first
    const saved = this.position
    this.skip()
    if (isNumericCode(this.source.charCodeAt(this.position))) {
      const second = this.number()
      this.skip()
      if (this.source[this.position] === 'R' && Number.isInteger(second) && !this.regularAt(this.position + 1)) {
        this.position++
        return { kind: 'ref', object: first, generation: second }
      }
    }
    this.position = saved
    return first
  }

  private regularAt(position: number): boolean {
    return isRegularCode(this.source.charCodeAt(position))
  }

  private number(): number {
    const start = this.position
    while (isNumericCode(this.source.charCodeAt(this.position))) this.position++
    const value = Number(this.source.slice(start, this.position))
    if (!Number.isFinite(value)) throw new PdfSyntaxError('Invalid PDF number', start)
    return value
  }

  private assertNotAtEnd(): void {
    if (this.position >= this.source.length) throw new PdfSyntaxError('Unexpected end of PDF data', this.position)
  }

  private skip(): void {
    while (this.position < this.source.length) {
      const code = this.source.charCodeAt(this.position)
      if (isWhitespaceCode(code)) this.position++
      else if (code === 0x25) {
        while (this.position < this.source.length && !/[\r\n]/.test(this.source[this.position]!)) this.position++
      } else break
    }
  }
}
