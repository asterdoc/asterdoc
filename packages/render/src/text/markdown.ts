import { LINE_BREAK } from '../template/lines'
import { escapeHtml, type OutputPiece } from './template'

interface Place {
  kind: 'text' | 'html' | 'destination' | 'autolink' | 'angle' | 'code'
  containers: string
  before: string
  after: string
  isTableRow: boolean
}

interface Mark {
  at: number
  value: string
  place?: Place
}

interface CodeRegion {
  kind: 'fence' | 'span'
  open: readonly [start: number, end: number]
  close: readonly [start: number, end: number]
}

const VALUE = '\uFFFC'
const LOOKAROUND = 1000

const WORD_BEFORE = /[\p{L}\p{N}]$/u
const WORD_AFTER = /^[\p{L}\p{N}]/u
const BLOCK_START = /^(?:[ \t]*(?:>|[-*+]|\d{1,9}[.)]))*[ \t]*$/
const CONTAINERS = /^(?:[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t])))*[ \t]*/
const BLOCK_MARKER = /^\s*(?:#{1,6}(?:\s|$)|[-+*](?:\s|$)|[-=][-=\s]*$|:?-+:?\s*$|\d{1,9}[.)](?:\s|$))/
const LONE_LINE = /\||^(?:[ \t]*(?:>|[-*+]|\d{1,9}[.)]))*[ \t]*#/
const DELIMITER_ROW = /^[\s>]*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/

const BLOCK_TAG =
  /^<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|meta|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:\s|\/?>|$)/i
const LONE_TAG = /^<\/?[a-z][a-z\d-]*(?:\s[^<>]*)?\/?>\s*$/i
const HTML_BLOCKS: ReadonlyArray<readonly [start: RegExp, end: RegExp]> = [
  [/^<(?:script|pre|style|textarea)(?:\s|>|$)/i, /<\/(?:script|pre|style|textarea)>/i],
  [/^<!--/, /-->/],
  [/^<\?/, /\?>/],
  [/^<!\[CDATA\[/, /\]\]>/],
  [/^<![a-z]/i, />/],
]

