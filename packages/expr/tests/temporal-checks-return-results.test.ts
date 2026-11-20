import { describe, expect, it } from 'vitest'
import {
  datetimeEpoch,
  isCanonicalDate,
  isCanonicalDatetime,
  isDateDuration,
  validateDate,
  validateDateDuration,
  validateDatetime,
} from '../src/eval/temporal'
import { EvaluationError } from '../src/eval/errors'
import { buildRegistry, createContext, evaluateExpression, T, Values, type FnSignature } from '../src/index'

describe('temporal checks return results', () => {
  it('accepts canonical values', () => {
    expect(isCanonicalDate('2026-02-28')).toBe(true)
    expect(isCanonicalDatetime('2026-02-28T10:00:00+02:00')).toBe(true)
    expect(isDateDuration('P1Y2M')).toBe(true)
    expect(datetimeEpoch('2026-02-28T10:00:00+02:00')).toBe(Date.parse('2026-02-28T08:00:00Z'))
  })

  it('refuses non-canonical values without throwing', () => {
    expect(isCanonicalDate('2026-02-30')).toBe(false)
    expect(isCanonicalDate('not a date')).toBe(false)
    expect(isCanonicalDatetime('2026-02-30T10:00Z')).toBe(false)
    expect(isCanonicalDatetime('2026-02-28T24:00Z')).toBe(false)
    expect(isCanonicalDatetime('2026-02-28T10:00')).toBe(false)
    expect(isDateDuration('P')).toBe(false)
    expect(isDateDuration('1Y')).toBe(false)
    expect(datetimeEpoch('Smith')).toBeUndefined()
    expect(datetimeEpoch('2026-02-30T10:00Z')).toBeUndefined()
  })

  it('refuses a leap second, an offset above 23:59 and a four-digit fraction', () => {
    expect(isCanonicalDatetime('2026-06-30T23:59:60Z')).toBe(false)
    expect(isCanonicalDatetime('2026-06-30T10:00:00+24:00')).toBe(false)
    expect(isCanonicalDatetime('2026-06-30T10:00:00+23:60')).toBe(false)
    expect(isCanonicalDatetime('2026-06-30T10:00:00.1234Z')).toBe(false)
    expect(isCanonicalDatetime('2026-06-30T23:59:59.123+23:59')).toBe(true)
    expect(datetimeEpoch('2026-06-30T23:59:60Z')).toBeUndefined()
    expect(() => validateDatetime('2026-06-30T23:59:60Z')).toThrow(/Invalid datetime/)
    expect(() => validateDatetime('2026-06-30T10:00:00.1234Z')).toThrow(/Expected a canonical datetime/)
  })

  it('validators still throw a type error for a non-canonical value', () => {
    expect(() => validateDate('2026-02-30')).toThrow(EvaluationError)
    expect(() => validateDatetime('2026-02-30T10:00Z')).toThrow(/Invalid datetime/)
    expect(() => validateDatetime('Smith')).toThrow(/Expected a canonical datetime/)
    expect(() => validateDateDuration('P')).toThrow(/Invalid duration/)
    expect(validateDatetime('2026-02-28T10:00Z')).toBe('2026-02-28T10:00Z')
  })
})

describe('temporal parameters of a function', () => {
  const signature = (name: string, type: (typeof T)['date']): FnSignature =>
    ({
      name,
      category: 'date',
      params: [{ name: 'value', type }],
      returns: { kind: 'fixed', type: T.boolean },
      deterministic: true,
    }) as FnSignature
  const registry = buildRegistry([
    signature('takesDate', T.date),
    signature('takesDatetime', T.datetime),
    signature('takesDuration', T.duration),
  ])
  const accept = () => Values.boolean(true)
  const outcome = (source: string) => {
    const result = evaluateExpression(
      source,
      createContext(
        {},
        { registry, hostFunctions: { takesDate: accept, takesDatetime: accept, takesDuration: accept } },
      ),
    )
    return result.success ? 'accepted' : result.code
  }

  it('accept canonical strings', () => {
    expect(outcome('takesDate("2026-02-28")')).toBe('accepted')
    expect(outcome('takesDatetime("2026-02-28T10:00:00Z")')).toBe('accepted')
    expect(outcome('takesDuration("P1M")')).toBe('accepted')
  })

  it('refuse a bad string with a type error', () => {
    expect(outcome('takesDate("2026-02-30")')).toBe('type-error')
    expect(outcome('takesDatetime("2026-06-30T23:59:60Z")')).toBe('type-error')
    expect(outcome('takesDuration("P")')).toBe('type-error')
  })
})
