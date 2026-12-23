import { TemplateError, type TemplateDiagnostic } from '../template/errors'
import {
  closingProblem,
  docxCommand,
  elseProblem,
  parseTemplate,
  unclosedCommand,
  type BlockNode,
  type DocxCommand,
  type OpenCommand,
  type TemplateNode,
  type TextNode,
  type ValueNode,
} from '../template/markers'
import { decodeXml, isWord, parseXml, XmlError, type XmlElement, type XmlNode } from './xml'

export interface DocxSource {
  type: 'source'
  element?: XmlElement
  start: number
  end: number
}

export interface DocxElement {
  type: 'element'
  element: XmlElement
  children: DocxNode[]
}

export interface DocxParagraph {
  type: 'paragraph'
  element: XmlElement
  location: string
  content: ParagraphContent
  nodes: TemplateNode[]
}

export interface DocxBlock {
  type: 'block'
  location: string
  block: Pick<BlockNode, 'type' | 'slot' | 'name'> & { children: DocxNode[]; inverse: DocxNode[] }
}

export type DocxNode = DocxSource | DocxElement | DocxParagraph | DocxBlock

export interface TextPiece {
  type: 'text'
  element: XmlElement
  path: readonly XmlElement[]
  value: string
  offset: number
}

export interface FixedPiece {
  type: 'fixed'
  path: readonly XmlElement[]
  node: DocxNode
}

const CONTAINERS = new Set([
  'p',
  'r',
  'tbl',
  'tr',
  'tc',
  'sdt',
  'sdtContent',
  'customXml',
  'smartTag',
  'hyperlink',
  'ins',
  'moveTo',
  'dir',
  'bdo',
])

const INVISIBLE = new Set([
  't',
  'cr',
  'instrText',
  'softHyphen',
  'lastRenderedPageBreak',
  'proofErr',
  'tblGrid',
  'annotationRef',
  'commentReference',
  'bookmarkStart',
  'bookmarkEnd',
  'permStart',
  'permEnd',
  'del',
  'delText',
  'delInstrText',
  'moveFrom',
])

