import { describe, expect, it } from 'vitest'
import { createFormatter } from '../src'
import { formatDateTimeText, withHourCycle } from '../src/temporal'

type Part = [type: Intl.DateTimeFormatPartTypes, value: string]

function printed(locale: string, options: Intl.DateTimeFormatOptions, parts: readonly Part[]): string {
  const host = {
    format: () => parts.map(([, value]) => value).join(''),
    formatToParts: () => parts.map(([type, value]) => ({ type, value })),
  } as unknown as Intl.DateTimeFormat
  return formatDateTimeText(host, new Date(0), locale, options)
}

const clock = (space: string, period: string): Part[] => [
  ['hour', '3'],
  ['literal', ':'],
  ['minute', '30'],
  ['literal', space],
  ['dayPeriod', period],
]

describe('the text of a date or time', () => {
  it.each([
    ['en-US', 'PM', 'PM'],
    ['en-GB', 'pm', 'pm'],
    ['es-ES', 'p.\u202fm.', 'p. m.'],
    ['es-ES', 'p.\u00a0m.', 'p. m.'],
    ['ar-SA', 'م', 'م'],
  ])('has a plain space before the day period in %s, whatever space the runtime has', (locale, period, shown) => {
    for (const space of [' ', '\u202f', '\u00a0'])
      expect(printed(locale, { hour: 'numeric', minute: '2-digit' }, clock(space, period))).toBe(`3:30 ${shown}`)
  })

  it('prints an afternoon time with a plain space on this runtime', () => {
    expect(createFormatter({ locale: 'en-US' }).formatTime('15:30')).toBe('3:30 PM')
    expect(createFormatter({ locale: 'en-US' }).formatDatetime('2026-09-04T15:30:00Z')).toBe('Sep 4, 2026, 3:30 PM')
  })

  it('puts a comma after a German weekday, whether or not the runtime does', () => {
    for (const joiner of [' ', ', '])
      expect(
        printed('de-DE', { weekday: 'short', day: 'numeric', month: 'short' }, [
          ['weekday', 'Do.'],
          ['literal', joiner],
          ['day', '5'],
          ['literal', '. '],
          ['month', 'März'],
        ]),
      ).toBe('Do., 5. März')
    expect(
      createFormatter({ locale: 'de-DE' }).formatDate('2026-03-05', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }),
    ).toBe('Do., 5. März 2026')
  })

  it('separates a German month and year with a slash, and a whole date with full stops', () => {
    const german = createFormatter({ locale: 'de-DE' })
    expect(german.formatDate('2026-03-05', { month: 'numeric', year: 'numeric' })).toBe('3/2026')
    expect(german.formatDate('2026-03-05', { day: 'numeric', month: 'numeric', year: 'numeric' })).toBe('5.3.2026')
  })

  it('shortens September to Sept in British English and to Sep in American English', () => {
    expect(createFormatter({ locale: 'en-GB' }).formatDate('2026-09-15')).toBe('15 Sept 2026')
    expect(createFormatter({ locale: 'en-US' }).formatDate('2026-09-15')).toBe('Sep 15, 2026')
  })

  it('writes a short Arabic weekday with its article', () => {
    const arabic = createFormatter({ locale: 'ar-SA' })
    expect(arabic.formatDate('2026-03-05', { weekday: 'short' })).toBe('الخميس')
    expect(arabic.formatDate('2026-03-05', { weekday: 'long' })).toBe('الخميس')
  })

  it('reads hour12 as an hour cycle, so midnight is 00 or 12 and never 24', () => {
    expect(withHourCycle({ hour: 'numeric', hour12: false }, 'en-US')).toEqual({ hour: 'numeric', hourCycle: 'h23' })
    expect(withHourCycle({ hour: 'numeric', hour12: true }, 'de-DE')).toEqual({ hour: 'numeric', hourCycle: 'h12' })
    expect(withHourCycle({ hour: 'numeric' }, 'en-US')).toEqual({ hour: 'numeric' })
    const american = createFormatter({ locale: 'en-US' })
    expect(american.formatTime('00:30', { hour12: false })).toBe('00:30')
    expect(american.formatTime('00:30', { hour12: true })).toBe('12:30 AM')
  })

  it('prints an hour and its time zone with a space between, in place of the h some runtimes add', () => {
    for (const joiner of [' ', 'h ', ' h '])
      expect(
        printed('es-ES', { hour: 'numeric', timeZoneName: 'short' }, [
          ['hour', '13'],
          ['literal', joiner],
          ['timeZoneName', 'UTC'],
        ]),
      ).toBe('13 UTC')
  })

  it('keeps the runtime text of a locale the package has no words for', () => {
    expect(printed('ja-JP', { hour: 'numeric', minute: '2-digit' }, clock('\u202f', 'PM'))).toBe('3:30\u202fPM')
  })
})
