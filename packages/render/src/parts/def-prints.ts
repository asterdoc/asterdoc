import { parse, type Expr } from '@asterdoc/expr'
import type { DefsSection, Expression } from '@asterdoc/types'
import { dataPath, pathSegments } from '../path'
import { referenceSegments } from '../template/paths'

const NUMERIC_TYPES: ReadonlySet<string> = new Set(['number', 'integer', 'percentage', 'rating'])
const NUMERIC_MEMBERS: ReadonlySet<string> = new Set(['amount', 'lat', 'lon'])

const NUMERIC_FUNCTIONS: ReadonlySet<string> = new Set([
  'abs',
  'avg',
  'ceil',
  'count',
  'floor',
  'length',
  'max',
  'min',
  'round',
  'sum',
  'weightedMod',
])
const ROW_FUNCTIONS: ReadonlySet<string> = new Set(['all', 'any', 'avg', 'count', 'length', 'sum'])
const SEPARATOR = /^[\s,;:.&/()–—-]*$/u

const VALUE_ARGUMENTS: ReadonlyMap<string, number> = new Map([
  ['coalesce', Infinity],
  ['trim', 1],
  ['lower', 1],
  ['upper', 1],
  ['substring', 1],
  ['charAt', 1],
  ['split', 1],
])

interface DefExpression {
  source: string
  numeric: boolean
}

function defExpressions(def: Expression, members: readonly string[]): DefExpression[] {
  let value: unknown = def.value
  let numeric = NUMERIC_TYPES.has(def.type)
  if (def.type === 'money' && members.length === 0 && value !== null && typeof value === 'object')
    return defExpressions(def, ['amount'])
  for (const member of members) {
    if (value === null || typeof value !== 'object') break
    value = Object.hasOwn(value, member) ? (value as Record<string, unknown>)[member] : undefined
    numeric = NUMERIC_MEMBERS.has(member)
  }
  const collect = (part: unknown, isNumeric: boolean): DefExpression[] => {
    if (typeof part === 'string') return [{ source: part, numeric: isNumeric }]
    if (part === null || typeof part !== 'object') return []
    return Object.entries(part).flatMap(([key, inner]) => collect(inner, NUMERIC_MEMBERS.has(key)))
  }
  return collect(value, numeric)
}

function readsRows(node: Expr & { kind: 'Call' }): boolean {
  return ROW_FUNCTIONS.has(node.callee) || ((node.callee === 'min' || node.callee === 'max') && node.args.length === 1)
}

function isNumeric(node: Expr, defs: DefsSection | undefined): boolean {
  const segments = referenceSegments(node)
  if (segments) {
    const [root = ''] = segments
    if (segments.length > 1) return NUMERIC_MEMBERS.has(segments.at(-1)!)
    return defs !== undefined && Object.hasOwn(defs, root) && NUMERIC_TYPES.has(defs[root]!.type)
  }
  switch (node.kind) {
    case 'NumberLiteral':
      return true
    case 'Binary':
      return node.op === '+'
        ? isNumeric(node.left, defs) && isNumeric(node.right, defs)
        : ['-', '*', '/', '%'].includes(node.op)
    case 'Unary':
      return node.op === 'neg'
    case 'Conditional': {
      const outcomes = [node.consequent, node.alternate].filter((outcome) => outcome.kind !== 'NullLiteral')
      return outcomes.length > 0 && outcomes.every((outcome) => isNumeric(outcome, defs))
    }
    case 'Call':
      return node.callee === 'coalesce'
        ? node.args.every((argument) => isNumeric(argument, defs))
        : NUMERIC_FUNCTIONS.has(node.callee)
    default:
      return false
  }
}

type Role = 'prints' | 'feeds' | 'decides'

const ROLE_ORDER: readonly Role[] = ['decides', 'feeds', 'prints']

/** What a computed value shows of the data it reads. */
export interface DefPrints {
  /** The paths whose values reach the result. */
  printed: string[]
  /** With no printed path, the one path that the result stands for, such as the answer that a mark states. */
  standsFor?: string
}

