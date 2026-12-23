import type { Formatter, FormatterProgressivePolicy, ValueFormat } from '@asterdoc/types'
import type { EvaluationContext, Expr, Value } from '@asterdoc/expr'
import { DIRECTIVE_MODIFIER_RULE, SIGNING_DIRECTIVES } from '../template/directives'
import { TemplateError, type TemplateDiagnostic } from '../template/errors'
import {
  parseTemplate,
  type BlockNode,
  type ExpressionSlot,
  type TemplateNode,
  type TextNode,
  type ValueNode,
} from '../template/markers'
import { loopAliasProblem } from '../template/paths'
import { fromValue, TemplateScope, type Frame, type TemplateEnvironment } from '../template/scope'
import { sourceRows } from '../template/targets'
import type { TemplateValueResolver } from '../template/values'
import { unwrapFormattedValue } from './field-formatter'

/**
 * Output already in the layer's markup, such as an HTML signing mark. A
 * template prints it as is, inside `{{ }}` as well as `{{{ }}}`.
 */
export class Markup {
  constructor(readonly value: string) {}

  toString(): string {
    return this.value
  }
}

/**
 * Places a signing mark for a party at a location: `signature`, `initials`,
 * and the related directives. It returns undefined when the value it was given
 * is not a party.
 */
export type SigningDirective = (party: unknown, root: Record<string, unknown>, args: unknown[]) => unknown

export { DIRECTIVE_MODIFIER_RULE, SIGNING_DIRECTIVES } from '../template/directives'

export type OutputPiece = string | { value: string }

export interface TemplateRenderOptions {
  /** The expression context: fields, computed values, parties, items, and configured functions. */
  context: EvaluationContext
  /** Render data (formatted values and signing records) at an expression path. */
  resolveData(segments: readonly string[]): unknown
  /** Raw data at an expression path, which format modifiers format. */
  resolveRaw(segments: readonly string[]): unknown
  /** The render data root, which signing directives read captures and signers from. */
  root: Record<string, unknown>
  /** The layer's formatter: the caller's, in the layer format's locale. */
  formatter: Formatter
  /** The caller's formatter, before the layer's format. */
  callerFormatter: Formatter
  /** The layer's format, or a PDF binding's merged over it, under each placeholder's format modifiers. */
  format?: ValueFormat
  progressive?: FormatterProgressivePolicy
  /** What the artifact declares at each path. */
  values?: TemplateValueResolver
  directives?: Record<string, SigningDirective>
  /** Escapes an interpolated value for the output format; without it a value prints unchanged. */
  escape?: (value: string) => string
  /** Joins the template text and its values, for a format where the text around a value decides how it is escaped. */
  assemble?: (pieces: readonly OutputPiece[]) => string
  /** Told the text of each value placeholder the render reaches, before escaping. */
  printed?: (text: string) => void
  /** The layer key, for error messages. */
  layer?: string
}

function fail(slot: ExpressionSlot, message: string, code: string, layer?: string): never {
  throw new TemplateError({ code, message, expression: slot.source, position: slot.position }, layer)
}

function parsed(slot: ExpressionSlot, layer?: string): Expr {
  if (slot.ast) return slot.ast
  throw new TemplateError(slot.problem as TemplateDiagnostic, layer)
}

/** The answer a block condition gives: a boolean, with a missing value read as false. */
function condition(value: Value, slot: ExpressionSlot, layer?: string): boolean {
  if (value.kind === 'boolean') return value.value
  if (value.kind === 'null') return false
  return fail(slot, `A condition must be boolean, got ${value.kind}.`, 'non-boolean-gate', layer)
}

/** The rows a loop runs over: a list, with a missing value read as no rows. */
function loopRows(value: Value, slot: ExpressionSlot, layer?: string): readonly Value[] {
  if (value.kind === 'array') return value.value
  if (value.kind === 'null') return []
  return fail(slot, `A loop source must be a list, got ${value.kind}.`, 'type-mismatch', layer)
}

