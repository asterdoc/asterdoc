import { defaultFormatter } from '../default-formatter'
import type { Form, Formatter, LayerFormat } from '@asterdoc/types'
import { zipSync } from 'fflate'
import { formatFieldData, withoutSensitiveValues } from '../text/field-formatter'
import { formatFieldOptions, formatterFor } from '../presentation'
import {
  blockBranches,
  printTemplateNodes,
  templateEnvironment,
  type TemplateRenderOptions,
  type TemplateSink,
} from '../text/template'
import { templateData, type TemplateExpressionOptions } from '../template/context'
import { TemplateError } from '../template/errors'
import { LINE_BREAK } from '../template/lines'
import type { TemplateNode } from '../template/markers'
import { TemplateScope } from '../template/scope'
import { formValueResolver } from '../template/values'
import { templateParts, unpackDocx } from './package'
import { createDocxSignatureDirectives, type DocxSignatureOptions } from './signatures'
import {
  elementHead,
  endsSection,
  readDocxPart,
  type DocxBlock,
  type DocxElement,
  type DocxNode,
  type DocxParagraph,
  type DocxPart,
  type FixedPiece,
  type TextPiece,
} from './structure'
import { encodeXml, isWord, type XmlElement } from './xml'

export type { DocxSignatureOptions } from './signatures'

export interface RenderDocxOptions {
  template: Uint8Array
  data: Record<string, unknown>
  form?: Form
  formatter?: Formatter
  signatureOptions?: DocxSignatureOptions
  /** The expression context and configured functions templates read. */
  expressions?: TemplateExpressionOptions
  /** The layer key, named in template errors. */
  layer?: string
  /** How the layer prints values, applied over `formatter`. */
  format?: LayerFormat
}

interface Printed {
  element?: XmlElement
  xml: string
}

type ParagraphLine = Array<{ node: TemplateNode; scope: TemplateScope }>

const PARAGRAPH_HOLDERS = new Set(['tc', 'hdr', 'ftr', 'footnote', 'endnote', 'txbxContent', 'sdtContent'])
const BLOCKS = new Set(['p', 'tbl', 'tr', 'tc', 'sdt', 'sdtContent', 'customXml'])
const EMPTY_WITHOUT_BLOCKS = new Set(['tbl', 'tr', 'sdt', 'sdtContent', 'customXml'])

function isBlock(element: XmlElement): boolean {
  return element.word && BLOCKS.has(element.name)
}

class ParagraphWriter {
  private xml = ''
  private open: readonly XmlElement[] = []
  private current?: { piece: TextPiece; content: string; raw: string; whole: boolean }

  constructor(private readonly source: string) {}

  text(piece: TextPiece, from: number, to: number): void {
    const whole = from === 0 && to === piece.value.length && this.current?.piece !== piece
    const text = piece.value.slice(from, to)
    this.write(piece, encodeXml(text), text, whole)
  }

  value(piece: TextPiece, value: string): void {
    const prefix = piece.element.prefix && `${piece.element.prefix}:`
    const lineBreak = `</${prefix}t><${prefix}br/><${prefix}t xml:space="preserve">`
    this.write(piece, value.split(LINE_BREAK).map(encodeXml).join(lineBreak), value, false)
  }

  fixed(piece: FixedPiece, xml: string): void {
    this.flush()
    this.enter(piece.path)
    this.xml += xml
  }

  end(): string {
    this.flush()
    this.enter([])
    return this.xml
  }

  private write(piece: TextPiece, content: string, raw: string, whole: boolean): void {
    if (this.current?.piece !== piece) {
      this.flush()
      this.current = { piece, content: '', raw: '', whole }
    } else this.current.whole = false
    this.current.content += content
    this.current.raw += raw
  }

