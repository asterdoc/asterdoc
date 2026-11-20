import { describe, expect, it } from 'vitest'

import { createContext, evaluateExpression, parse, tokenize } from '../src/index'

function matchesValue(source: string, value: string): unknown {
  const result = evaluateExpression(source, createContext({ fields: { ein: value } }))
  if (!result.success) throw new Error(result.error)
  return result.value.kind === 'boolean' ? result.value.value : result.value.kind
}

describe('string literal escapes', () => {
  it('decodes every known escape', () => {
    expect(tokenize(String.raw`'a\nb\tc\rd'`)[0]!.value).toBe('a\nb\tc\rd')
    expect(tokenize(String.raw`'a\\b'`)[0]!.value).toBe('a\\b')
    expect(tokenize(String.raw`'it\'s'`)[0]!.value).toBe("it's")
    expect(tokenize(String.raw`"say \"hi\""`)[0]!.value).toBe('say "hi"')
  })

  it('refuses an unknown escape and says how to write it', () => {
    const source = String.raw`matches(fields.ein, '^\d\d$')`
    const result = parse(source)
    expect(result.ast).toBeNull()
    expect(result.errors).toHaveLength(1)
    const error = result.errors[0]!
    expect(error.code).toBe('syntax')
    expect(error.message).toContain(String.raw`Unknown escape \d`)
    expect(error.message).toContain(String.raw`write \\d`)
    expect(error.message).toContain('[0-9]')
    expect(error.span.start.offset).toBe(source.indexOf('\\'))
  })

  it('refuses other unknown escapes without the digit hint', () => {
    const result = parse(String.raw`'a\sb'`)
    expect(result.ast).toBeNull()
    expect(result.errors[0]!.message).toContain(String.raw`Unknown escape \s`)
    expect(result.errors[0]!.message).toContain(String.raw`write \\s`)
    expect(result.errors[0]!.message).not.toContain('[0-9]')
  })

  it('refuses a backslash at the end of a line', () => {
    const result = parse("'a\\\nb'")
    expect(result.ast).toBeNull()
    expect(result.errors[0]!.message).toContain('Unknown escape \\ at the end of a line')
  })

  it('keeps a backslash written as two for a digit pattern in matches()', () => {
    const source = String.raw`matches(fields.ein, '^\\d\\d-\\d\\d\\d\\d\\d\\d\\d$')`
    expect(tokenize(source).find((token) => token.type === 'string')!.value).toBe(String.raw`^\d\d-\d\d\d\d\d\d\d$`)
    expect(matchesValue(source, '12-3456789')).toBe(true)
    expect(matchesValue(source, 'dd-ddddddd')).toBe(false)
  })

  it('matches digits with the class [0-9]', () => {
    const source = `matches(fields.ein, '^[0-9][0-9]-[0-9][0-9][0-9][0-9][0-9][0-9][0-9]$')`
    expect(matchesValue(source, '12-3456789')).toBe(true)
    expect(matchesValue(source, 'dd-ddddddd')).toBe(false)
  })
})
