/**
 * Authoring checks for template expressions.
 *
 * Every condition, loop source, placeholder, and directive argument is parsed
 * and type-checked against the artifact's type environment, the one its field
 * logic is checked against. A condition must be boolean and a loop source a
 * list; `item`, `parent`, a DOCX loop's name, and the loop-only functions
 * resolve only inside a loop.
 */

import { checkAst, formatType, T, type Diagnostic, type Expr, type ExprType, type TypeEnv } from '@asterdoc/expr'
import { removedSyntaxHint, TemplateError, type TemplateDiagnostic, type TemplatePosition } from './errors'
import { parseTemplate, type ExpressionSlot, type TemplateNode, type TextNode } from './markers'
import { frameFor, LOOP_FUNCTION_NAMES, referenceSegments, withLoopFunctions } from './scope'
import { loopAliasProblem } from './paths'
import type { ValueFormat, ValuePart } from '@asterdoc/types'
import { inapplicableModifier, modifierFormat, PART_MODIFIER, type ModifierTarget } from './format-modifiers'
import { mergeFormats } from '../presentation'
import { printProblem } from '../parts/rules'
import { contextTarget, pathContexts, printedBranches, sourceRows, staticKind, type RowContext } from './targets'
import type { DeclaredValue, TemplateValueResolver } from './values'
import { DIRECTIVE_MODIFIER_RULE, SIGNING_DIRECTIVES } from '../text/template'
import { templateParts, unpackDocx } from '../docx/package'
import { readDocxPart, type DocxNode } from '../docx/structure'

interface CheckFrame {
  kind: 'each' | 'named'
  name?: string
  element: ExprType
  /** The loop source's path in the type environment, when it is one. */
  sourcePath?: string
  rows: readonly RowContext[]
}

const UNKNOWN_ROWS: readonly RowContext[] = [{ kind: 'unknown' }]

class CheckScope {
  constructor(
    readonly env: TypeEnv,
    readonly values?: TemplateValueResolver,
    readonly format?: ValueFormat,
    readonly frames: readonly CheckFrame[] = [],
  ) {}

  push(frame: CheckFrame): CheckScope {
    return new CheckScope(this.env, this.values, this.format, [...this.frames, frame])
  }

  frameFor(name: string): CheckFrame | undefined {
    return frameFor(this.frames, name)
  }

  typeEnv(): TypeEnv {
    if (this.frames.length === 0) return this.env
    return {
      registry: withLoopFunctions(this.env.registry),
      resolve: (path) => {
        const [head, ...rest] = path.split('.')
        const frame = head ? this.frameFor(head) : undefined
        if (!frame) return this.env.resolve(path)
        if (rest.length === 0) return frame.element
        if (frame.sourcePath) return this.env.resolve([frame.sourcePath, ...rest].join('.'))
        return T.unknown
      },
    }
  }

  /** The environment path a list expression names, so its rows' members can be typed. */
  sourcePath(node: Expr): string | undefined {
    const segments = referenceSegments(node)
    if (!segments || segments.some((segment) => /^\d+$/.test(segment))) return undefined
    const [head, ...rest] = segments
    const frame = head ? this.frameFor(head) : undefined
    if (frame) return frame.sourcePath ? [frame.sourcePath, ...rest].join('.') : undefined
    return segments.join('.')
  }
}

function at(slot: ExpressionSlot, span: Diagnostic['span']): TemplatePosition {
  return span.start.line === 1
    ? { line: slot.position.line, column: slot.position.column + span.start.column - 1 }
    : { line: slot.position.line + span.start.line - 1, column: span.start.column }
}

