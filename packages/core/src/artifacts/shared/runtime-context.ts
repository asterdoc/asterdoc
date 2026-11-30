import type { AsOf } from '@asterdoc/expr'
import type { RuntimeContext } from '@asterdoc/types'

export type { RuntimeContext } from '@asterdoc/types'

/** A caller-supplied instant accepted by runtime artifact creation methods. */
export type RuntimeAsOfInput = string | AsOf

/** Options that control the context captured for a runtime artifact instance. */
export interface RuntimeContextOptions {
  /** The instant to use for `today()` and `now()`. Defaults to the current instant. */
  asOf?: RuntimeAsOfInput
  /** The party roles the instance is filled for. Omitted, every part of the form can be filled. */
  as?: readonly string[]
  /** The party roles whose parts the instance holds as given data: read, and not demanded. Needs `as`. */
  given?: readonly string[]
}

/** Options accepted by runtime artifact creation methods. */
export interface RuntimeCreationOptions {
  /** Fixed context retained by the created instance. */
  context?: RuntimeContextOptions
}

const ISO_INSTANT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})$/
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

function invalidAsOf(reason: string): never {
  throw new TypeError(
    `Invalid context.asOf${reason ? `: ${reason}` : ''}. Expected an ISO 8601 instant with an explicit timezone.`,
  )
}

function validateTimestamp(value: string, label: string): Date {
  const match = ISO_INSTANT.exec(value)
  if (!match) invalidAsOf(`${label} must include a time and explicit Z or UTC offset`)

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const hour = Number(match[4])
  const minute = Number(match[5])
  const second = Number(match[6] ?? '0')
  const offset = match[8]!
  const offsetHour = offset === 'Z' ? 0 : Number(offset.slice(1, 3))
  const offsetMinute = offset === 'Z' ? 0 : Number(offset.slice(4, 6))

  if (month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate()) {
    invalidAsOf(`${label} contains an invalid calendar date`)
  }
  if (hour > 23 || minute > 59 || second > 59 || offsetHour > 23 || offsetMinute > 59) {
    invalidAsOf(`${label} contains an invalid time`)
  }

  const timestamp = new Date(value)
  if (Number.isNaN(timestamp.getTime())) invalidAsOf(`${label} is not a valid timestamp`)
  return timestamp
}

/**
 * Normalize a caller-supplied clock to the expression engine contract.
 * Calendar dates are derived from the normalized UTC instant, never the host
 * timezone or the process locale.
 */
export function normalizeRuntimeAsOf(input: RuntimeAsOfInput): RuntimeContext['asOf'] {
  if (typeof input === 'string') {
    const datetime = validateTimestamp(input, 'the timestamp').toISOString()
    return { date: datetime.slice(0, 10), datetime }
  }

  if (!input || typeof input !== 'object') invalidAsOf('the value')
  if (typeof input.datetime !== 'string' || typeof input.date !== 'string') {
    invalidAsOf('the value must contain date and datetime strings')
  }
  if (!ISO_DATE.test(input.date)) invalidAsOf('date must use YYYY-MM-DD form')

  const datetime = validateTimestamp(input.datetime, 'datetime').toISOString()
  const date = datetime.slice(0, 10)
  if (input.date !== date) {
    invalidAsOf('date must match the UTC calendar date derived from datetime')
  }
  return { date, datetime }
}

/** Capture one clock instant when no explicit context was supplied. */
export function captureRuntimeContext(options?: RuntimeCreationOptions): RuntimeContext {
  const input = options?.context?.asOf
  const roles = normalizeFillRoles(options?.context)
  if (input !== undefined) return { asOf: normalizeRuntimeAsOf(input), ...roles }

  const datetime = new Date().toISOString()
  return { asOf: { date: datetime.slice(0, 10), datetime }, ...roles }
}

function normalizeRoleList(input: unknown, key: 'as' | 'given'): readonly string[] | undefined {
  if (input === undefined) return undefined
  if (!Array.isArray(input) || input.length === 0 || input.some((role) => typeof role !== 'string' || role === '')) {
    throw new TypeError(`Invalid context.${key}. Expected a list of one or more party role ids.`)
  }
  return [...new Set(input as string[])]
}

function normalizeFillRoles(
  context: { as?: unknown; given?: unknown } | undefined,
): Pick<RuntimeContext, 'as' | 'given'> {
  const as = normalizeRoleList(context?.as, 'as')
  const given = normalizeRoleList(context?.given, 'given')
  if (given !== undefined && as === undefined) {
    throw new TypeError(
      'Invalid context.given. It names the roles whose data a fill for other roles reads, so it needs context.as.',
    )
  }
  const both = (given ?? []).filter((role) => as?.includes(role))
  if (both.length > 0) {
    throw new TypeError(
      `Invalid context.given. ${both.map((role) => `"${role}"`).join(', ')}: named in context.as too. A role is filled for, or given, not both.`,
    )
  }
  return { ...(as && { as }), ...(given && { given }) }
}

export function assertNoFillRoles(context: RuntimeContext, kind: string): RuntimeContext {
  if (context.as === undefined && context.given === undefined) return context
  throw new TypeError(`as and given name the party roles of a form; a ${kind} has none.`)
}

/** Validate and detach a context restored from serialized runtime state. */
export function restoreRuntimeContext(context: RuntimeContext): RuntimeContext {
  if (!context || typeof context !== 'object' || !('asOf' in context)) {
    throw new TypeError('Invalid runtime context: context.asOf is required when restoring an instance.')
  }
  return { asOf: normalizeRuntimeAsOf(context.asOf), ...normalizeFillRoles(context) }
}
