import { FormatConfigurationError } from './errors'

/** A date pattern token naming a calendar year, month, or day representation. */
export type DatePatternToken = 'YYYY' | 'YY' | 'MMMM' | 'MMM' | 'MM' | 'M' | 'DD' | 'D'

/** The calendar date component a token prints and reads. */
export type DatePatternComponent = 'year' | 'month' | 'day'

/** One position of a parsed date pattern: a date token or literal separator text. */
export type DatePatternSlot =
  | { readonly kind: 'token'; readonly token: DatePatternToken; readonly component: DatePatternComponent }
  | { readonly kind: 'literal'; readonly text: string }

/** A parsed calendar date pattern. */
export interface ParsedDatePattern {
  /** The pattern as written. */
  readonly source: string
  /** Every token and literal separator, in order. */
  readonly slots: readonly DatePatternSlot[]
  /** The year token present, if any. */
  readonly year?: 'YYYY' | 'YY'
  /** The month token present, if any. */
  readonly month?: 'MMMM' | 'MMM' | 'MM' | 'M'
  /** The day token present, if any. */
  readonly day?: 'DD' | 'D'
}

/** Calendar components parsed from formatted text using a date pattern. */
export interface ParsedDateParts {
  readonly year?: number
  readonly year2?: number
  readonly month?: number
  readonly day?: number
}

const MAX_DATE_PATTERN_LENGTH = 32
const SEPARATOR_CHAR = /^[/., -]$/
const FIXED_TOKENS = new Set<DatePatternToken>(['YYYY', 'YY', 'MM', 'DD'])
const TOKEN_ORDER: readonly DatePatternToken[] = ['YYYY', 'YY', 'MMMM', 'MMM', 'MM', 'M', 'DD', 'D']
const TOKEN_COMPONENT: Readonly<Record<DatePatternToken, DatePatternComponent>> = {
  YYYY: 'year',
  YY: 'year',
  MMMM: 'month',
  MMM: 'month',
  MM: 'month',
  M: 'month',
  DD: 'day',
  D: 'day',
}
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const MONTH_CACHE_LIMIT = 128

const monthNameCache = new Map<string, readonly string[]>()

function matchToken(pattern: string, offset: number): DatePatternToken | undefined {
  for (const token of TOKEN_ORDER) {
    if (pattern.startsWith(token, offset)) return token
  }
  return undefined
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
    return leap ? 29 : 28
  }
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31
}

/**
 * Parse a calendar date pattern into tokens and literal separators.
 *
 * Accepts tokens `YYYY`, `YY`, `MMMM`, `MMM`, `MM`, `M`, `DD`, `D` separated
 * by `/`, `-`, `.`, `,`, or space, with at most one year, month, and day token.
 * Adjacent tokens without a separator must both be fixed-width (`YYYY`, `YY`,
 * `MM`, `DD`).
 *
 * @throws {FormatConfigurationError} when the pattern is empty, too long, uses
 * unsupported characters or tokens, repeats a component, has leading or
 * trailing separators, or places a variable-width token directly next to
 * another token.
 */
export function parseDatePattern(pattern: string | ParsedDatePattern): ParsedDatePattern {
  if (typeof pattern !== 'string') return pattern
  if (pattern.length === 0 || pattern.length > MAX_DATE_PATTERN_LENGTH) {
    throw new FormatConfigurationError(
      `Date pattern ${JSON.stringify(pattern)} must be between 1 and ${MAX_DATE_PATTERN_LENGTH} characters.`,
    )
  }
  const slots: DatePatternSlot[] = []
  let year: 'YYYY' | 'YY' | undefined
  let month: 'MMMM' | 'MMM' | 'MM' | 'M' | undefined
  let day: 'DD' | 'D' | undefined
  let index = 0

  while (index < pattern.length) {
    const char = pattern[index]!
    if (SEPARATOR_CHAR.test(char)) {
      if (slots.length === 0) {
        throw new FormatConfigurationError(`Date pattern ${JSON.stringify(pattern)} cannot start with a separator.`)
      }
      let end = index + 1
      while (end < pattern.length && SEPARATOR_CHAR.test(pattern[end]!)) end++
      slots.push({ kind: 'literal', text: pattern.slice(index, end) })
      index = end
      continue
    }
    const token = matchToken(pattern, index)
    if (!token) {
      throw new FormatConfigurationError(
        `Date pattern ${JSON.stringify(pattern)} has an unsupported token at position ${index + 1}.`,
      )
    }
    const component = TOKEN_COMPONENT[token]
    if (
      (component === 'year' && year !== undefined) ||
      (component === 'month' && month !== undefined) ||
      (component === 'day' && day !== undefined)
    ) {
      throw new FormatConfigurationError(`Date pattern ${JSON.stringify(pattern)} repeats the ${component} component.`)
    }
    const previous = slots.at(-1)
    if (previous?.kind === 'token' && (!FIXED_TOKENS.has(previous.token) || !FIXED_TOKENS.has(token))) {
      throw new FormatConfigurationError(
        `Date pattern ${JSON.stringify(pattern)} needs a separator between ${previous.token} and ${token}.`,
      )
    }
    if (component === 'year') year = token as 'YYYY' | 'YY'
    else if (component === 'month') month = token as 'MMMM' | 'MMM' | 'MM' | 'M'
    else day = token as 'DD' | 'D'
    slots.push({ kind: 'token', token, component })
    index += token.length
  }

  if (slots.length === 0 || slots.at(-1)?.kind === 'literal') {
    throw new FormatConfigurationError(`Date pattern ${JSON.stringify(pattern)} cannot end with a separator.`)
  }

  return Object.freeze({
    source: pattern,
    slots: Object.freeze(slots),
    ...(year !== undefined && { year }),
    ...(month !== undefined && { month }),
    ...(day !== undefined && { day }),
  })
}