/** Frames for each row of a loop source, carrying the rows' render data, raw data, path, and origin. */
function loopFrames(
  scope: TemplateScope,
  slot: ExpressionSlot,
  node: Expr,
  rows: readonly Value[],
  bind: Pick<Frame, 'kind' | 'name'>,
): Frame[] {
  const chosen = scope.chosenBranch(node, slot.source, slot.position) ?? node
  const data = unwrapFormattedValue(scope.dataAt(chosen))
  const raw = scope.rawAt(chosen)
  const registry = scope.root.registry
  const origin = scope.originOf(node)
  return rows.map((value, index) => ({
    ...bind,
    value,
    data: Array.isArray(data) ? data[index] : undefined,
    raw: Array.isArray(raw) ? raw[index] : fromValue(value),
    rows: sourceRows(node, scope.frames, String(index), registry),
    row: sourceRows(chosen, scope.frames, String(index), registry, true)[0] ?? { kind: 'unknown' },
    index,
    count: rows.length,
    origin: origin ? { listPath: origin.listPath, indices: [...origin.indices, index] } : undefined,
  }))
}

export function blockBranches<Body>(
  block: Pick<BlockNode, 'type' | 'slot' | 'name'> & { children: Body; inverse: Body },
  scope: TemplateScope,
  layer?: string,
): Array<{ body: Body; scope: TemplateScope }> {
  const { type, slot, name, children, inverse } = block
  const expression = parsed(slot, layer)
  if (name !== undefined) {
    const shadow = loopAliasProblem(name, (known) => scope.root.lookup(known) !== undefined)
    if (shadow) throw new TemplateError({ code: 'loop-alias', message: shadow }, layer)
  }
  const value = scope.evaluate(expression, slot.source, slot.position)
  if (type !== 'each') {
    const answer = condition(value, slot, layer)
    return [{ body: (type === 'if' ? answer : !answer) ? children : inverse, scope }]
  }
  const rows = loopRows(value, slot, layer)
  if (rows.length === 0) return [{ body: inverse, scope }]
  const bind = name === undefined ? ({ kind: 'each' } as const) : ({ kind: 'named', name } as const)
  return loopFrames(scope, slot, expression, rows, bind).map((frame) => ({ body: children, scope: scope.push(frame) }))
}

/** Render one signing directive: the party is the innermost row, or given first. */
function renderDirective(
  node: Extract<Expr, { kind: 'Call' }>,
  slot: ExpressionSlot,
  scope: TemplateScope,
  options: Pick<TemplateRenderOptions, 'directives' | 'root' | 'layer'>,
): string | Markup {
  const directive = options.directives?.[node.callee]
  if (!directive)
    return fail(slot, `${node.callee}() is not available in this layer.`, 'unknown-function', options.layer)
  if (node.args.length < 1 || node.args.length > 2) {
    return fail(
      slot,
      `${node.callee} takes a location, or a party and a location, such as ${node.callee}(parties.tenant, "tenant-sign").`,
      'arity',
      options.layer,
    )
  }
  const locationNode = node.args.at(-1)!
  const location = scope.evaluate(locationNode, slot.source, slot.position)
  if (location.kind !== 'string')
    return fail(slot, `${node.callee}'s location must be a string.`, 'type-mismatch', options.layer)
  let party: unknown
  if (node.args.length === 2) {
    const partyNode = scope.chosenBranch(node.args[0]!, slot.source, slot.position)
    const data = partyNode && scope.dataAt(partyNode)
    party =
      partyNode && data === undefined
        ? fromValue(scope.evaluate(partyNode, slot.source, slot.position))
        : unwrapFormattedValue(data)
    if (partyNode && isAbsent(party) && !scope.isDeclared(partyNode))
      return fail(slot, `${node.callee} is given a party the form does not declare.`, 'not-a-party', options.layer)
  } else {
    const row = scope.current()
    if (!row)
      return fail(
        slot,
        `${node.callee}("${location.value}") needs a party: use it inside a party loop, or pass the party first, such as ${node.callee}(parties.tenant, "${location.value}").`,
        'arity',
        options.layer,
      )
    party = row.data === undefined ? fromValue(row.value) : unwrapFormattedValue(row.data)
  }
  if (isAbsent(party)) return ''
  const result = directive(party, options.root, [location.value])
  if (result === undefined)
    return fail(
      slot,
      `${node.callee} is given a value that is not a party: use it inside a party or signatories loop, or pass the party first, such as ${node.callee}(parties.tenant, "${location.value}").`,
      'not-a-party',
      options.layer,
    )
  return result instanceof Markup ? result : result === null ? '' : String(result)
}