function diagnosticsFor(
  slot: ExpressionSlot,
  node: Expr,
  scope: CheckScope,
): { type: ExprType; diagnostics: TemplateDiagnostic[] } {
  const result = checkAst(node, scope.typeEnv())
  const diagnostics = result.diagnostics.map((diagnostic): TemplateDiagnostic => {
    let message = diagnostic.message
    const unknown = diagnostic.name
    if (diagnostic.code === 'unknown-function' && unknown && LOOP_FUNCTION_NAMES.has(unknown)) {
      message = `${unknown}() is valid only inside a loop.`
    } else if (diagnostic.code === 'unknown-identifier' && (unknown === 'item' || unknown === 'parent')) {
      message = unknown === 'item' ? 'item is valid only inside a loop.' : 'parent is valid only inside a nested loop.'
    } else if (diagnostic.code === 'unknown-identifier' && unknown?.split('.')[0] === 'this') {
      message = removedSyntaxHint('this')!
    }
    return { code: diagnostic.code, message, expression: slot.source, position: at(slot, diagnostic.span) }
  })
  diagnostics.push(...loopFunctionMisuse(slot, node, scope))
  return { type: result.type, diagnostics }
}

/** `index`, `first`, and `last` take a loop row, never some other value. */
function loopFunctionMisuse(slot: ExpressionSlot, node: Expr, scope: CheckScope): TemplateDiagnostic[] {
  const found: TemplateDiagnostic[] = []
  const visit = (current: Expr): void => {
    if (current.kind === 'Call') {
      if (LOOP_FUNCTION_NAMES.has(current.callee) && scope.frames.length > 0) {
        const arg = current.args[0]
        if (current.args.length !== 1 || arg?.kind !== 'Identifier' || !scope.frameFor(arg.name)) {
          found.push({
            code: 'type-mismatch',
            message: `${current.callee}() takes a loop row, such as ${current.callee}(item).`,
            expression: slot.source,
            position: at(slot, current.span),
          })
        }
      }
      current.args.forEach(visit)
      return
    }
    for (const value of Object.values(current)) {
      if (value && typeof value === 'object' && 'kind' in value && 'span' in value) visit(value as Expr)
      if (Array.isArray(value))
        value.forEach(
          (element) => element && typeof element === 'object' && 'kind' in element && visit(element as Expr),
        )
    }
  }
  visit(node)
  return found
}

function checkDirective(
  slot: ExpressionSlot,
  node: Extract<Expr, { kind: 'Call' }>,
  scope: CheckScope,
): TemplateDiagnostic[] {
  const found: TemplateDiagnostic[] = []
  if (node.args.length < 1 || node.args.length > 2) {
    found.push({
      code: 'arity',
      message: `${node.callee} takes a location, or a party and a location, such as ${node.callee}(parties.tenant, "tenant-sign").`,
      expression: slot.source,
      position: slot.position,
    })
    return found
  }
  if (node.args.length === 1 && scope.frames.length === 0) {
    found.push({
      code: 'arity',
      message: `${node.callee}() needs a party: use it inside a party loop, or pass the party first, such as ${node.callee}(parties.tenant, "location").`,
      expression: slot.source,
      position: slot.position,
    })
  }
  for (const arg of node.args) found.push(...diagnosticsFor(slot, arg, scope).diagnostics)
  const party = node.args.length === 2 ? diagnosticsFor(slot, node.args[0]!, scope).type : undefined
  if (party && !['object', 'unknown', 'null'].includes(party.kind)) {
    found.push({
      code: 'type-mismatch',
      message: `${node.callee} takes one party, got ${formatType(party)}; for a list, use it inside a party loop.`,
      expression: slot.source,
      position: slot.position,
    })
  }
  const location = diagnosticsFor(slot, node.args.at(-1)!, scope).type
  if (location.kind !== 'string' && location.kind !== 'unknown') {
    found.push({
      code: 'type-mismatch',
      message: `${node.callee}'s location must be a string, got ${formatType(location)}.`,
      expression: slot.source,
      position: slot.position,
    })
  }
  return found
}

