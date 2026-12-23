import { describe, expect, test } from 'vitest'
import { validate } from '@/index'

const withFields = (fields: Record<string, unknown>) => ({ kind: 'form', name: 'defaults', version: '1.0.0', fields })
const issues = (fields: Record<string, unknown>) => validate(withFields(fields)).issues ?? []

const refused: Array<[string, Record<string, unknown>, string]> = [
  ['a number above its max', { type: 'number', max: 10, default: 12 }, '10'],
  ['a text that does not match its pattern', { type: 'text', pattern: '^[A-Z]{3}$', default: 'ab' }, 'pattern'],
  ['a text longer than its maxLength', { type: 'text', maxLength: 3, default: 'abcd' }, '3'],
  ['a text that does not fill its mask', { type: 'text', mask: '##-#######', default: '123' }, 'fill the mask'],
  ['a date before its min', { type: 'date', min: '2026-01-01', default: '2025-12-31' }, '2026-01-01'],
  ['a day that is not in the calendar', { type: 'date', default: '2026-02-30' }, ''],
  ['an enum value that is no option', { type: 'enum', enum: [{ value: 'a' }], default: 'b' }, ''],
  ['a country code no list has', { type: 'country', default: 'XX' }, '"XX"'],
  ['an empty text on a required field', { type: 'text', required: true, default: '' }, 'an empty text is no value'],
  ['an empty text on a field that can be required', { type: 'text', required: '1 > 0', default: '' }, 'is no value'],
  ['a phone number of another plan', { type: 'phone', countryCode: '1', default: { number: '+447911123456' } }, '+44'],
]

const accepted: Array<[string, Record<string, unknown>]> = [
  ['a number inside its bounds', { type: 'number', max: 10, default: 10 }],
  ['a text that matches its pattern', { type: 'text', pattern: '^[A-Z]{3}$', default: 'ABC' }],
  ['a text that fills its mask', { type: 'text', mask: '##-#######', default: '123456789' }],
  ['a text written with the marks of its mask', { type: 'text', mask: '##-#######', default: '12-3456789' }],
  ['a date', { type: 'date', min: '2026-01-01', default: '2026-01-01' }],
  ['a checkbox left clear', { type: 'boolean', default: false }],
  ['a required field', { type: 'text', required: true, default: 'x' }],
  ['an empty text on an optional field', { type: 'text', default: '' }],
  ['an empty text on a field that is never required', { type: 'text', required: false, default: '' }],
]

describe('the default of a field', () => {
  test.each(refused)('is refused when it is %s, at any depth', (_, field, words) => {
    const places: Array<[Record<string, unknown>, string[]]> = [
      [{ top: field }, ['fields', 'top']],
      [{ group: { type: 'fieldset', fields: { inner: field } } }, ['fields', 'group', 'fields', 'inner']],
      [
        { rows: { type: 'list', item: { type: 'fieldset', fields: { cell: field } } } },
        ['fields', 'rows', 'item', 'fields', 'cell'],
      ],
    ]
    for (const [fields, path] of places) {
      const found = issues(fields)
      expect(found).toHaveLength(1)
      expect(found[0]?.path?.slice(0, path.length + 1)).toEqual([...path, 'default'])
      expect(found[0]?.message).toContain(words)
    }
  })

  test.each(accepted)('is taken when it is %s', (_, field) => {
    expect(issues({ top: field, group: { type: 'fieldset', fields: { inner: field } } })).toEqual([])
  })

  test('names the member that is wrong', () => {
    const [issue] = issues({ phone: { type: 'phone', countryCode: '1', default: { number: '+447911123456' } } })
    expect(issue?.path).toEqual(['fields', 'phone', 'default', 'number'])
    expect(issue?.message).toContain('The default of field "fields.phone" is a value the field refuses: ')
  })

  test('is not checked when the schema checks are off', () => {
    expect(
      validate(withFields({ top: { type: 'number', max: 1, default: 2 } }), { schema: false }).issues,
    ).toBeUndefined()
  })
})
