import { describe, expect, it } from 'vitest'
import {
  FormatConfigurationError,
  formatDatePattern,
  isValidDateCentury,
  isValidDatePattern,
  monthNames,
  parseDatePattern,
  parseDatePatternText,
} from '../src'

describe('date pattern parsing and validation', () => {
  it.each([
    'MM/DD/YYYY',
    'DD/MM/YYYY',
    'YYYY-MM-DD',
    'DD.MM.YYYY',
    'MMMM D, YYYY',
    'MMM D, YYYY',
    'D MMMM YYYY',
    'D. MMMM YYYY',
    'MMMM D',
    'MMM D',
    'MM/DD',
    'MM/DD/YY',
    'YY',
    'YYYY',
    'MMMM',
    'MMM',
    'MM',
    'M',
    'DD',
    'D',
    'MMDDYYYY',
    'YYYYMMDD',
    'MMDDYY',
    'MMYY',
    'MMDD',
  ])('accepts valid pattern %s', (pattern) => {
    expect(isValidDatePattern(pattern)).toBe(true)
    expect(parseDatePattern(pattern).source).toBe(pattern)
  })

  it.each([
    '',
    ' ',
    'mm/dd/yyyy',
    'MM/DD/YYY',
    'Y',
    'YYY',
    'YYYYY',
    'YYYYYY',
    'MMMMM',
    'DDD',
    'YYYY-YYYY',
    'YYYY-YY',
    'MM/MM/YYYY',
    'DD/DD',
    'MD',
    'DM',
    'MMMMD',
    'DMMMM',
    'YYYYM',
    'MYYYY',
    'MMD',
    'DDM',
    'MM/',
    '/MM',
    ' MM ',
    'HH:mm',
    'YYYY-MM-DD HH:mm',
    'MM_DD',
    'D.',
    'MM/DD/YYYY'.repeat(4),
  ])('refuses invalid pattern %s', (pattern) => {
    expect(isValidDatePattern(pattern)).toBe(false)
    expect(() => parseDatePattern(pattern)).toThrow(FormatConfigurationError)
  })

  it('validates century values', () => {
    for (const valid of [0, 1900, 2000, 2100, 9900]) expect(isValidDateCentury(valid)).toBe(true)
    for (const invalid of [-100, 1950, 2027, 20.5, 10000, '2000', null, undefined]) {
      expect(isValidDateCentury(invalid)).toBe(false)
    }
  })
})

describe('formatting and parsing date patterns', () => {
  it.each([
    ['MM/DD/YYYY', '2027-03-18', 'en-US', '03/18/2027'],
    ['DD/MM/YYYY', '2027-03-18', 'en-US', '18/03/2027'],
    ['YYYY-MM-DD', '2027-03-18', 'en-US', '2027-03-18'],
    ['MMMM D, YYYY', '2027-03-18', 'en-US', 'March 18, 2027'],
    ['MMM D, YYYY', '2027-03-05', 'en-US', 'Mar 5, 2027'],
    ['MMMM D', '2027-03-18', 'en-US', 'March 18'],
    ['MMMM D', '2027-03-03', 'en-US', 'March 3'],
    ['MMM D', '2027-09-05', 'en-GB', 'Sept 5'],
    ['D. MMMM YYYY', '2027-03-18', 'de-DE', '18. März 2027'],
    ['YY', '2027-03-18', 'en-US', '27'],
    ['YY', '2005-03-18', 'en-US', '05'],
    ['YYYY', '2027-03-18', 'en-US', '2027'],
    ['MMMM', '2027-03-18', 'en-US', 'March'],
    ['MMM', '2027-03-18', 'en-US', 'Mar'],
    ['MM', '2027-03-18', 'en-US', '03'],
    ['M', '2027-03-18', 'en-US', '3'],
    ['DD', '2027-03-05', 'en-US', '05'],
    ['D', '2027-03-05', 'en-US', '5'],
    ['MMDDYYYY', '2027-03-18', 'en-US', '03182027'],
    ['YYYYMMDD', '2027-03-18', 'en-US', '20270318'],
    ['MMDDYY', '2027-03-18', 'en-US', '031827'],
  ] as const)('formats %s (%s, %s) as %s', (pattern, iso, locale, expected) => {
    expect(formatDatePattern(pattern, iso, locale)).toBe(expected)
  })

  it('parses formatted text back into calendar components', () => {
    expect(parseDatePatternText('MM/DD/YYYY', '03/18/2027')).toEqual({ year: 2027, month: 3, day: 18 })
    expect(parseDatePatternText('MMMM D', 'March 18')).toEqual({ month: 3, day: 18 })
    expect(parseDatePatternText('MMMM D', 'MARCH 18')).toEqual({ month: 3, day: 18 })
    expect(parseDatePatternText('YY', '27')).toEqual({ year2: 27 })
    expect(parseDatePatternText('YY', '05')).toEqual({ year2: 5 })
    expect(parseDatePatternText('YYYY', '2027')).toEqual({ year: 2027 })
    expect(parseDatePatternText('MMDDYYYY', '03182027')).toEqual({ year: 2027, month: 3, day: 18 })
    expect(parseDatePatternText('MMDDYY', '031827')).toEqual({ year2: 27, month: 3, day: 18 })
    expect(parseDatePatternText('D. MMMM YYYY', '18. März 2027', 'de-DE')).toEqual({ year: 2027, month: 3, day: 18 })
    expect(parseDatePatternText('MMM D', 'Sept 5', 'en-GB')).toEqual({ month: 9, day: 5 })
    expect(parseDatePatternText('MMM D', 'Sep 5', 'en-GB')).toEqual({ month: 9, day: 5 })
    expect(parseDatePatternText('MMMM D', 'February 29')).toEqual({ month: 2, day: 29 })
  })

  it('rejects mismatched or impossible date text', () => {
    expect(parseDatePatternText('MM/DD/YYYY', 'Jun 5, 2021')).toBeUndefined()
    expect(parseDatePatternText('MM/DD/YYYY', '02/30/2021')).toBeUndefined()
    expect(parseDatePatternText('MMMM D', 'February 30')).toBeUndefined()
    expect(parseDatePatternText('YY', '2027')).toBeUndefined()
    expect(parseDatePatternText('YYYY', '27')).toBeUndefined()
    expect(parseDatePatternText('MMDDYYYY', '3182027')).toBeUndefined()
    expect(parseDatePatternText('MMMM D', 'March 18, 2027')).toBeUndefined()
  })

  it('returns twelve localized month names', () => {
    expect(monthNames('en-US', 'long')).toHaveLength(12)
    expect(monthNames('en-US', 'long')[2]).toBe('March')
    expect(monthNames('en-GB', 'short')[8]).toBe('Sept')
  })
})