  private flush(): void {
    if (!this.current) return
    const { piece, content, raw, whole } = this.current
    const { start, contentStart, contentEnd, end } = piece.element
    this.current = undefined
    this.enter(piece.path)
    if (whole) {
      this.xml += this.source.slice(start, end)
      return
    }
    const tag = this.source.slice(start, contentStart)
    const spaced = /^\s|\s$/.test(raw) && !/\sxml:space\s*=/.test(tag)
    this.xml += `${spaced ? `${tag.slice(0, -1)} xml:space="preserve">` : tag}${content}${this.source.slice(contentEnd, end)}`
  }

  private enter(path: readonly XmlElement[]): void {
    let shared = 0
    while (shared < path.length && path[shared] === this.open[shared]) shared++
    for (const element of this.open.slice(shared).reverse())
      this.xml += this.source.slice(element.contentEnd, element.end)
    for (const element of path.slice(shared)) this.xml += this.source.slice(element.start, elementHead(element).end)
    this.open = path
  }
}

class PartRenderer {
  constructor(
    private readonly part: DocxPart,
    private readonly options: TemplateRenderOptions,
  ) {}

  render(scope: TemplateScope): string {
    const { source, root, content } = this.part
    const printed = this.print([content], scope).map(({ xml }) => xml)
    return `${source.slice(0, root.start)}${printed.join('')}${source.slice(root.end)}`
  }

  private print(nodes: readonly DocxNode[], scope: TemplateScope): Printed[] {
    return nodes.flatMap((node) => {
      switch (node.type) {
        case 'source':
          return [{ element: node.element, xml: this.part.source.slice(node.start, node.end) }]
        case 'element':
          return this.element(node, scope)
        case 'paragraph':
          return this.paragraph(node, scope)
        case 'block':
          return this.block(node, scope)
      }
    })
  }

  private located<T>(location: string, print: () => T): T {
    try {
      return print()
    } catch (error) {
      if (!(error instanceof TemplateError) || error.location) throw error
      throw new TemplateError({ ...error.diagnostic, location }, this.options.layer)
    }
  }

  private block({ block, location }: DocxBlock, scope: TemplateScope): Printed[] {
    const branches = this.located(location, () => blockBranches(block, scope, this.options.layer))
    return branches.flatMap((branch) => this.print(branch.body, branch.scope))
  }

  private element({ element, children }: DocxElement, scope: TemplateScope): Printed[] {
    const printed = this.print(children, scope)
    const { source } = this.part
    const last = printed.filter((child) => child.element && isBlock(child.element)).at(-1)?.element
    const blocks = element.children.filter((child) => child.type === 'element' && isBlock(child)) as XmlElement[]
    const holdsParagraphs =
      element.word &&
      PARAGRAPH_HOLDERS.has(element.name) &&
      blocks.some((child) => isWord(child, 'p') || isWord(child, 'tbl'))
    if (holdsParagraphs && (!last || (isWord(last, 'tbl') && isWord(blocks.at(-1)!, 'p'))))
      printed.push({ xml: this.emptyParagraph(element, blocks) })
    else if (!last && blocks.length > 0 && element.word && EMPTY_WITHOUT_BLOCKS.has(element.name)) return []
    const xml = printed.map((child) => child.xml).join('')
    return [
      {
        element,
        xml: `${source.slice(element.start, element.contentStart)}${xml}${source.slice(element.contentEnd, element.end)}`,
      },
    ]
  }

  private emptyParagraph(place: XmlElement, blocks: readonly XmlElement[]): string {
    const model = blocks.filter((child) => isWord(child, 'p')).at(-1)
    return model ? this.withContent(model, '') : `<${place.prefix && `${place.prefix}:`}p/>`
  }

  private withContent(paragraph: XmlElement, content: string): string {
    const { source } = this.part
    return `${source.slice(paragraph.start, elementHead(paragraph).end)}${content}${source.slice(paragraph.contentEnd, paragraph.end)}`
  }

