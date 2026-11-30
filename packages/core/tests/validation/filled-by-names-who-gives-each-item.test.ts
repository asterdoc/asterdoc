import { describe, expect, test } from 'vitest'
import { validate } from '@/validation/artifact'

const base = {
  kind: 'form',
  name: 'certification',
  version: '1.0.0',
  parties: {
    member: { label: 'Member' },
    official: { label: 'Official', filledBy: 'official' },
  },
}

const messages = (artifact: unknown): string[] => {
  const result = validate(artifact) as { issues?: ReadonlyArray<{ message: string }> }
  return (result.issues ?? []).map((issue) => issue.message)
}

describe('filledBy on a form', () => {
  test('a form with a root owner and one field of another role is valid', () => {
    expect(
      messages({
        ...base,
        filledBy: 'member',
        fields: {
          dob: { type: 'date' },
          title: { type: 'text', filledBy: 'official' },
          office: { type: 'fieldset', filledBy: ['member', 'official'], fields: { city: { type: 'text' } } },
          rows: { type: 'list', item: { type: 'fieldset', fields: { note: { type: 'text', filledBy: 'official' } } } },
        },
      }),
    ).toEqual([])
  })

  test('a form with no filledBy at all is valid', () => {
    expect(messages({ ...base, parties: { member: { label: 'Member' } }, fields: { dob: { type: 'date' } } })).toEqual(
      [],
    )
  })

  test('a role that the form does not declare is refused, with the role', () => {
    expect(messages({ ...base, filledBy: 'member', fields: { title: { type: 'text', filledBy: 'clerk' } } })).toEqual([
      'filledBy names "clerk", which is not a party role of this form',
    ])
  })

  test('a field with no owner is refused when another item states one', () => {
    const found = messages({
      ...base,
      parties: { member: { label: 'Member', filledBy: 'member' }, official: base.parties.official },
      fields: { dob: { type: 'date' }, title: { type: 'text', filledBy: 'official' } },
    })
    expect(found).toHaveLength(1)
    expect(found[0]).toContain('This field has no filledBy')
  })

  test('a party role with no owner is refused when the form states none', () => {
    const found = messages({
      ...base,
      parties: { member: { label: 'Member' }, official: base.parties.official },
      fields: { title: { type: 'text', filledBy: 'official' } },
    })
    expect(found).toHaveLength(1)
    expect(found[0]).toContain('This party role has no filledBy')
  })

  test('a list of roles that names one role twice is refused', () => {
    expect(
      messages({
        ...base,
        filledBy: 'member',
        fields: { title: { type: 'text', filledBy: ['official', 'official'] } },
      }),
    ).not.toEqual([])
  })

  test('a test case that fills for an unknown role is refused', () => {
    expect(
      messages({
        ...base,
        filledBy: 'member',
        fields: { dob: { type: 'date' } },
        tests: [{ name: 'for a clerk', input: {}, context: { as: ['clerk'] }, expect: { valid: true } }],
      }),
    ).toEqual(['Test "for a clerk" fills for "clerk", which is not a party role of this form'])
  })
})
