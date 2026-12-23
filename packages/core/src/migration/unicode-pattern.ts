const QUANTIFIER = /^\{\d+(?:,\d*)?\}/
const PROPERTY = /^\\[pP]\{[^}]*\}/
const CODE_POINT = /^\\u\{[\dA-Fa-f]+\}/
const KEPT_ESCAPE = /^\\(?:x[\dA-Fa-f]{2}|u[\dA-Fa-f]{4}|c[A-Za-z]|[\^$\\.*+?()[\]{}|/dDsSwWbtnvfr\d])/
const CONTROL_IN_CLASS = /^\\c[\d_]/
const CHARACTER_SET = /^\\(?:[dDsSwW]$|[pP]\{)/

function compilesAsUnicode(pattern: string): boolean {
  try {
    new RegExp(pattern, 'u')
    return true
  } catch {
    return false
  }
}

/**
 * Rewrites a pattern that was read without the `u` flag so that it has the
 * same meaning with it: an escape that is not needed goes, a bracket or a dash
 * that stands for itself gets one. A pattern that already compiles with the
 * flag stays as it is. A form with no equal comes back as it was written, and
 * does not compile.
 */
export function asUnicodePattern(pattern: string): string {
  if (compilesAsUnicode(pattern)) return pattern
  const hasNamedGroup = /\(\?<[^=!]/.test(pattern)
  let at = 0

  const take = (length: number): string => {
    const taken = pattern.slice(at, at + length)
    at += length
    return taken
  }

  const takeEscape = (keepsItself: string): string => {
    const rest = pattern.slice(at)
    if (rest.startsWith('\\c') && !KEPT_ESCAPE.test(rest)) return `\\${take(1)}`
    const named = CODE_POINT.exec(rest) ?? PROPERTY.exec(rest)
    if (named && compilesAsUnicode(named[0])) return take(named[0].length)
    const kept = KEPT_ESCAPE.exec(rest)
    if (kept) return take(kept[0].length)
    const escaped = take(2)
    return keepsItself.includes(escaped.charAt(1)) ? escaped : escaped.slice(1)
  }

  const takeClassMember = (): string => {
    if (CONTROL_IN_CLASS.test(pattern.slice(at))) return take(3)
    return pattern[at] === '\\' ? takeEscape('-') : take(1)
  }

  const takeClass = (): string => {
    let written = take(pattern[at + 1] === '^' ? 2 : 1)
    const start = at
    while (at < pattern.length && pattern[at] !== ']') {
      const isFirst = at === start
      const member = takeClassMember()
      if (pattern[at] === '-' && at + 1 < pattern.length && pattern[at + 1] !== ']') {
        take(1)
        const end = takeClassMember()
        written += member + (CHARACTER_SET.test(member) || CHARACTER_SET.test(end) ? '\\-' : '-') + end
      } else {
        written += member === '-' && !isFirst && pattern[at] !== ']' ? '\\-' : member
      }
    }
    return written + take(1)
  }

  const takeBrace = (): string => {
    const quantifier = QUANTIFIER.exec(pattern.slice(at))
    return quantifier ? take(quantifier[0].length) : `\\${take(1)}`
  }

  let written = ''
  while (at < pattern.length) {
    const next = pattern[at]
    if (next === '\\') written += takeEscape(hasNamedGroup ? 'Bk' : 'B')
    else if (next === '[') written += takeClass()
    else if (next === '{') written += takeBrace()
    else if (next === '}' || next === ']') written += `\\${take(1)}`
    else written += take(1)
  }
  return written
}