function checkSlot(
  slot: ExpressionSlot,
  scope: CheckScope,
  role: 'value' | 'condition' | 'loop',
): { diagnostics: TemplateDiagnostic[]; frame?: CheckFrame } {
  if (!slot.ast) return { diagnostics: slot.problem ? [slot.problem] : [] }
  if (role === 'value' && slot.ast.kind === 'Call' && SIGNING_DIRECTIVES.has(slot.ast.callee)) {
    return { diagnostics: checkDirective(slot, slot.ast, scope) }
  }
  const { type, diagnostics } = diagnosticsFor(slot, slot.ast, scope)
  if (diagnostics.length > 0) return { diagnostics }
  if (role === 'condition' && type.kind !== 'boolean') {
    return {
      diagnostics: [
        {
          code: 'non-boolean-gate',
          message:
            type.kind === 'unknown'
              ? 'A condition must be boolean; its type cannot be determined. Compare it, such as value != null.'
              : `A condition must be boolean, got ${formatType(type)}. Compare it, such as value != null.`,
          expression: slot.source,
          position: slot.position,
        },
      ],
    }
  }
  if (role === 'loop') {
    if (type.kind !== 'array') {
      return {
        diagnostics: [
          {
            code: 'type-mismatch',
            message: `A loop source must be a list, got ${formatType(type)}.`,
            expression: slot.source,
            position: slot.position,
          },
        ],
      }
    }
    const rows = sourceRows(slot.ast, scope.frames, '0', scope.env.registry)
    return {
      diagnostics: [],
      frame: { kind: 'each', element: type.element, sourcePath: scope.sourcePath(slot.ast), rows },
    }
  }
  return { diagnostics: [] }
}

function checkModifiers(slot: ExpressionSlot, scope: CheckScope, expressionChecks: boolean): TemplateDiagnostic[] {
  const modifiers = slot.modifiers
  if (!modifiers) return []
  if (modifiers.problem) return [modifiers.problem]
  if (!slot.ast || !expressionChecks) return []
  if (slot.ast.kind === 'Call' && SIGNING_DIRECTIVES.has(slot.ast.callee)) {
    return [
      {
        code: 'format-modifier',
        message: DIRECTIVE_MODIFIER_RULE,
        expression: modifiers.text,
        position: slot.position,
      },
    ]
  }
  const targets = printedBranches(slot.ast).flatMap((branch): ModifierTarget[] => {
    const staticTarget = (): ModifierTarget => ({ kind: staticKind(checkAst(branch, scope.typeEnv()).type) })
    const contexts = pathContexts(branch, scope.frames)
    if (!contexts) return [staticTarget()]
    return contexts.map((context) => contextTarget(context, scope.values) ?? staticTarget())
  })
  const problem = inapplicableModifier(modifiers.entries, targets)
  return problem
    ? [
        {
          code: 'format-modifier',
          message: problem.message,
          expression: modifiers.text,
          position: problem.entry.position,
        },
      ]
    : []
}

function noPrintedForm(declared: DeclaredValue | undefined, type: ExprType, source: string): string | undefined {
  const row = type.kind === 'array' ? type.element : type
  let field = declared?.source === 'field' ? declared.field : undefined
  while (field?.type === 'list') field = field.item
  const record =
    field?.type === 'fieldset' ||
    declared?.kind === 'parties' ||
    (declared?.kind === 'unknown' && row.kind === 'object')
  if (!record) return undefined
  return type.kind === 'array'
    ? `${source} is a list of records, which has no printed form; loop over it and print the members of each row.`
    : `${source} is a record, which has no printed form; print its members.`
}

function checkPrint(slot: ExpressionSlot, scope: CheckScope): TemplateDiagnostic[] {
  if (!slot.ast || !scope.values || slot.modifiers?.problem) return []
  if (slot.ast.kind === 'Call' && SIGNING_DIRECTIVES.has(slot.ast.callee)) return []
  const entries = slot.modifiers?.entries ?? []
  const part = entries.find((entry) => entry.key === PART_MODIFIER)?.value as ValuePart | undefined
  const format = mergeFormats<ValueFormat>(scope.format, modifierFormat(entries))
  for (const branch of printedBranches(slot.ast)) {
    for (const context of pathContexts(branch, scope.frames) ?? []) {
      const declared = contextTarget(context, scope.values)?.declared
      const unprintable = noPrintedForm(declared, checkAst(branch, scope.typeEnv()).type, slot.source)
      if (unprintable)
        return [{ code: 'print', message: unprintable, expression: slot.source, position: slot.position }]
      const problem = declared && printProblem(declared, part, format)
      if (problem) return [{ code: 'print', message: `${problem}.`, expression: slot.source, position: slot.position }]
    }
  }
  return []
}