  private paragraph(node: DocxParagraph, scope: TemplateScope): Printed[] {
    const { element, content, nodes, location } = node
    return this.located(location, () => {
      const solid = nodes.filter((child) => !this.isBlank(node, child))
      const onlyCommands = solid.length > 0 && solid.every(isCommandBlock)
      const printed: Printed[] = []
      for (const line of this.lines(node, nodes, scope)) {
        const writer = new ParagraphWriter(this.part.source)
        let holdsContent = false
        const sink: TemplateSink = {
          text: (text, textScope) => {
            holdsContent ||= !this.isBlank(node, text)
            for (const piece of content.covered(text)) {
              if (piece.type === 'part') writer.text(piece.piece, piece.from, piece.to)
              else
                writer.fixed(
                  piece,
                  this.print([piece.node], textScope)
                    .map(({ xml }) => xml)
                    .join(''),
                )
            }
          },
          value: (value, text) => {
            holdsContent = true
            writer.value(content.pieceOf(value), String(text))
          },
        }
        for (const child of line) printTemplateNodes([child.node], child.scope, this.options, sink)
        if (holdsContent || !onlyCommands) printed.push({ element, xml: this.withContent(element, writer.end()) })
      }
      if (printed.length === 0 && endsSection(element)) printed.push({ element, xml: this.withContent(element, '') })
      return printed
    })
  }

  private isBlank({ content }: DocxParagraph, node: TemplateNode): boolean {
    return node.type === 'text' && content.isBlank(node, this.part.source)
  }

  private lines(paragraph: DocxParagraph, nodes: readonly TemplateNode[], scope: TemplateScope): ParagraphLine[] {
    const solid = nodes.filter((node) => !this.isBlank(paragraph, node))
    const [only] = solid
    if (solid.length !== 1 || !isCommandBlock(only!)) return [nodes.map((node) => ({ node, scope }))]
    const at = nodes.indexOf(only!)
    const around = (part: readonly TemplateNode[]) => part.map((node) => ({ node, scope }))
    return blockBranches(only as Exclude<TemplateNode, { type: 'text' | 'value' }>, scope, this.options.layer).flatMap(
      (branch) =>
        branch.body.every((node) => this.isBlank(paragraph, node))
          ? []
          : this.lines(paragraph, branch.body, branch.scope).map((line) => [
              ...around(nodes.slice(0, at)),
              ...line,
              ...around(nodes.slice(at + 1)),
            ]),
    )
  }
}

function isCommandBlock(node: TemplateNode): boolean {
  return node.type !== 'text' && node.type !== 'value' && node.command !== undefined
}

/**
 * Render a Word template.
 *
 * @throws {TemplateError} when the file, a command, or an expression cannot
 * render, naming the part and paragraph.
 */
export async function renderDocx(options: RenderDocxOptions): Promise<Uint8Array> {
  try {
    return renderDocxWithValues(options)
  } catch (error) {
    throw withoutSensitiveValues(options.form, error)
  }
}

function renderDocxWithValues({
  template,
  data,
  form,
  formatter: callerFormatter = defaultFormatter,
  signatureOptions,
  expressions,
  layer,
  format,
}: RenderDocxOptions): Uint8Array {
  const formatter = formatterFor(callerFormatter, format)
  const prepared = form ? formatFieldData(data, form, formatter, format && formatFieldOptions(format)) : data
  const { context, resolveData, resolveRaw } = templateData(data, prepared, form, expressions)
  const templateOptions: TemplateRenderOptions = {
    context,
    resolveData,
    resolveRaw,
    root: prepared,
    formatter,
    callerFormatter,
    ...(format && { format }),
    ...(form && { values: formValueResolver(form) }),
    directives: createDocxSignatureDirectives(signatureOptions),
    layer,
  }
  const scope = new TemplateScope(context, templateEnvironment(templateOptions))
  try {
    const files = unpackDocx(template)
    for (const { part, source } of templateParts(files)) {
      const read = readDocxPart(source, part)
      const [problem] = read.problems
      if (problem) throw new TemplateError(problem)
      files[part] = new TextEncoder().encode(new PartRenderer(read, templateOptions).render(scope))
    }
    return zipSync(files, { level: 6 })
  } catch (error) {
    throw error instanceof TemplateError ? error.inLayer(layer) : error
  }
}
