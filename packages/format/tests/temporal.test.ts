import { describe, expect, it } from 'vitest'

import {
  FormatConfigurationError,
  createFormatter,
  formatDate,
  formatDatetime,
  formatDuration,
  formatTime,
  safeFormatValue,
} from '../src/index'

describe('@asterdoc/format temporal values', () => {
  it('formats the four temporal families through direct and dynamic operations', () => {
    const formatter = createFormatter({ locale: 'en-US' })
    expect(formatter.formatDate('2026-09-04')).toBe('Sep 4, 2026')
    expect(formatter.formatDatetime('2026-09-04T15:30:00Z')).toBe('Sep 4, 2026, 3:30 PM')
    expect(formatter.formatTime('15:30:00')).toBe('3:30 PM')
    expect(formatter.formatDuration('P1Y2M3DT4H5M6S')).toBe('1 year, 2 months, 3 days, 4 hours, 5 minutes, 6 seconds')
    expect(formatDate('2026-09-04')).toBe('Sep 4, 2026')
    expect(formatDatetime('2026-09-04T15:30:00Z')).toBe('Sep 4, 2026, 3:30 PM')
    expect(formatTime('15:30:00')).toBe('3:30 PM')
    expect(formatDuration('PT1.5S')).toBe('1.5 seconds')
    expect(safeFormatValue('date', '2026-09-04')).toMatchObject({ success: true, status: 'formatted' })
  })

  it('localizes temporal output in the initial locales', () => {
    const expected = [
      ['en-US', /^Sep 4, 2026$/, '3:30 PM', '1 year, 2 months'],
      ['en-GB', /^4 Sept? 2026$/, '15:30', '1 year, 2 months'],
      ['de-DE', /^4\. Sept\. 2026$/, '15:30', '1 Jahr und 2 Monate'],
      ['fr-FR', /^4 sept\. 2026$/, '15:30', '1 an et 2 mois'],
      ['es-ES', /^4 sept 2026$/, '15:30', '1 año y 2 meses'],
      ['ar-SA', /^٤ سبتمبر ٢٠٢٦$/, '٣:٣٠ م', '١ سنة و٢ شهران'],
    ] as const

    for (const [locale, date, time, duration] of expected) {
      const formatter = createFormatter({ locale })
      expect(formatter.formatDate('2026-09-04')).toMatch(date)
      expect(formatter.formatTime('15:30')).toBe(time)
      expect(formatter.formatDuration('P1Y2M')).toBe(duration)
    }
  })

  it('joins a short date and a time with a comma in every built-in language, whatever the runtime writes', () => {
    const joined = ['en-US', 'en-GB', 'de-DE', 'fr-FR', 'es-ES', 'ar-SA'].map((locale) =>
      createFormatter({ locale }).formatDatetime('2026-03-08T07:30:00Z'),
    )
    expect(joined).toEqual([
      'Mar 8, 2026, 7:30 AM',
      '8 Mar 2026, 7:30',
      '8. März 2026, 7:30',
      '8 mars 2026, 7:30',
      '8 mar 2026, 7:30',
      '٨ مارس ٢٠٢٦، ٧:٣٠ ص',
    ])
    expect(createFormatter().formatDatetime('2026-03-08T07:30:00Z', { dateStyle: 'medium', timeStyle: 'short' })).toBe(
      'Mar 8, 2026, 7:30 AM',
    )
  })

  it('keeps the word a locale writes between a long date and a time', () => {
    const long = { dateStyle: 'long', timeStyle: 'short' } as const
    expect(createFormatter().formatDatetime('2026-03-08T07:30:00Z', long)).toBe('March 8, 2026 at 7:30 AM')
    expect(createFormatter({ locale: 'ar-SA' }).formatDatetime('2026-03-08T07:30:00Z', long)).toBe(
      '٨ مارس ٢٠٢٦ في ٧:٣٠ ص',
    )
  })

  it('keeps calendar dates and local clock values stable while converting instants', () => {
    const formatter = createFormatter({ locale: 'en-US', timeZone: 'America/New_York' })

    expect(formatter.formatDate('2026-09-05')).toBe('Sep 5, 2026')
    expect(formatter.formatDate(new Date('2026-09-05T01:00:00Z'))).toBe('Sep 4, 2026')
    expect(formatter.formatDatetime('2026-09-05T01:00:00')).toBe('Sep 5, 2026, 1:00 AM')
    expect(formatter.formatDatetime('2026-09-05T01:00:00Z')).toBe('Sep 4, 2026, 9:00 PM')
    expect(formatter.formatDatetime('2026-09-05T01:00:00+03:00')).toBe('Sep 4, 2026, 6:00 PM')
  })

  it('keeps useful clock fields when precision is the only time option', () => {
    const formatter = createFormatter({ locale: 'en-US' })

    expect(formatter.formatTime('15:30:12.123', { fractionalSecondDigits: 3 })).toBe('3:30:12.123 PM')
    expect(formatter.formatDatetime('2026-09-04T15:30:12.123Z', { fractionalSecondDigits: 3 })).toBe(
      'Sep 4, 2026, 3:30:12.123 PM',
    )
    expect(formatter.safeFormatDatetime('2026-09-04T15:30:12Z', { dateStyle: 'short' })).toMatchObject({
      success: true,
      status: 'formatted',
    })
    expect(formatter.safeFormatDatetime('2026-09-04T15:30:12Z', { timeStyle: 'short' })).toMatchObject({
      success: true,
      status: 'formatted',
    })
  })

  it('supports explicit calendars and numbering systems independently', () => {
    const formatter = createFormatter({ locale: 'ar-SA', calendar: 'islamic-umalqura', numberingSystem: 'latn' })
    expect(formatter.formatDate('2026-09-04')).toMatch(/^2[23] ربيع الأول 1448 هـ$/)
    expect(formatter.formatTime('15:30')).toBe('3:30 م')
    expect(formatter.formatDate('2026-09-04', { calendar: 'gregory', numberingSystem: 'arab' })).toBe('٤ سبتمبر ٢٠٢٦')
  })

  it('supports early years and rejects malformed calendar values and offsets', () => {
    const formatter = createFormatter()
    expect(formatter.formatDate('0099-01-02')).toBe('Jan 2, 99')
    expect(formatter.safeFormatDate('2026-02-29')).toMatchObject({ success: false, status: 'invalid' })
    expect(formatter.safeFormatDatetime('2026-01-01T12:00:00+25:00')).toMatchObject({
      success: false,
      status: 'invalid',
    })
    expect(() => createFormatter({ calendar: 'not-a-calendar' })).toThrow(FormatConfigurationError)
    expect(formatter.safeFormatDate('2026-01-01', { calendar: 'not-a-calendar' })).toMatchObject({
      success: false,
      status: 'invalid',
      issues: [expect.objectContaining({ code: 'invalid_options' })],
    })
    expect(formatter.safeFormatTime('12:00', { fractionalSecondDigits: 4 })).toMatchObject({
      success: false,
      status: 'invalid',
      issues: [{ code: 'invalid_options' }],
    })
  })

  it('distinguishes missing and invalid temporal input and validates duration syntax', () => {
    const formatter = createFormatter()
    expect(formatter.safeFormatDate(undefined)).toMatchObject({ success: false, status: 'missing' })
    expect(formatter.safeFormatTime('25:00')).toMatchObject({ success: false, status: 'invalid' })
    expect(formatter.safeFormatDuration('P')).toMatchObject({ success: false, status: 'invalid' })
    expect(formatter.safeFormatDuration(`P${'9'.repeat(400)}Y`)).toMatchObject({ success: false, status: 'invalid' })
    expect(formatter.formatDuration('PT0S')).toBe('0 seconds')
    expect(formatter.formatDuration('PT1.234567S')).toBe('1.234567 seconds')
    expect(formatter.formatDuration('PT1.1234567896S')).toBe('1.12345679 seconds')
    expect(formatter.formatDuration('PT1.2S', { maximumFractionDigits: 0 })).toBe('1 second')
  })

  it('uses explicit message fallback without changing requested locale formatting', () => {
    const missing = createFormatter({ locale: 'fa-IR' }).safeFormatDuration('P1D')
    expect(missing).toMatchObject({ success: false, status: 'unsupported' })

    const fallback = createFormatter({ locale: 'fa-IR', unsupportedLocale: 'fallback', fallbackLocale: 'en-US' })
    expect(fallback.formatDuration('P2D')).toBe('۲ days')
  })

  it('caches temporal setup for repeated effective policies', () => {
    const OriginalDateTimeFormat = Intl.DateTimeFormat
    const OriginalPluralRules = Intl.PluralRules
    let dateTimeSetupCount = 0
    let pluralSetupCount = 0
    class CountingDateTimeFormat extends OriginalDateTimeFormat {
      constructor(locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
        dateTimeSetupCount += 1
        super(locales, options)
      }
    }
    class CountingPluralRules extends OriginalPluralRules {
      constructor(locales?: Intl.LocalesArgument, options?: Intl.PluralRulesOptions) {
        pluralSetupCount += 1
        super(locales, options)
      }
    }
    Intl.DateTimeFormat = CountingDateTimeFormat as typeof Intl.DateTimeFormat
    Intl.PluralRules = CountingPluralRules as typeof Intl.PluralRules
    try {
      const formatter = createFormatter({ locale: 'en-US', timeZone: 'America/New_York' })
      dateTimeSetupCount = 0
      pluralSetupCount = 0

      formatter.formatDate('2026-09-04')
      const dateSetupCount = dateTimeSetupCount
      formatter.formatDate('2026-09-04')
      expect(dateTimeSetupCount).toBe(dateSetupCount)

      formatter.formatDuration('P1D')
      const durationPluralSetupCount = pluralSetupCount
      formatter.formatDuration('P2D')
      expect(pluralSetupCount).toBe(durationPluralSetupCount)
    } finally {
      Intl.DateTimeFormat = OriginalDateTimeFormat
      Intl.PluralRules = OriginalPluralRules
    }
  })

  it('lists three duration components as each language writes them', () => {
    const lists = ['de-DE', 'es-ES', 'ar-SA'].map((locale) => createFormatter({ locale }).formatDuration('P1Y2M3D'))
    expect(lists).toEqual(['1 Jahr, 2 Monate und 3 Tage', '1 año, 2 meses y 3 días', '١ سنة، و٢ شهران، و٣ أيام'])
  })

  it('prints a duration whose plural form the locale spells out only as "other"', () => {
    expect(createFormatter({ locale: 'fr-FR' }).formatDuration('P1000000D')).toMatch(/^1\s000\s000 jours$/)
    expect(createFormatter({ locale: 'es-MX' }).formatDuration('P1000000D')).toBe('1,000,000 de días')
  })

  it('allows caller messages for runtime-supported locales and reports missing resources', () => {
    const missing = createFormatter({ locale: 'nl-NL' }).safeFormatDuration('P1D')
    expect(missing).toMatchObject({ success: false, status: 'unsupported' })

    const formatter = createFormatter({
      locale: 'nl-NL',
      messages: {
        'nl-NL': {
          'duration.day.one': '{value} dag',
          'duration.day.other': '{value} dagen',
        },
      },
    })
    expect(formatter.formatDuration('P2D')).toBe('2 dagen')
  })

  it('composes temporal overrides through the shared formatter contract', () => {
    const base = createFormatter()
    const custom = base.withOverrides({
      date: (value, options, context) => `[${context.delegate(value, options)}]`,
    })

    expect(custom.formatDate('2026-09-04')).toBe('[Sep 4, 2026]')
    expect(base.formatDate('2026-09-04')).toBe('Sep 4, 2026')
  })
})

describe('@asterdoc/format duration messages', () => {
  it('reads the messages of a locale that shares the language when the region has none', () => {
    expect(createFormatter({ locale: 'de-AT' }).formatDuration('P1D')).toBe('1 Tag')
    expect(createFormatter({ locale: 'fr-CA' }).formatDuration('P2D')).toBe('2 jours')
  })
})