function loopScope(scope: CheckScope, frame: CheckFrame | undefined, name: string | undefined): CheckScope {
  const row = frame ?? { element: T.unknown, rows: UNKNOWN_ROWS }
  return scope.push(name === undefined ? { ...row, kind: 'each' } : { ...row, kind: 'named', name })
}

function checkBlock(
  { type, slot, name }: { type: 'if' | 'unless' | 'each'; slot: ExpressionSlot; name?: string },
  scope: CheckScope,
  found: TemplateDiagnostic[],
): CheckScope {
  const { diagnostics, frame } = checkSlot(slot, scope, type === 'each' ? 'loop' : 'condition')
  found.push(...diagnostics)
  if (type !== 'each') return scope
  const shadow =
    name === undefined ? undefined : loopAliasProblem(name, (known) => scope.env.resolve(known) !== undefined)
  if (shadow) found.push({ code: 'loop-alias', message: shadow })
  return loopScope(scope, frame, name)
}

function checkNodes(
  nodes: readonly TemplateNode[],
  scope: CheckScope,
  found: TemplateDiagnostic[],
  onText?: (node: TextNode, scope: CheckScope) => void,
): void {
  for (const node of nodes) {
    if (node.type === 'text') {
      onText?.(node, scope)
      continue
    }
    if (node.type === 'value') {
      const { diagnostics } = checkSlot(node.slot, scope, 'value')
      found.push(...diagnostics)
      const modifierProblems = checkModifiers(node.slot, scope, diagnostics.length === 0)
      found.push(...modifierProblems)
      if (diagnostics.length === 0 && modifierProblems.length === 0) found.push(...checkPrint(node.slot, scope))
      continue
    }
    checkNodes(node.children, checkBlock(node, scope, found), found, onText)
    checkNodes(node.inverse, scope, found, onText)
  }
}

function markerProblem(error: unknown): TemplateDiagnostic[] {
  if (error instanceof TemplateError) return [error.diagnostic]
  throw error
}

/** What template checks read beside the type environment. */
export interface TemplateCheckOptions {
  /**
   * What the artifact declares at each path, so format modifiers are checked
   * against field types and metadata; build one from a form with
   * `formValueResolver`. Without it, modifiers are checked against static
   * types only.
   */
  values?: TemplateValueResolver
  /**
   * The layer's format, merged under each placeholder's modifiers, so a print
   * that fails for some value the artifact accepts is reported.
   */
  format?: ValueFormat
}

/** Check every expression and format modifier in a text, Markdown, or HTML template. */
export function checkTextTemplate(
  template: string,
  env: TypeEnv,
  options: TemplateCheckOptions = {},
): TemplateDiagnostic[] {
  let nodes: TemplateNode[]
  try {
    nodes = parseTemplate(template)
  } catch (error) {
    return markerProblem(error)
  }
  const found: TemplateDiagnostic[] = []
  checkNodes(nodes, new CheckScope(env, options.values, options.format), found)
  return found
}

function checkDocxNodes(nodes: readonly DocxNode[], scope: CheckScope, found: TemplateDiagnostic[]): void {
  for (const node of nodes) {
    if (node.type === 'element') checkDocxNodes(node.children, scope, found)
    else if (node.type === 'block') {
      const { block, location } = node
      const inner: TemplateDiagnostic[] = []
      const body = checkBlock(block, scope, inner)
      found.push(...inner.map(({ position: _position, ...diagnostic }) => ({ ...diagnostic, location })))
      checkDocxNodes(block.children, body, found)
      checkDocxNodes(block.inverse, scope, found)
    } else if (node.type === 'paragraph') {
      const { content, location } = node
      const inner: TemplateDiagnostic[] = []
      const nested: TemplateDiagnostic[] = []
      checkNodes(node.nodes, scope, inner, (text, textScope) => {
        for (const piece of content.covered(text))
          if (piece.type === 'fixed') checkDocxNodes([piece.node], textScope, nested)
      })
      found.push(...inner.map((diagnostic) => ({ ...diagnostic, location })), ...nested)
    }
  }
}