/** Whether a value is a valid calendar date pattern accepted by {@link parseDatePattern}. */
export function isValidDatePattern(pattern: unknown): pattern is string {
  if (typeof pattern !== 'string') return false
  try {
    parseDatePattern(pattern)
    return true
  } catch {
    return false
  }
}

/** Whether a value is a valid preprinted century (an integer multiple of 100 from 0 to 9900). */
export function isValidDateCentury(century: unknown): century is number {
  return (
    typeof century === 'number' && Number.isInteger(century) && century >= 0 && century <= 9900 && century % 100 === 0
  )
}

/** The twelve localized month names (January through December) in UTC for `locale` and `style`. */
export function monthNames(locale: string, style: 'long' | 'short'): readonly string[] {
  const key = `${locale}:${style}`
  const cached = monthNameCache.get(key)
  if (cached) return cached
  const format = new Intl.DateTimeFormat(locale, { month: style, timeZone: 'UTC' })
  const names = Object.freeze(
    Array.from({ length: 12 }, (_, index) => {
      const value = format.format(new Date(Date.UTC(2000, index, 1)))
      return style === 'short' && locale === 'en-GB' && value === 'Sep' ? 'Sept' : value
    }),
  )
  if (monthNameCache.size >= MONTH_CACHE_LIMIT) monthNameCache.clear()
  monthNameCache.set(key, names)
  return names
}

/**
 * Format an ISO calendar date (`YYYY-MM-DD`) using a date pattern and locale.
 *
 * @throws {FormatConfigurationError} for an invalid pattern or non-ISO calendar date.
 */
export function formatDatePattern(pattern: string | ParsedDatePattern, isoDate: string, locale = 'en-US'): string {
  const parsed = parseDatePattern(pattern)
  const match = ISO_DATE.exec(isoDate)
  if (!match) {
    throw new FormatConfigurationError(`Date ${JSON.stringify(isoDate)} is not an ISO calendar date (YYYY-MM-DD).`)
  }
  const [, yearStr, monthStr, dayStr] = match as unknown as [string, string, string, string]
  const year = Number(yearStr)
  const month = Number(monthStr)
  const day = Number(dayStr)
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    throw new FormatConfigurationError(`Date ${JSON.stringify(isoDate)} names an impossible calendar day.`)
  }
  return parsed.slots
    .map((slot) => {
      if (slot.kind === 'literal') return slot.text
      switch (slot.token) {
        case 'YYYY':
          return yearStr
        case 'YY':
          return yearStr.slice(2)
        case 'MMMM':
          return monthNames(locale, 'long')[month - 1]!
        case 'MMM':
          return monthNames(locale, 'short')[month - 1]!
        case 'MM':
          return monthStr
        case 'M':
          return String(month)
        case 'DD':
          return dayStr
        case 'D':
          return String(day)
      }
    })
    .join('')
}