function isAbsent(value: unknown): value is null | undefined {
  return value === null || value === undefined
}

export interface TemplateSink {
  text(node: TextNode, scope: TemplateScope): void
  value(node: ValueNode, text: string | Markup): void
}

export function printTemplateNodes(
  nodes: readonly TemplateNode[],
  scope: TemplateScope,
  options: TemplateRenderOptions,
  sink: TemplateSink,
): void {
  for (const node of nodes) {
    if (node.type === 'text') {
      sink.text(node, scope)
      continue
    }
    if (node.type !== 'value') {
      for (const branch of blockBranches(node, scope, options.layer))
        printTemplateNodes(branch.body, branch.scope, options, sink)
      continue
    }
    const expression = parsed(node.slot, options.layer)
    const { modifiers } = node.slot
    if (modifiers?.problem) throw new TemplateError(modifiers.problem, options.layer)
    if (expression.kind === 'Call' && SIGNING_DIRECTIVES.has(expression.callee)) {
      if (modifiers) {
        throw new TemplateError(
          {
            code: 'format-modifier',
            message: DIRECTIVE_MODIFIER_RULE,
            expression: modifiers.text,
            position: node.slot.position,
          },
          options.layer,
        )
      }
      sink.value(node, renderDirective(expression, node.slot, scope, options))
      continue
    }
    const text = scope.present(expression, node.slot.source, node.slot.position, modifiers)
    options.printed?.(text)
    sink.value(node, text)
  }
}

export function renderTemplateNodes(
  nodes: readonly TemplateNode[],
  scope: TemplateScope,
  options: TemplateRenderOptions,
): string {
  const { escape = (value) => value, assemble } = options
  const pieces: OutputPiece[] = []
  printTemplateNodes(nodes, scope, options, {
    text: (node) => pieces.push(node.value),
    value: (node, text) => {
      if (text instanceof Markup) pieces.push(text.value)
      else pieces.push(node.escaped ? { value: text } : text)
    },
  })
  if (assemble) return assemble(pieces)
  return pieces.map((piece) => (typeof piece === 'string' ? piece : escape(piece.value))).join('')
}

/** The environment a template scope renders in, from the render options. */
export function templateEnvironment(options: TemplateRenderOptions): TemplateEnvironment {
  return {
    formatter: options.formatter,
    resolveData: options.resolveData,
    resolveRaw: options.resolveRaw,
    callerFormatter: options.callerFormatter,
    ...(options.format && { format: options.format }),
    ...(options.progressive && { progressive: options.progressive }),
    ...(options.values && { values: options.values }),
    layer: options.layer,
  }
}

export function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"'`=]/g,
    (char) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#x27;',
        '`': '&#x60;',
        '=': '&#x3D;',
      })[char]!,
  )
}

/** Render a text template with the artifact expression language. */
export function renderTemplate(template: string, options: TemplateRenderOptions): string {
  const scope = new TemplateScope(options.context, templateEnvironment(options))
  try {
    return renderTemplateNodes(parseTemplate(template), scope, options)
  } catch (error) {
    throw error instanceof TemplateError ? error.inLayer(options.layer) : error
  }
}