const PAGE_BREAK = /:type\s*=\s*["'](?:page|column)["']/
const DRAWN_TAB: Readonly<Record<string, RegExp>> = {
  p: /:leader\s*=\s*["'](?!none)/,
  r: /<(?:[^\s<>:]+:)?u\s[^<>]*:val\s*=\s*["'](?!none)/,
}

export function drawsTabs(element: XmlElement, source: string): boolean {
  const drawn = element.word ? DRAWN_TAB[element.name] : undefined
  return drawn?.test(source.slice(element.contentStart, elementHead(element).end)) ?? false
}

export function endsSection(paragraph: XmlElement): boolean {
  const properties = paragraph.children.find((child) => isWord(child, 'pPr')) as XmlElement | undefined
  return properties?.children.some((child) => isWord(child, 'sectPr')) ?? false
}

export function holdsVisible(element: XmlElement, source: string, inDrawnTabs = false): boolean {
  const { name, word } = element
  if (!word) return true
  if (INVISIBLE.has(name) || /(?:Pr|Range(?:Start|End))$/.test(name)) return false
  if (name === 'br') return PAGE_BREAK.test(source.slice(element.start, element.contentStart))
  if (name === 'tab' || name === 'ptab') return inDrawnTabs
  if (!CONTAINERS.has(name)) return true
  if (name === 'p' && endsSection(element)) return true
  const drawnTabs = inDrawnTabs || drawsTabs(element, source)
  return element.children.some((child) => child.type === 'element' && holdsVisible(child, source, drawnTabs))
}

function textOf(element: XmlElement): string {
  return element.children.map((child) => (child.type === 'text' ? child.value : '')).join('')
}

export function elementHead(element: XmlElement): { end: number; rest: XmlNode[] } {
  let end = element.contentStart
  let count = 0
  for (const [index, child] of element.children.entries()) {
    if (child.type === 'text') continue
    if (!child.word || !child.name.endsWith('Pr')) break
    end = child.end
    count = index + 1
  }
  return { end, rest: element.children.slice(count) }
}

export class ParagraphContent {
  readonly pieces: Array<TextPiece | FixedPiece> = []
  readonly text: string
  private readonly texts: number[] = []

  constructor(
    private readonly paragraph: XmlElement,
    fixed: (node: XmlNode) => DocxNode,
  ) {
    let text = ''
    const collect = (element: XmlElement, path: readonly XmlElement[]): void => {
      for (const child of elementHead(element).rest) {
        const value = isWord(child, 't') ? textOf(child) : ''
        if (value !== '') {
          this.texts.push(this.pieces.length)
          this.pieces.push({ type: 'text', element: child as XmlElement, path, value, offset: text.length })
          text += value
        } else if (child.type === 'element' && child.holdsText && !isWord(child, 'p')) {
          collect(child, [...path, child])
        } else {
          this.pieces.push({ type: 'fixed', path, node: fixed(child) })
        }
      }
    }
    collect(paragraph, [])
    this.text = text
  }

  private indexAt(offset: number): number {
    let low = 0
    let high = this.texts.length - 1
    while (low < high) {
      const middle = (low + high + 1) >> 1
      if ((this.pieces[this.texts[middle]!] as TextPiece).offset <= offset) low = middle
      else high = middle - 1
    }
    return this.texts[low]!
  }

  pieceOf(node: ValueNode): TextPiece {
    return this.pieces[this.indexAt(node.span![0])] as TextPiece
  }

  *covered(node: TextNode): Generator<FixedPiece | { type: 'part'; piece: TextPiece; from: number; to: number }> {
    const [start, end] = node.span!
    const first = node.marker === 0 && start === 0 ? 0 : this.indexAt(node.marker!)
    const last = end === this.text.length ? this.pieces.length - 1 : this.indexAt(end)
    for (let index = first; index <= last; index++) {
      const piece = this.pieces[index]!
      if (piece.type === 'fixed') {
        yield piece
        continue
      }
      const from = Math.max(start - piece.offset, 0)
      const to = Math.min(end - piece.offset, piece.value.length)
      if (from < to) yield { type: 'part', piece, from, to }
    }
  }

  isBlank(node: TextNode, source: string): boolean {
    if (node.value.trim() !== '') return false
    for (const piece of this.covered(node)) {
      if (piece.type !== 'fixed') continue
      const { path, node: fixed } = piece
      if (fixed.type !== 'source') return false
      const drawnTabs = [this.paragraph, ...path].some((element) => drawsTabs(element, source))
      if (fixed.element && holdsVisible(fixed.element, source, drawnTabs)) return false
    }
    return true
  }
}

export interface DocxPart {
  source: string
  root: XmlElement
  content: DocxNode
  problems: TemplateDiagnostic[]
  brokenRows: ReadonlySet<string>
}

interface FilledElement {
  command: DocxCommand
  paragraph: XmlElement
}

interface OpenBlock {
  command: OpenCommand
  block: DocxBlock['block']
  hasElse: boolean
  paragraph: XmlElement
  place: XmlElement
  output: DocxNode[]
}

const PLACES: Readonly<Record<string, string>> = {
  tbl: 'a table row of its own',
  tc: 'a table cell',
  txbxContent: 'a text box',
  sdtContent: 'a content control',
  footnote: 'a footnote',
  endnote: 'an endnote',
}

function acrossPlaces(open: string, from: XmlElement, close: string, to: XmlElement): string {
  const [opened, closed] = [from, to].map(({ name }) => PLACES[name] ?? 'the main text') as [string, string]
  const rows = [from, to].some(({ name }) => name === 'tc' || name === 'tbl')
    ? ' To repeat or hide table rows, put each command alone in a row of its own.'
    : ''
  return `${open} is in ${opened} and ${close} is in ${opened === closed ? 'another' : closed}; a block opens and closes in the same place.${rows}`
}

const COMMAND = /^\{\{(?!\{)((?:(?!\{\{|\}\})[\s\S])*)\}\}$/

function paragraphTexts(element: XmlElement): Array<{ paragraph: XmlElement; text: string }> {
  const found: Array<{ paragraph: XmlElement; text: string }> = []
  const visit = (current: XmlElement, inside: { text: string } | undefined): void => {
    for (const child of current.children) {
      if (child.type === 'text') continue
      if (isWord(child, 't')) {
        if (inside) inside.text += textOf(child)
      } else visitElement(child, inside)
    }
  }
  const visitElement = (current: XmlElement, inside: { text: string } | undefined): void => {
    if (!isWord(current, 'p')) return visit(current, inside)
    const own = { paragraph: current, text: '' }
    found.push(own)
    visit(current, own)
  }
  visitElement(element, undefined)
  return found
}

function fieldCodes(paragraph: XmlElement, source: string): string[] {
  const codes: string[] = []
  let code = ''
  const visit = (element: XmlElement): void => {
    for (const child of element.children) {
      if (child.type === 'text' || isWord(child, 'p')) continue
      if (isWord(child, 'fldChar')) {
        codes.push(code)
        code = ''
      } else if (isWord(child, 'instrText')) code += textOf(child)
      else {
        if (isWord(child, 'fldSimple')) codes.push(simpleFieldCode(source.slice(child.start, child.contentStart)))
        visit(child)
      }
    }
  }
  visit(paragraph)
  return [...codes, code]
}

function simpleFieldCode(tag: string): string {
  const [, double, single] = tag.match(/:instr\s*=\s*(?:"([^"]*)"|'([^']*)')/) ?? []
  return decodeXml(double ?? single ?? '')
}

class PartReader {
  readonly brokenRows = new Set<string>()
  private readonly found: Array<{ diagnostic: TemplateDiagnostic; paragraph: number }> = []
  private readonly open: OpenBlock[] = []

  constructor(
    private readonly source: string,
    private readonly part: string,
  ) {}

  read(root: XmlElement): Pick<DocxPart, 'content' | 'problems' | 'brokenRows'> {
    const content = this.node(root)
    for (const { command, paragraph } of this.open) {
      this.report(unclosedCommand(command.text), paragraph)
      this.breakRow(command)
    }
    const problems = this.found.sort((a, b) => a.paragraph - b.paragraph).map(({ diagnostic }) => diagnostic)
    return { content, problems, brokenRows: this.brokenRows }
  }

  private report(problem: string | TemplateDiagnostic, paragraph: XmlElement): void {
    const diagnostic = typeof problem === 'string' ? { code: 'markers', message: problem } : problem
    this.found.push({
      diagnostic: { ...diagnostic, location: this.locationOf(paragraph) },
      paragraph: paragraph.paragraph!,
    })
  }

  private breakRow({ name }: { name?: string }): void {
    if (name !== undefined) this.brokenRows.add(name)
  }

  private locationOf(paragraph: XmlElement): string {
    return `${this.part} paragraph ${paragraph.paragraph}`
  }

  private node(node: XmlNode): DocxNode {
    const { start, end } = node
    if (node.type === 'text') return { type: 'source', start, end }
    if (isWord(node, 'p')) return this.paragraph(node)
    const children = this.children(node)
    return children.every((child) => child.type === 'source')
      ? { type: 'source', element: node, start, end }
      : { type: 'element', element: node, children }
  }

  private paragraph(element: XmlElement): DocxNode {
    const content = this.contentOf(element)
    const { text } = content
    let nodes: TemplateNode[] = [{ type: 'text', value: text, span: [0, text.length], marker: 0 }]
    if (/\{\{|\}\}/.test(text)) {
      try {
        nodes = parseTemplate(text, { paragraph: true })
      } catch (error) {
        if (!(error instanceof TemplateError)) throw error
        this.report(error.diagnostic, element)
        for (const [, name] of text.matchAll(/\{\{\s*(?:FOR|END-FOR)\s+([^\s}]+)/g)) this.brokenRows.add(name!)
      }
    } else if (content.pieces.every((piece) => piece.type === 'text' || piece.node.type === 'source')) {
      return { type: 'source', element, start: element.start, end: element.end }
    }
    return { type: 'paragraph', element, location: this.locationOf(element), content, nodes }
  }

  private commandIn(node: XmlNode): FilledElement | undefined {
    if (!['p', 'tr', 'sdt', 'customXml'].some((name) => isWord(node, name))) return undefined
    const element = node as XmlElement
    const texts = isWord(element, 'p') ? paragraphTexts(element).slice(0, 1) : paragraphTexts(element)
    const written = texts.filter(({ text }) => text.trim() !== '')
    const [only] = written
    if (!only || written.length > 1) return undefined
    const inner = only.text.trim().match(COMMAND)?.[1]
    const command = inner === undefined ? undefined : docxCommand(inner, { line: 1, column: 1 })
    if (!command || (!isWord(element, 'p') && holdsVisible(element, this.source))) return undefined
    return { command, paragraph: only.paragraph }
  }

  private contentOf(paragraph: XmlElement): ParagraphContent {
    const code = fieldCodes(paragraph, this.source).find((each) => each.includes('{{'))
    if (code !== undefined)
      this.report(
        `The Word field ${code.trim()} holds a placeholder, and a field code cannot take one; write the placeholder in the text of the paragraph.`,
        paragraph,
      )
    return new ParagraphContent(paragraph, (node) => this.node(node))
  }

  private beside(paragraph: XmlElement, command: DocxCommand): { before: DocxNode[]; after: DocxNode[] } {
    if (!holdsVisible(paragraph, this.source)) return { before: [], after: [] }
    const content = this.contentOf(paragraph)
    const { length } = content.text
    const start: TextNode = { type: 'text', value: '', span: [0, 0], marker: 0 }
    const end: TextNode = { type: 'text', value: '', span: [length, length], marker: 0 }
    const kept = (...nodes: TextNode[]): DocxNode[] => [
      { type: 'paragraph', element: paragraph, location: this.locationOf(paragraph), content, nodes },
    ]
    if (endsSection(paragraph)) {
      const whole = kept(start, end)
      return command.kind === 'open' ? { before: whole, after: [] } : { before: [], after: whole }
    }
    const besides = (node: TextNode) => (content.isBlank(node, this.source) ? [] : kept(node))
    return { before: besides(start), after: besides(end) }
  }

  private children(place: XmlElement): DocxNode[] {
    const root: DocxNode[] = []
    let output = root
    for (const child of place.children) {
      const filled = this.commandIn(child)
      if (!filled) {
        output.push(this.node(child))
        continue
      }
      const { command, paragraph } = filled
      const beside = this.beside(paragraph, command)
      const open = this.open.at(-1)
      const misplaced = (opened: OpenBlock) => {
        this.report(acrossPlaces(opened.command.text, opened.place, command.text, place), paragraph)
        this.breakRow(opened.command)
      }
      switch (command.kind) {
        case 'invalid':
          this.report(command.message, paragraph)
          break
        case 'open': {
          const { text, block: keyword, name, slot } = command
          const named = name === undefined ? {} : { name }
          const block: DocxBlock['block'] = {
            type: keyword === 'IF' ? 'if' : 'each',
            slot,
            ...named,
            children: [],
            inverse: [],
          }
          output.push(...beside.before, { type: 'block', location: this.locationOf(paragraph), block })
          this.open.push({
            command: { text, block: keyword, ...named },
            block,
            hasElse: false,
            paragraph,
            place,
            output,
          })
          output = block.children
          output.push(...beside.after)
          break
        }
        case 'else': {
          const problem = elseProblem(open?.command, open?.hasElse ?? false)
          if (problem) this.report(problem, paragraph)
          else if (open!.place !== place) misplaced(open!)
          else {
            open!.hasElse = true
            output.push(...beside.before)
            output = open!.block.inverse
          }
          output.push(...beside.after)
          break
        }
        case 'close': {
          this.open.pop()
          const problem = closingProblem(command, open?.command)
          if (problem) this.report(problem, paragraph)
          else if (open!.place !== place) misplaced(open!)
          if (!open) this.breakRow(command)
          output.push(...beside.before)
          if (open?.place === place) output = open.output
          output.push(...beside.after)
        }
      }
    }
    return root
  }
}

export function readDocxPart(source: string, part: string): DocxPart {
  let root: XmlElement
  try {
    root = parseXml(source)
  } catch (error) {
    if (!(error instanceof XmlError)) throw error
    throw new TemplateError({
      code: 'package',
      message: `The part is not XML Word can read: ${error.message}.`,
      location: part,
    })
  }
  return { source, root, ...new PartReader(source, part).read(root) }
}
