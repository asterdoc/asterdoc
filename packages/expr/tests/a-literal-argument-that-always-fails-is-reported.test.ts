import { describe, expect, it } from 'vitest'
import { check, createContext, createTypeEnv, evaluateExpression, T } from '../src'

const env = createTypeEnv({
  'fields.zip': T.string,
  'fields.rate': T.number,
  'fields.start': T.date,
  'fields.items': T.array(T.object),
  'fields.items.price': T.money,
  'fields.items.price.amount': T.number,
})
const data = { fields: { zip: '94110', rate: 1.25, start: '2026-01-01', items: [] } }
const context = createContext(data, { asOf: { date: '2026-12-21', datetime: '2026-12-21T00:00:00Z' } })
const evaluated = (source: string) => evaluateExpression(source, context)
const codes = (source: string) => check(source, env).diagnostics.map((diagnostic) => diagnostic.code)

describe('A literal argument the evaluator always refuses is reported when the expression is checked', () => {
  it.each([
    "matches(fields.zip, '^[0-9]+$')",
    "matches(fields.zip, '^(a|b)$')",
    "matches(fields.zip, '^[0-9]{1,5}$')",
    "matches(fields.zip, '^([0-9]){5}$')",
    "matches(fields.zip, '[')",
    "matches(fields.zip, '[0-9]{513}')",
    "dateDiff(fields.start, today(), 'weeks') > 1",
    'round(fields.rate, -1)',
    'round(fields.rate, 0.5)',
    'round(fields.rate, 1001)',
    'substring(fields.zip, 0.5)',
    'charAt(fields.zip, 1.5)',
    'weightedMod(fields.zip, [], 10)',
    'weightedMod(fields.zip, [3, 7, 1], 0)',
    'fields.rate / 0',
    "addDuration(fields.start, 'P1X')",
  ])('%s fails, and is reported', (source) => {
    const result = evaluated(source)
    expect(result.success).toBe(false)
    expect(!result.success && result.code).not.toBe('unknown-function')
    expect(codes(source)).toHaveLength(1)
  })

  it.each([
    "matches(fields.zip, '^[0-9]{5}$')",
    "dateDiff(fields.start, today(), 'months') > 1",
    'round(fields.rate, 1)',
    'substring(fields.zip, 0, 3)',
    'substring(fields.zip, -1)',
    'weightedMod(fields.zip, [3, 7, 1], 10)',
    'fields.rate / 2',
    'sum(fields.items.price.amount) + 1',
    'sum(fields.items.price).amount + 1',
    'coalesce(avg(fields.items.price).amount, 0) + 1',
  ])('%s evaluates, and is accepted', (source) => {
    expect(evaluated(source).success).toBe(true)
    expect(codes(source)).toEqual([])
  })
})

describe('A matches pattern can hold a fixed count on one character', () => {
  const matches = (value: string, pattern: string) => {
    const result = evaluateExpression(`matches(value, ${JSON.stringify(pattern)})`, createContext({ value }))
    return result.success ? result.value : result.code
  }

  it.each([
    ['94110', '^[0-9]{5}$', true],
    ['9411', '^[0-9]{5}$', false],
    ['94110-1234', '^[0-9]{5}-[0-9]{4}$', true],
    ['12-3456789', '^\\d{2}-\\d{7}$', true],
    ['aaa', '^a{3}$', true],
    ['a{3', 'a\\{3', true],
    ['x}', '^x}$', true],
    ['éé', '^.{2}$', true],
  ])('%s against %s is %s', (value, pattern, expected) => {
    expect(matches(value, pattern)).toEqual({ kind: 'boolean', value: expected })
  })

  it.each(['a{2,3}', 'a{2,}', '(ab){2}', 'a{2}?', 'a+', 'a|b', '(?:a)', '(a)\\1', `${'a{100}'.repeat(6)}`])(
    'refuses %s, whose work has no fixed bound',
    (pattern) => {
      expect(matches('aaaa', pattern)).toBe('limit-exceeded')
    },
  )

  it('stays fast on the longest text and counts', () => {
    const start = performance.now()
    expect(matches(`${'a'.repeat(9_999)}b`, `${'a{128}'.repeat(4)}`)).toEqual({ kind: 'boolean', value: true })
    expect(matches('a'.repeat(10_000), `${'a{127}'.repeat(4)}b`)).toEqual({ kind: 'boolean', value: false })
    expect(performance.now() - start).toBeLessThan(2_000)
  })
})