function monthCandidates(locale: string, style: 'long' | 'short'): Array<{ folded: string; month: number }> {
  const names = monthNames(locale, style)
  const seen = new Map<string, number>()
  for (let index = 0; index < names.length; index++) {
    const month = index + 1
    const raw = names[index]!
    const variants = [raw]
    if (style === 'short') {
      const stripped = raw.replace(/\.$/, '')
      if (stripped !== raw) variants.push(stripped)
      if (locale === 'en-GB' && raw === 'Sept') variants.push('Sep')
    }
    for (const variant of variants) {
      const folded = variant.toLocaleLowerCase(locale)
      if (!seen.has(folded)) seen.set(folded, month)
    }
  }
  return [...seen.entries()]
    .map(([folded, month]) => ({ folded, month }))
    .sort((left, right) => right.folded.length - left.folded.length)
}

function matchLiteral(text: string, offset: number, literal: string): number | undefined {
  let cursor = offset
  for (let index = 0; index < literal.length; index++) {
    const expected = literal[index]!
    if (expected === ' ') {
      if (cursor >= text.length || !/\s/.test(text[cursor]!)) return undefined
      while (cursor < text.length && /\s/.test(text[cursor]!)) cursor++
      while (index + 1 < literal.length && literal[index + 1] === ' ') index++
    } else {
      if (text[cursor] !== expected) return undefined
      cursor++
    }
  }
  return cursor
}

function matchDigits(
  text: string,
  offset: number,
  min: number,
  max: number,
): { value: number; next: number } | undefined {
  let end = offset
  while (end < text.length && end - offset < max && text[end]! >= '0' && text[end]! <= '9') end++
  const length = end - offset
  if (length < min) return undefined
  return { value: Number(text.slice(offset, end)), next: end }
}

/**
 * Strictly parse formatted date text against a calendar date pattern in `locale`.
 * Returns the parsed calendar components, or `undefined` when the text does not
 * match the pattern or names an impossible day for its month.
 */
export function parseDatePatternText(
  pattern: string | ParsedDatePattern,
  raw: string,
  locale = 'en-US',
): ParsedDateParts | undefined {
  const parsed = parseDatePattern(pattern)
  const text = raw.trim()
  if (text.length === 0) return undefined

  let cursor = 0
  let year: number | undefined
  let year2: number | undefined
  let month: number | undefined
  let day: number | undefined

  for (let index = 0; index < parsed.slots.length; index++) {
    const slot = parsed.slots[index]!
    if (slot.kind === 'literal') {
      const next = matchLiteral(text, cursor, slot.text)
      if (next === undefined) return undefined
      cursor = next
      continue
    }
    const adjacent = parsed.slots[index - 1]?.kind === 'token' || parsed.slots[index + 1]?.kind === 'token'
    switch (slot.token) {
      case 'YYYY': {
        const match = matchDigits(text, cursor, 4, 4)
        if (!match) return undefined
        year = match.value
        cursor = match.next
        break
      }
      case 'YY': {
        const match = matchDigits(text, cursor, 2, 2)
        if (!match) return undefined
        year2 = match.value
        cursor = match.next
        break
      }
      case 'MM': {
        const match = matchDigits(text, cursor, adjacent ? 2 : 1, 2)
        if (!match || match.value < 1 || match.value > 12) return undefined
        month = match.value
        cursor = match.next
        break
      }
      case 'M': {
        const match = matchDigits(text, cursor, 1, 2)
        if (!match || match.value < 1 || match.value > 12) return undefined
        month = match.value
        cursor = match.next
        break
      }
      case 'DD': {
        const match = matchDigits(text, cursor, adjacent ? 2 : 1, 2)
        if (!match || match.value < 1 || match.value > 31) return undefined
        day = match.value
        cursor = match.next
        break
      }
      case 'D': {
        const match = matchDigits(text, cursor, 1, 2)
        if (!match || match.value < 1 || match.value > 31) return undefined
        day = match.value
        cursor = match.next
        break
      }
      case 'MMMM':
      case 'MMM': {
        const candidates = monthCandidates(locale, slot.token === 'MMMM' ? 'long' : 'short')
        const remaining = text.slice(cursor).toLocaleLowerCase(locale)
        const hit = candidates.find((candidate) => remaining.startsWith(candidate.folded))
        if (!hit) return undefined
        month = hit.month
        cursor += hit.folded.length
        break
      }
    }
  }

  if (cursor !== text.length) return undefined
  if (month !== undefined && day !== undefined && day > daysInMonth(year ?? 2000, month)) return undefined

  return {
    ...(year !== undefined && { year }),
    ...(year2 !== undefined && { year2 }),
    ...(month !== undefined && { month }),
    ...(day !== undefined && { day }),
  }
}
