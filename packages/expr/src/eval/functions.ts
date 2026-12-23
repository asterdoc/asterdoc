/**
 * Built-in function implementations, keyed by the same names the registry
 * declares. The evaluator dispatches here; the party/witness domain functions
 * are NOT here (they are host-injected via the context), and neither are the
 * list aggregates, which read their first argument as a path (see
 * `aggregate.ts`). `min` and `max` are here for their comparison form. A
 * conformance test asserts these keys match the registry exactly.
 */

import { Decimal, MAX_DECIMAL_SCALE } from '../decimal/decimal'
import { isCheckDigitAlgorithm, validCheckDigits, weightedDigitSum } from './check-digits'
import { EvaluationError } from './errors'
import { addDays, addDuration, dateDiff, validateDatetime, yearsBetween } from './temporal'
import { NULL, Values, valueEquals, valueToString, type Value } from './values'
import type { EvaluationContext } from './context'

/** The implementation of a built-in function. */
export type Impl = (args: readonly Value[], ctx: EvaluationContext) => Value

function arg(args: readonly Value[], i: number): Value {
  return args[i] ?? NULL
}

function asString(v: Value, fn: string): string {
  if (v.kind === 'string') return v.value
  throw new EvaluationError('type-error', `${fn} expects a string, got ${v.kind}`)
}

function asNumber(v: Value, fn: string): Decimal {
  if (v.kind === 'number') return v.value
  throw new EvaluationError('type-error', `${fn} expects a number, got ${v.kind}`)
}

function asWholeNumber(v: Value, fn: string, name: string): bigint {
  const number = asNumber(v, fn)
  if (!number.floor().eq(number)) {
    throw new EvaluationError('type-error', `${fn} ${name} must be a whole number, got ${number.toString()}`)
  }
  return BigInt(number.toString())
}

function asIndex(v: Value, fn: string, name: string): number {
  return Number(asWholeNumber(v, fn, name))
}

function asWeights(v: Value): bigint[] {
  if (v.kind !== 'array') {
    throw new EvaluationError('type-error', `weightedMod expects an array of weights, got ${v.kind}`)
  }
  if (v.value.length === 0) throw new EvaluationError('type-error', 'weightedMod needs at least one weight')
  return v.value.map((weight) => asWholeNumber(weight, 'weightedMod', 'weights'))
}

function asModulus(v: Value): bigint {
  const modulus = asWholeNumber(v, 'weightedMod', 'modulus')
  if (modulus < 1n) throw new EvaluationError('type-error', `weightedMod modulus must be positive, got ${modulus}`)
  return modulus
}

function asRoundDigits(v: Value): number {
  const digits = asNumber(v, 'round').toNumber()
  if (!Number.isInteger(digits) || digits < 0) {
    throw new EvaluationError('type-error', `round digits must be a non-negative integer, got ${valueToString(v)}`)
  }
  if (digits > MAX_DECIMAL_SCALE) {
    throw new EvaluationError('limit-exceeded', `round digits must be at most ${MAX_DECIMAL_SCALE}`)
  }
  return digits
}

function isEmptyValue(v: Value): boolean {
  if (v.kind === 'null') return true
  if (v.kind === 'string') return v.value.length === 0
  if (v.kind === 'array') return v.value.length === 0
  return false
}

const MAX_MATCH_PATTERN_LENGTH = 512
const MAX_MATCH_INPUT_LENGTH = 10_000

const MATCH_SYNTAX = 'literals, classes, escapes, anchors, wildcards, and a fixed count such as [0-9]{5}'