const MARKUP = /<!--|-->|<[a-z][a-z\d+.-]{1,31}:[^\s<>]*|<(?=\/?[a-z])|[>"']/gi
const AUTOLINK_BEFORE = /<[a-z][a-z\d+.-]{1,31}:[^\s<>]*$/i
const DESTINATION_BEFORE = /(?<!\\)\]\(\s*(?:<[^<>]*|[^()\s<>]*)$|^[\s>]*\[[^\]]+\]:\s*\S*$/
const TITLE_BEFORE = /(?<!\\)\]\([^()]*\s["'(]?[^"'()]*$|^[\s>]*\[[^\]]+\]:\s*\S+\s.*$/
const LINK_TEXT_BEFORE = /(?<!\\)\[[^[\]]*$/
const LINK_TEXT_AFTER = /^[^[\]]*\][([]/
const BARE_URL_BEFORE = /(?:(?:https?|ftp):\/\/|www\.)[^\s<>]*$/i
const ADDRESS =
  /(?:(?:https?|ftp):\/\/|(?<![\p{L}\p{N}])www\.)[^\s<>"\\`|]+|(?<![\w.+-])[\w.+-]+@(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z\d](?:[a-z\d-]*[a-z\d])?/giu
const WHOLE_AUTOLINK =
  /^(?:[a-z][a-z\d+.-]{1,31}:[^\s<>]*|[\w.+-]+@(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z\d](?:[a-z\d-]*[a-z\d])?)$/i

type Markup = 'tag' | '"' | "'" | 'comment' | undefined

function markupAfter(text: string, state: Markup): Markup {
  for (const [token] of text.matchAll(MARKUP)) {
    if (state === 'comment') state = token === '-->' ? undefined : state
    else if (state === '"' || state === "'") state = token === state ? 'tag' : state
    else if (token === '<!--') state = 'comment'
    else if (token === '<') state = 'tag'
    else if (state === 'tag') state = token === '"' || token === "'" ? token : token.endsWith('>') ? undefined : state
  }
  return state
}

class TemplateReader {
  readonly regions: CodeRegion[] = []
  private readonly lines: string[]
  private next = 0
  private at = 0
  private htmlEnd: RegExp | undefined
  private markup: Markup
  private isParagraph = false
  private hasLooseBacktick = false
  private listColumn = 0
  private tableEnds = 0
  private canOpenFence = true

  constructor(
    source: string,
    private readonly marks: readonly Mark[],
  ) {
    this.lines = source.split('\n')
  }

  read(): readonly CodeRegion[] {
    for (let index = 0; index < this.lines.length; index++) {
      const last = this.fenceEnd(index)
      if (last !== undefined) {
        this.fence(index, last)
        index = last
      } else {
        this.line(index)
        this.at += this.lines[index]!.length + 1
      }
    }
    return this.regions
  }

  private marksUntil(end: number): Mark[] {
    const first = this.next
    while (this.next < this.marks.length && this.marks[this.next]!.at < end) this.next++
    return this.marks.slice(first, this.next)
  }

  private place(mark: Mark, line: string, kind: Place['kind'], isTableRow = false): Place {
    const column = mark.at - this.at
    return {
      kind,
      containers: line
        .slice(0, column)
        .match(CONTAINERS)![0]
        .replace(/[^>\s]/g, ' '),
      before: line.slice(Math.max(0, column - LOOKAROUND), column),
      after: line.slice(column + 1, column + 1 + LOOKAROUND),
      isTableRow,
    }
  }

  private fenceEnd(index: number): number | undefined {
    if (this.htmlEnd || !this.canOpenFence) return undefined
    const line = this.lines[index]!
    const [prefix] = line.match(CONTAINERS)!
    const fence = line.slice(prefix.length).match(/^(?:`{3,}(?=[^`]*$)|~{3,})/)?.[0]
    if (!fence || !this.isFenceColumn(prefix)) return undefined
    const quotes = new RegExp(`^(?:[ \\t]*>){${prefix.split('>').length - 1}}[ \\t]*`)
    const closing = new RegExp(`^${fence[0]}{${fence.length},}\\s*$`)
    for (let last = index + 1; last < this.lines.length; last++) {
      const content = this.lines[last]!
      const column = content.match(quotes)?.[0].length
      if (column === undefined) return undefined
      const text = content.slice(column)
      if (text.trim() === '') continue
      if (column < prefix.length) return undefined
      if (column <= prefix.length + 3 && closing.test(text)) return last
    }
    this.canOpenFence = false
    return undefined
  }

  private isFenceColumn(prefix: string): boolean {
    const indent = prefix.match(/[ \t]*$/)![0]
    if (indent.includes('\t')) return false
    if (/[-*+.)][ \t]*$/.test(prefix)) return indent.length <= 4
    return indent.length <= 3 || (this.listColumn <= prefix.length && prefix.length <= this.listColumn + 3)
  }

  private fence(first: number, last: number): void {
    const line = this.lines[first]!
    const start = this.at + line.match(CONTAINERS)![0].length
    const length = line.slice(start - this.at).match(/^(?:`+|~+)/)![0].length
    for (const mark of this.marksUntil(this.at + line.length)) mark.place = this.place(mark, line, 'html')
    this.at += line.length + 1
    for (let index = first + 1; index < last; index++) {
      const content = this.lines[index]!
      for (const mark of this.marksUntil(this.at + content.length)) mark.place = this.place(mark, content, 'code')
      this.at += content.length + 1
    }
    const closing = this.lines[last]!
    const end = this.at + closing.trimEnd().length
    this.regions.push({
      kind: 'fence',
      open: [start, start + length],
      close: [this.at + closing.search(/[`~]/), end],
    })
    this.at += closing.length + 1
    this.endBlock()
  }

  private endBlock(): void {
    this.isParagraph = false
    this.hasLooseBacktick = false
    this.markup = undefined
  }

  private startsHtml(text: string): void {
    const [, end] = HTML_BLOCKS.find(([start]) => start.test(text)) ?? []
    if (end) this.htmlEnd = end
    else if (BLOCK_TAG.test(text) || (!this.isParagraph && LONE_TAG.test(text))) this.htmlEnd = /^[\s>]*$/
  }

  private line(index: number): void {
    const line = this.lines[index]!
    const end = this.at + line.length
    const [prefix] = line.match(CONTAINERS)!
    const text = line.slice(prefix.length)
    if (/[-*+.)][ \t]*$/.test(prefix)) this.listColumn = prefix.length
    if (!this.htmlEnd) this.startsHtml(text)
    if (this.htmlEnd) {
      for (const mark of this.marksUntil(end)) mark.place = this.place(mark, line, 'html')
      if (this.htmlEnd.test(line)) {
        this.htmlEnd = undefined
        this.endBlock()
      }
      return
    }
    if (text.trim() === '') return this.endBlock()
    if (/^#{1,6}\s/.test(text)) this.endBlock()
    if (this.startsTable(index)) this.tableEnds = this.tableEnd(index)
    this.inline(line, index < this.tableEnds)
    this.isParagraph = !/^#{1,6}\s/.test(text)
    if (!this.isParagraph) this.endBlock()
  }

  private startsTable(index: number): boolean {
    const below = this.lines[index + 1]
    return (
      index >= this.tableEnds &&
      below !== undefined &&
      DELIMITER_ROW.test(below) &&
      (below.includes('|') || this.lines[index]!.includes('|'))
    )
  }

  private tableEnd(index: number): number {
    let end = index
    while (end < this.lines.length && !/^[\s>]*$/.test(this.lines[end]!)) end++
    return end
  }

  private inline(line: string, isTableRow: boolean): void {
    const spans = this.codeSpans(line, isTableRow)
    let cursor = 0
    const advance = (column: number) => {
      this.markup = markupAfter(line.slice(cursor, column), this.markup)
      cursor = column
    }
    let span = spans.shift()
    for (const mark of this.marksUntil(this.at + line.length)) {
      const column = mark.at - this.at
      while (span && span.close[1] <= column) {
        advance(span.open[0])
        cursor = span.close[1]
        span = spans.shift()
      }
      if (span && span.open[0] < column) {
        advance(span.open[0])
        if (this.markup === undefined) {
          cursor = span.open[0]
          mark.place = this.place(mark, line, 'code', isTableRow)
          const region: CodeRegion = {
            kind: 'span',
            open: [this.at + span.open[0], this.at + span.open[1]],
            close: [this.at + span.close[0], this.at + span.close[1]],
          }
          if (this.regions.at(-1)?.open[0] !== region.open[0]) this.regions.push(region)
          continue
        }
        span = undefined
        spans.length = 0
      }
      advance(column)
      mark.place = this.place(mark, line, 'text', isTableRow)
      mark.place.kind = this.kindOf(mark.place)
      cursor = column + 1
    }
    for (; span; span = spans.shift()) {
      if (span.open[0] < cursor) continue
      advance(span.open[0])
      cursor = span.close[1]
    }
    advance(line.length)
  }

  private kindOf({ before }: Place): Place['kind'] {
    if (AUTOLINK_BEFORE.test(before)) return 'autolink'
    if (before.endsWith('<')) return 'angle'
    if (this.markup !== undefined || TITLE_BEFORE.test(before)) return 'html'
    return DESTINATION_BEFORE.test(before) ? 'destination' : 'text'
  }

  private codeSpans(line: string, isTableRow: boolean): CodeRegion[] {
    if (this.hasLooseBacktick || !line.includes('`')) return []
    const runs = [...line.matchAll(/\\[^\n]|`+/g)]
    const spans: CodeRegion[] = []
    for (let first = 0; first < runs.length; first++) {
      const { 0: run, index: start } = runs[first]!
      if (!run.startsWith('`')) continue
      const end = start + run.length
      const closing = new RegExp(`(?<!\`)${run}(?!\`)`, 'g')
      closing.lastIndex = end
      const close = closing.exec(line)?.index
      const crossesCells = isTableRow && close !== undefined && /(?<!\\)\|/.test(line.slice(end, close))
      if (close === undefined || crossesCells) {
        this.hasLooseBacktick = true
        return crossesCells ? [] : spans
      }
      spans.push({ kind: 'span', open: [start, end], close: [close, close + run.length] })
      while (first + 1 < runs.length && runs[first + 1]!.index < close + run.length) first++
    }
    return spans
  }
}