/** Like {@link printedDefPaths}, with the paths that print apart from the one path that the result only stands for. */
export function defPrints(defs: DefsSection | undefined, path: string): DefPrints {
  const reads = new Map<string, Role>()
  const rows = new Set<string>()
  const visited = new Set<string>()
  let rowDepth = 0
  let statesAnAnswer = false

  const read = (segments: readonly string[], role: Role): void => {
    const [root, ...rest] = segments
    if (root === undefined) return
    if (root === 'fields' || root === 'parties' || root === 'annexes') {
      if (rest.length === 0) return
      const found = dataPath(root === 'fields' ? rest : segments)
      const known = reads.get(found)
      if (known === undefined || ROLE_ORDER.indexOf(role) > ROLE_ORDER.indexOf(known)) reads.set(found, role)
      if (rowDepth > 0) rows.add(found)
      return
    }
    if (!defs || !Object.hasOwn(defs, root)) return
    const visit = `${role}:${rowDepth > 0}:${segments.join('.')}`
    if (visited.has(visit)) return
    visited.add(visit)
    for (const { source, numeric } of defExpressions(defs[root]!, rest)) {
      const { ast } = parse(source)
      if (ast) walk(ast, role, numeric)
    }
  }

  const walk = (node: Expr, role: Role, numeric: boolean): void => {
    const segments = referenceSegments(node)
    if (segments) return read(segments, role)
    const input: Role = role === 'decides' ? 'decides' : 'feeds'
    switch (node.kind) {
      case 'StringLiteral':
        if (role === 'prints' && !SEPARATOR.test(node.value)) statesAnAnswer = true
        return
      case 'BooleanLiteral':
        if (role === 'prints') statesAnAnswer = true
        return
      case 'Conditional':
        walk(node.test, 'decides', numeric)
        walk(node.consequent, role, numeric)
        walk(node.alternate, role, numeric)
        return
      case 'Binary': {
        const joins = node.op === '+' && !numeric && !isNumeric(node, defs)
        walk(node.left, joins ? role : input, numeric)
        walk(node.right, joins ? role : input, numeric)
        return
      }
      case 'Logical':
        walk(node.left, input, numeric)
        walk(node.right, input, numeric)
        return
      case 'Membership':
        walk(node.element, input, numeric)
        walk(node.collection, input, numeric)
        return
      case 'Unary':
        walk(node.operand, input, numeric)
        return
      case 'Call': {
        const values = VALUE_ARGUMENTS.get(node.callee) ?? 0
        if (readsRows(node)) rowDepth++
        node.args.forEach((argument, index) => walk(argument, index < values ? role : input, numeric))
        if (readsRows(node)) rowDepth--
        return
      }
      case 'Member':
        walk(node.object, role, numeric)
        return
      case 'Index':
        walk(node.object, role, numeric)
        walk(node.index, input, numeric)
        return
      case 'ArrayLiteral':
        for (const element of node.elements) walk(element, role, numeric)
    }
  }

  read(pathSegments(path), 'prints')
  const all = [...reads.keys()]
  const printed = all.filter((found) => reads.get(found) === 'prints')
  if (printed.length > 0) return { printed }
  const inputs = all.filter(
    (found) => !all.some((other) => other.startsWith(`${found}.`) || other.startsWith(`${found}[`)),
  )
  const [only] = inputs
  if (only === undefined || inputs.length > 1 || rows.has(only)) return { printed }
  return reads.get(only) === 'feeds' || statesAnAnswer ? { printed, standsFor: only } : { printed }
}

/**
 * The data paths whose values a computed value prints, without the `fields`
 * root, such as `mobilePhone.number` or `parties.client.middleName`. `path`
 * names the computed value under `defs`, or one member of it, such as
 * `total.amount`.
 *
 * A path is printed when its value reaches the result: directly, in a joined
 * text, through `coalesce`, `substring` and the like, or as the outcome of a
 * condition. A path that only decides a condition or is one of several inputs
 * of a calculation is not printed, unless the computed value reads nothing
 * else: then the result stands for that one value. A condition stands for its
 * one value only when an outcome is a mark or a text that states the answer,
 * such as `X` or `*`: a separator such as `, ` or a fixed number does not. The
 * rows of a list that a total or a count reads are many inputs. Computed values
 * that read others are followed.
 */
export function printedDefPaths(defs: DefsSection | undefined, path: string): string[] {
  const { printed, standsFor } = defPrints(defs, path)
  return standsFor === undefined ? printed : [standsFor]
}