function compileMatchPattern(pattern: string): RegExp {
  if (pattern.length > MAX_MATCH_PATTERN_LENGTH) {
    throw new EvaluationError('limit-exceeded', `A matches pattern has at most ${MAX_MATCH_PATTERN_LENGTH} characters`)
  }
  let compiled: RegExp
  try {
    compiled = new RegExp(pattern)
  } catch {
    throw new EvaluationError('type-error', `Invalid pattern: ${JSON.stringify(pattern)}`)
  }
  const positions = countMatchPositions(pattern)
  if (positions === undefined) {
    throw new EvaluationError(
      'limit-exceeded',
      `matches cannot use the pattern ${JSON.stringify(pattern)}: a pattern holds only ${MATCH_SYNTAX}`,
    )
  }
  if (positions > MAX_MATCH_PATTERN_LENGTH) {
    throw new EvaluationError(
      'limit-exceeded',
      `The counts of a matches pattern add up to at most ${MAX_MATCH_PATTERN_LENGTH} characters, got ${positions}`,
    )
  }
  return compiled
}

const MATCH_ELEMENT = /(\\[^1-9k]|\[(?:\\[^]|[^\]\\])*\]|\((?!\?)|[^\\[(+*?{|])(?:\{(\d+)\})?/y

function countMatchPositions(pattern: string): number | undefined {
  const element = new RegExp(MATCH_ELEMENT)
  let positions = 0
  while (element.lastIndex < pattern.length) {
    const match = element.exec(pattern)
    if (!match) return undefined
    const [, source, count] = match
    if (source === ')' && count !== undefined) return undefined
    positions += count === undefined ? 1 : Number(count)
  }
  return positions
}

const ARGUMENT_RULES: Readonly<Record<string, Readonly<Record<number, (value: Value) => unknown>>>> = {
  matches: { 1: (value) => compileMatchPattern(asString(value, 'matches')) },
  substring: {
    1: (value) => asIndex(value, 'substring', 'start'),
    2: (value) => asIndex(value, 'substring', 'end'),
  },
  charAt: { 1: (value) => asIndex(value, 'charAt', 'index') },
  weightedMod: { 1: asWeights, 2: asModulus },
  round: { 1: asRoundDigits },
}

/** Throw the `EvaluationError` that `fn` fails with when its argument at `index` is `value`, if it does. */
export function assertArgument(fn: string, index: number, value: Value): void {
  ARGUMENT_RULES[fn]?.[index]?.(value)
}

export const BUILTIN_IMPLS: Readonly<Record<string, Impl>> = {
  // --- string ---
  contains: (args) => {
    const haystack = arg(args, 0)
    const needle = arg(args, 1)
    if (haystack.kind === 'null') return Values.boolean(false)
    if (haystack.kind === 'string') return Values.boolean(haystack.value.includes(asString(needle, 'contains')))
    if (haystack.kind === 'array') return Values.boolean(haystack.value.some((el) => valueEquals(el, needle)))
    throw new EvaluationError('type-error', `contains expects a string or array, got ${haystack.kind}`)
  },
  startsWith: (args) =>
    Values.boolean(asString(arg(args, 0), 'startsWith').startsWith(asString(arg(args, 1), 'startsWith'))),
  endsWith: (args) => Values.boolean(asString(arg(args, 0), 'endsWith').endsWith(asString(arg(args, 1), 'endsWith'))),
  trim: (args) => Values.string(asString(arg(args, 0), 'trim').trim()),
  lower: (args) => Values.string(asString(arg(args, 0), 'lower').toLowerCase()),
  upper: (args) => Values.string(asString(arg(args, 0), 'upper').toUpperCase()),
  matches: (args) => {
    const value = asString(arg(args, 0), 'matches')
    const pattern = compileMatchPattern(asString(arg(args, 1), 'matches'))
    if (value.length > MAX_MATCH_INPUT_LENGTH) {
      throw new EvaluationError(
        'limit-exceeded',
        `matches tests at most ${MAX_MATCH_INPUT_LENGTH} characters, got ${value.length}`,
      )
    }
    return Values.boolean(pattern.test(value))
  },
  isEmpty: (args) => Values.boolean(isEmptyValue(arg(args, 0))),
  isNotEmpty: (args) => Values.boolean(!isEmptyValue(arg(args, 0))),
  length: (args) => {
    const v = arg(args, 0)
    if (v.kind === 'null') return Values.num('0')
    if (v.kind === 'string') return Values.num(String(v.value.length))
    if (v.kind === 'array') return Values.num(String(v.value.length))
    throw new EvaluationError('type-error', `length expects a string or array, got ${v.kind}`)
  },
  substring: (args) => {
    const value = asString(arg(args, 0), 'substring')
    const start = asIndex(arg(args, 1), 'substring', 'start')
    const end = args[2] === undefined ? value.length : asIndex(args[2], 'substring', 'end')
    return Values.string(value.substring(start, end))
  },
  charAt: (args) => Values.string(asString(arg(args, 0), 'charAt').charAt(asIndex(arg(args, 1), 'charAt', 'index'))),
  split: (args) =>
    Values.array(
      asString(arg(args, 0), 'split')
        .split(asString(arg(args, 1), 'split'))
        .map(Values.string),
    ),
  checkDigit: (args) => {
    const value = asString(arg(args, 0), 'checkDigit')
    const algorithm = asString(arg(args, 1), 'checkDigit')
    if (!isCheckDigitAlgorithm(algorithm)) {
      throw new EvaluationError('type-error', `checkDigit does not know the algorithm ${JSON.stringify(algorithm)}`)
    }
    return Values.boolean(validCheckDigits(value, algorithm))
  },
  weightedMod: (args) => {
    const value = asString(arg(args, 0), 'weightedMod')
    const result = weightedDigitSum(value, asWeights(arg(args, 1)), asModulus(arg(args, 2)))
    return result === undefined ? NULL : Values.number(Decimal.fromInt(result))
  },
  coalesce: (args) => {
    for (const a of args) if (a.kind !== 'null') return a
    return NULL
  },

  // --- number (exact decimal) ---
  round: (args) => {
    const value = asNumber(arg(args, 0), 'round')
    return Values.number(value.round(args[1] === undefined ? 0 : asRoundDigits(args[1])))
  },
  floor: (args) => Values.number(asNumber(arg(args, 0), 'floor').floor()),
  ceil: (args) => Values.number(asNumber(arg(args, 0), 'ceil').ceil()),
  abs: (args) => Values.number(asNumber(arg(args, 0), 'abs').abs()),
  min: (args) => reduceNumbers(args, 'min', (a, b) => (a.lte(b) ? a : b)),
  max: (args) => reduceNumbers(args, 'max', (a, b) => (a.gte(b) ? a : b)),

  // --- date (today/now read the injected as-of clock) ---
  today: (_args, ctx) => {
    if (!ctx.asOf) throw new EvaluationError('missing-clock', 'today() requires an as-of date in the context')
    return Values.string(addDays(ctx.asOf.date, 0))
  },
  now: (_args, ctx) => {
    if (!ctx.asOf) throw new EvaluationError('missing-clock', 'now() requires an as-of datetime in the context')
    return Values.string(validateDatetime(ctx.asOf.datetime))
  },
  yearsBetween: (args) =>
    Values.num(String(yearsBetween(asString(arg(args, 0), 'yearsBetween'), asString(arg(args, 1), 'yearsBetween')))),
  dateDiff: (args) => {
    const unitArg = args[2]
    const unit = unitArg && unitArg.kind === 'string' ? unitArg.value : undefined
    return Values.num(String(dateDiff(asString(arg(args, 0), 'dateDiff'), asString(arg(args, 1), 'dateDiff'), unit)))
  },
  addDuration: (args) =>
    Values.string(addDuration(asString(arg(args, 0), 'addDuration'), asString(arg(args, 1), 'addDuration'))),
  addDays: (args) =>
    Values.string(addDays(asString(arg(args, 0), 'addDays'), asNumber(arg(args, 1), 'addDays').toNumber())),
}

/** Compare the present arguments; null (absent) arguments are skipped, and none present is null. */
function reduceNumbers(args: readonly Value[], fn: string, pick: (a: Decimal, b: Decimal) => Decimal): Value {
  const present = args.filter((value) => value.kind !== 'null')
  if (present.length === 0) return NULL
  let acc = asNumber(present[0]!, fn)
  for (let i = 1; i < present.length; i++) acc = pick(acc, asNumber(present[i]!, fn))
  return Values.number(acc)
}
