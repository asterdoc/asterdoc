import { describe, expect, it } from 'vitest'

import { createFormatter, missingLocaleWords, type FormatKind } from '../src/index'

const WORDED: FormatKind[] = [
  'boolean',
  'rating',
  'phone',
  'organization',
  'party',
  'duration',
  'identification',
  'signature',
]

describe('missingLocaleWords', () => {
  it('finds nothing missing in the built-in languages, in any region', () => {
    for (const locale of ['en-US', 'en-AU', 'de-AT', 'fr-CA', 'es-ES', 'es-MX', 'ar-EG'])
      for (const kind of WORDED) expect([locale, kind, missingLocaleWords(kind, locale)]).toEqual([locale, kind, []])
  })

  it('names every word a kind needs in a locale the package has no words for', () => {
    expect(missingLocaleWords('boolean', 'pt-BR')).toEqual(['boolean.true', 'boolean.false'])
    expect(missingLocaleWords('duration', 'ja-JP')).toContain('duration.day.other')
    for (const kind of WORDED) expect(missingLocaleWords(kind, 'ja-JP').length).toBeGreaterThan(0)
  })

  it('finds nothing missing for a kind that prints no words of its own', () => {
    for (const kind of ['money', 'date', 'address', 'person', 'enum'] as const)
      expect(missingLocaleWords(kind, 'ja-JP')).toEqual([])
  })

  it('counts words the caller supplies', () => {
    const messages = { 'ja-JP': { 'boolean.true': 'はい', 'boolean.false': 'いいえ' } }
    expect(missingLocaleWords('boolean', 'ja-JP', messages)).toEqual([])
    expect(createFormatter({ locale: 'ja-JP', messages }).formatBoolean(true)).toBe('はい')
    expect(createFormatter({ locale: 'ja-JP' }).safeFormatBoolean(true)).toMatchObject({ status: 'unsupported' })
  })
})