function entity(character: string): string {
  return `&#${character.codePointAt(0)};`
}

function percent(character: string): string {
  const code = character.charCodeAt(0)
  return code < 128 ? `%${code.toString(16).toUpperCase().padStart(2, '0')}` : encodeURIComponent(character)
}

function escapeEntities(text: string): string {
  return text.replace(/&(?=#\d+;|#x[\da-f]+;|[a-z][a-z\d]*;)/gi, '&amp;')
}

function printedLines(value: string): [string, ...string[]] {
  const lines = value.split(LINE_BREAK)
  if (lines.length === 1) return [value]
  while (lines.length > 1 && lines[0]!.trim() === '') lines.shift()
  while (lines.length > 1 && lines.at(-1)!.trim() === '') lines.pop()
  return lines as [string, ...string[]]
}

function writeHtml(value: string): string {
  const [first, ...rest] = printedLines(value)
  const written = (line: string) => escapeHtml(line).replace(/[*_[\]~\\|]/g, entity)
  const opened = BLOCK_MARKER.test(first)
    ? first.replace(
        /^(\s*)(\S)(.*)$/s,
        (_line, space: string, marker: string, more: string) => `${space}${entity(marker)}${written(more)}`,
      )
    : written(first)
  return [opened, ...rest.map(written)].join('&#10;')
}

function writeDestination(value: string): string {
  return escapeEntities(value.trim().replace(/[\s<>"'()[\]\\`|]/g, percent))
}

function writeAfterAngle(value: string): string {
  if (WHOLE_AUTOLINK.test(value)) return value.replace(/[\\`|]/g, percent)
  const [first = '', ...rest] = value
  return `${entity(first)}${writeHtml(rest.join(''))}`
}

function escapeBlockStart(line: string): string {
  const text = line.trimStart()
  if (text.startsWith('>')) return `&gt;${text.slice(1)}`
  if (!BLOCK_MARKER.test(text)) return text
  return /^\d/.test(text) ? text.replace(/[.)]/, '\\$&') : `\\${text}`
}

function addressEnd(address: string): number {
  const open = { ')': address.split('(').length, ']': address.split('[').length }
  const closed = { ')': address.split(')').length, ']': address.split(']').length }
  let end = address.length
  for (; end > 0; end--) {
    const last = address[end - 1]!
    if (last === ')' || last === ']') {
      if (closed[last] <= open[last]) break
      closed[last]--
    } else if (!/[?!.,:;*~'"]/.test(last)) break
  }
  return end
}

class MarkdownWriter {
  private readonly output: string[] = []
  private line = ''
  private next = 0

  constructor(
    private readonly source: string,
    private readonly marks: readonly Mark[],
    private readonly templateHasTilde: boolean,
  ) {}

  write(regions: readonly CodeRegion[]): string {
    let cursor = 0
    for (const { kind, open, close } of regions) {
      this.print(cursor, open[0])
      const delimiter = this.source.slice(...open)
      if (kind === 'fence') this.fence(delimiter, open[1], close[0])
      else this.span(delimiter, this.code(open[1], close[0], ' '))
      cursor = close[1]
    }
    this.print(cursor, this.source.length)
    return this.output.join('')
  }

  private emit(text: string): void {
    this.output.push(text)
    const lineBreak = text.lastIndexOf('\n')
    this.line = (lineBreak === -1 ? this.line + text : text.slice(lineBreak + 1)).slice(-LOOKAROUND)
  }

  private print(from: number, to: number): void {
    let cursor = from
    for (let mark = this.marks[this.next]; mark && mark.at < to; mark = this.marks[++this.next]) {
      this.emit(this.source.slice(cursor, mark.at))
      this.emit(this.valueAt(mark.value, mark.place!))
      cursor = mark.at + 1
    }
    this.emit(this.source.slice(cursor, to))
  }

  private code(from: number, to: number, lineBreak?: string): string {
    let content = ''
    let cursor = from
    for (let mark = this.marks[this.next]; mark && mark.at < to; mark = this.marks[++this.next]) {
      const { containers, isTableRow } = mark.place!
      const value = mark.value.split(LINE_BREAK).join(lineBreak ?? `\n${containers}`)
      content += this.source.slice(cursor, mark.at) + (isTableRow ? value.replaceAll('|', '\\|') : value)
      cursor = mark.at + 1
    }
    return content + this.source.slice(cursor, to)
  }

  private fence(delimiter: string, from: number, to: number): void {
    const info = this.source.indexOf('\n', from)
    const character = delimiter[0]!
    const start = this.output.length
    this.print(from, info)
    const content = this.code(info, to)
    const runs = content.match(new RegExp(`^[ \\t>]*${character}{${delimiter.length},}\\s*$`, 'gm')) ?? []
    const longest = runs.reduce((most, run) => Math.max(most, run.trim().length), delimiter.length - 1)
    const fence = character.repeat(longest + 1)
    this.output.splice(start, 0, fence)
    this.emit(content + fence)
  }

  private span(delimiter: string, content: string): void {
    if (content === '') return
    const lengths = new Set((content.match(/`+/g) ?? []).map((run) => run.length))
    let { length } = delimiter
    while (lengths.has(length)) length++
    const pad = /^`|`$/.test(content) ? ' ' : ''
    const marker = '`'.repeat(length)
    this.emit(`${marker}${pad}${content}${pad}${marker}`)
  }

  private valueAt(value: string, place: Place): string {
    switch (place.kind) {
      case 'html':
        return writeHtml(value)
      case 'destination':
        return writeDestination(value)
      case 'autolink':
        return value.trim().replace(/[\s<>\\`|]/g, percent)
      case 'angle':
        return writeAfterAngle(value)
      default:
        return this.beside(this.text(value, place), place)
    }
  }

  private beside(text: string, { after }: Place): string {
    const [slashes] = this.line.match(/\\*$/)!
    const isEscaped = slashes.length % 2 === 1 && /^[!-/:-@[-`{-~]/.test(text)
    const makesLink = this.line.endsWith(']') && /^[(:]/.test(text)
    const makesImage = text.endsWith('!') && after.startsWith('[')
    return `${isEscaped || makesLink ? '\\' : ''}${makesImage ? `${text.slice(0, -1)}\\!` : text}`
  }

  private text(value: string, place: Place): string {
    const opensBlock = BLOCK_START.test(this.line)
    const [first, ...rest] = printedLines(value)
    const isLone = LONE_LINE.test(`${place.before}${place.after}`)
    const lines = [first, ...rest].map((line, index) => {
      const written = this.inline(line, place, index === 0, index === rest.length)
      return index === 0
        ? opensBlock
          ? escapeBlockStart(written)
          : written
        : isLone
          ? written
          : escapeBlockStart(written)
    })
    return lines.join(isLone ? ' ' : `\\\n${place.containers}`)
  }

  private inline(text: string, { before, after }: Place, isFirst: boolean, isLast: boolean): string {
    const isLinkText = LINK_TEXT_BEFORE.test(before) && LINK_TEXT_AFTER.test(after)
    const isJoined = isLast && /^[\w/?#&=%@+-]/.test(after)
    let written = ''
    let cursor = 0
    const add = (part: string) => {
      written += this.escape(part, written === '' && isFirst ? this.line : written)
    }
    const begun = isFirst && !isLinkText && BARE_URL_BEFORE.test(this.line) ? text.match(/^\S*/)![0] : ''
    if (begun !== '') {
      const isPlain = this.escape(begun, this.line) === begun
      written = isPlain ? begun : begun.replace(/[<>"'()[\]\\`|*_~]/g, percent)
      cursor = begun.length
    }
    for (const match of text.matchAll(ADDRESS)) {
      if (match.index < cursor || isLinkText) continue
      const address = match[0].slice(0, addressEnd(match[0]))
      const end = match.index + address.length
      const word = address + text.slice(end).match(/^\S*/)![0]
      if (this.escape(word, '') === word) continue
      add(text.slice(cursor, match.index))
      written += this.address(address, isJoined && end === text.length)
      cursor = end
    }
    add(text.slice(cursor))
    if (isLinkText) return written.replace(/\\([[\]])/g, (_escape, bracket: string) => entity(bracket))
    if (isLast && written.endsWith('&') && /^#?\w+;/.test(after)) return `${written}amp;`
    return written
  }

  private address(address: string, isJoined: boolean): string {
    if (isJoined) return address.replace(/['()[\]*_~]/g, percent)
    return /^www\./i.test(address) ? `[${this.escape(address, '')}](<http://${address}>)` : `<${address}>`
  }

  private escape(text: string, before: string): string {
    const escaped = escapeEntities(text.replace(/\\(?=[!-/:-@[-`{-~]|$)/g, '\\\\'))
      .replace(/<(?=\S|$)/g, '&lt;')
      .replace(/`/g, '&#96;')
      .replace(/[[\]|]|(?<!\s)\*|\*(?!\s)/g, '\\$&')
      .replace(/~/g, (tilde, offset: number, whole: string) => {
        const previous = offset === 0 ? before.slice(-1) : whole[offset - 1]!
        return this.templateHasTilde || /\S/.test(previous) || whole[offset + 1] === '~' ? '\\~' : tilde
      })
      .replace(/(?<=^|\s)#+\s*$/, '\\$&')
    return escaped.replace(/_+/g, (run, offset: number, whole: string) =>
      WORD_BEFORE.test(whole.slice(Math.max(0, offset - 2), offset)) &&
      WORD_AFTER.test(whole.slice(offset + run.length, offset + run.length + 2))
        ? run
        : run.replaceAll('_', '\\_'),
    )
  }
}

export function assembleMarkdown(pieces: readonly OutputPiece[]): string {
  const marks: Mark[] = []
  const source: string[] = []
  let length = 0
  let templateHasTilde = false
  let previous = ''
  for (const piece of pieces) {
    let text = piece
    if (typeof text !== 'string') {
      const { value } = text
      if (value.trim() === '') text = value === '' || /(?:^|\s)$/.test(previous) ? '' : ' '
      else {
        marks.push({ at: length, value })
        text = VALUE
      }
    } else templateHasTilde ||= text.includes('~')
    source.push(text)
    length += text.length
    if (text !== '') previous = text
  }
  const template = source.join('')
  if (marks.length === 0) return template
  const regions = new TemplateReader(template, marks).read()
  return new MarkdownWriter(template, marks, templateHasTilde).write(regions)
}