/** Check every control command, expression, and format modifier in a Word template. */
export function checkDocxTemplate(
  template: Uint8Array,
  env: TypeEnv,
  options: TemplateCheckOptions = {},
): TemplateDiagnostic[] {
  const found: TemplateDiagnostic[] = []
  try {
    for (const { part, source } of templateParts(unpackDocx(template))) {
      const { content, problems, brokenRows } = readDocxPart(source, part)
      found.push(...problems)
      const scope = [...brokenRows].reduce(
        (outer, name) => loopScope(outer, undefined, name),
        new CheckScope(env, options.values, options.format),
      )
      checkDocxNodes([content], scope, found)
    }
  } catch (error) {
    found.push(...markerProblem(error))
  }
  return found
}

/** A signing directive a template writes, such as `signature(parties.tenant, "tenant-sign")`. */
export interface SigningDirectiveUse {
  /** The directive name: `signature`, `initials`, `signatureDate`, `capacity`, or `printedName`. */
  directive: string
  /** The location the directive places, when written as a string literal; undefined when computed. */
  location?: string
}

function collectDirectives(nodes: readonly TemplateNode[], found: SigningDirectiveUse[]): void {
  for (const node of nodes) {
    if (node.type === 'text') continue
    if (node.type === 'value') {
      const ast = node.slot.ast
      if (ast?.kind !== 'Call' || !SIGNING_DIRECTIVES.has(ast.callee) || ast.args.length === 0) continue
      const location = ast.args.at(-1)!
      found.push({ directive: ast.callee, ...(location.kind === 'StringLiteral' && { location: location.value }) })
      continue
    }
    collectDirectives(node.children, found)
    collectDirectives(node.inverse, found)
  }
}

/**
 * The signing directives a text, Markdown, or HTML template writes, including
 * those inside blocks. Undefined when the template's markers do not parse, so
 * which directives it writes is unknown.
 */
export function textTemplateSigningDirectives(template: string): SigningDirectiveUse[] | undefined {
  let nodes: TemplateNode[]
  try {
    nodes = parseTemplate(template)
  } catch (error) {
    if (error instanceof TemplateError) return undefined
    throw error
  }
  const found: SigningDirectiveUse[] = []
  collectDirectives(nodes, found)
  return found
}

/** One parsed expression found in a template, with its active loop row aliases. */
export interface TemplateExpression {
  readonly ast: Expr
  readonly source: string
  readonly aliases: Readonly<Record<string, string>>
  readonly location?: string
}

interface AliasFrame {
  readonly kind: 'each' | 'named'
  readonly name?: string
  readonly sourcePath?: string
}

function activeAliases(frames: readonly AliasFrame[]): Readonly<Record<string, string>> {
  const aliases: Record<string, string> = {}
  const seenNamed = new Set<string>()
  for (let index = frames.length - 1; index >= 0; index--) {
    const frame = frames[index]!
    if (frame.kind !== 'named' || frame.name === undefined || seenNamed.has(frame.name)) continue
    seenNamed.add(frame.name)
    if (frame.sourcePath !== undefined) aliases[frame.name] = frame.sourcePath
  }
  const item = frameFor(frames, 'item')
  if (item?.sourcePath !== undefined) aliases.item = item.sourcePath
  const parent = frameFor(frames, 'parent')
  if (parent?.sourcePath !== undefined) aliases.parent = parent.sourcePath
  return aliases
}

function loopSourcePath(node: Expr | undefined, frames: readonly AliasFrame[]): string | undefined {
  if (!node) return undefined
  const segments = referenceSegments(node)
  if (!segments) return undefined
  const [head, ...rest] = segments
  const frame = head ? frameFor(frames, head) : undefined
  if (frame) return frame.sourcePath ? [frame.sourcePath, ...rest].join('.') : undefined
  return segments.join('.')
}

function pushLoopFrame(
  frames: readonly AliasFrame[],
  ast: Expr | undefined,
  name: string | undefined,
): readonly AliasFrame[] {
  const sourcePath = loopSourcePath(ast, frames)
  return [
    ...frames,
    {
      kind: name === undefined ? 'each' : 'named',
      ...(name !== undefined && { name }),
      ...(sourcePath !== undefined && { sourcePath }),
    },
  ]
}

function collectTemplateExpressions(
  nodes: readonly TemplateNode[],
  frames: readonly AliasFrame[],
  found: TemplateExpression[],
  location?: string,
  onText?: (node: TextNode, textFrames: readonly AliasFrame[]) => void,
): void {
  const aliases = activeAliases(frames)
  for (const node of nodes) {
    if (node.type === 'text') {
      onText?.(node, frames)
      continue
    }
    if (node.type === 'value') {
      if (node.slot.ast) {
        found.push({
          ast: node.slot.ast,
          source: node.slot.source,
          aliases,
          ...(location !== undefined && { location }),
        })
      }
      continue
    }
    if (node.slot.ast) {
      found.push({
        ast: node.slot.ast,
        source: node.slot.source,
        aliases,
        ...(location !== undefined && { location }),
      })
    }
    const childFrames = node.type === 'each' ? pushLoopFrame(frames, node.slot.ast, node.name) : frames
    collectTemplateExpressions(node.children, childFrames, found, location, onText)
    collectTemplateExpressions(node.inverse, frames, found, location, onText)
  }
}

function collectDocxExpressions(
  nodes: readonly DocxNode[],
  frames: readonly AliasFrame[],
  found: TemplateExpression[],
): void {
  for (const node of nodes) {
    if (node.type === 'element') {
      collectDocxExpressions(node.children, frames, found)
    } else if (node.type === 'block') {
      const { block, location } = node
      if (block.slot.ast) {
        found.push({
          ast: block.slot.ast,
          source: block.slot.source,
          aliases: activeAliases(frames),
          location,
        })
      }
      const childFrames = block.type === 'each' ? pushLoopFrame(frames, block.slot.ast, block.name) : frames
      collectDocxExpressions(block.children, childFrames, found)
      collectDocxExpressions(block.inverse, frames, found)
    } else if (node.type === 'paragraph') {
      const { content, location } = node
      collectTemplateExpressions(node.nodes, frames, found, location, (text, textFrames) => {
        for (const piece of content.covered(text)) {
          if (piece.type === 'fixed') collectDocxExpressions([piece.node], textFrames, found)
        }
      })
    }
  }
}

/**
 * Every parsed expression in a text, Markdown, or HTML template, with the
 * loop row aliases active where it appears. Returns an empty list when the
 * template's markers do not parse.
 */
export function textTemplateExpressions(template: string): TemplateExpression[] {
  let nodes: TemplateNode[]
  try {
    nodes = parseTemplate(template)
  } catch (error) {
    if (error instanceof TemplateError) return []
    throw error
  }
  const found: TemplateExpression[] = []
  collectTemplateExpressions(nodes, [], found)
  return found
}

/**
 * Every parsed expression in a Word template, with the loop row aliases active
 * where it appears. Returns an empty list when the file cannot be unpacked or
 * its markers do not parse.
 */
export function docxTemplateExpressions(template: Uint8Array): TemplateExpression[] {
  const found: TemplateExpression[] = []
  try {
    for (const { part, source } of templateParts(unpackDocx(template))) {
      const { content, brokenRows } = readDocxPart(source, part)
      const frames: AliasFrame[] = [...brokenRows].map((name) => ({ kind: 'named', name }))
      collectDocxExpressions([content], frames, found)
    }
  } catch (error) {
    if (error instanceof TemplateError) return found
    throw error
  }
  return found
}
