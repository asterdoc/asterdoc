import { describe, expect, test } from 'vitest'
import { form } from '@/artifacts'

const definition = {
  kind: 'form',
  name: 'certification',
  version: '1.0.0',
  filledBy: 'member',
  parties: {
    member: { label: 'Member' },
    official: { label: 'Official', filledBy: 'official' },
    helper: { label: 'Helper', min: 0, filledBy: 'helper' },
    subject: { label: 'Subject' },
  },
  fields: {
    dob: { type: 'date', required: true },
    title: { type: 'text', required: true, filledBy: 'official' },
    helperPhone: { type: 'text', required: true, filledBy: 'helper' },
    remarks: { type: 'text', filledBy: ['member', 'official'] },
  },
} as const

const member = { id: 'member-0', name: 'Ana Lopez' }
const subject = { id: 'subject-0', name: 'Sam Roe' }
const official = { id: 'official-0', name: 'Jo Smith' }
const helper = { id: 'helper-0', name: 'Pat Hill' }

const errorsOf = async (data: Record<string, unknown>, as?: string[]) => {
  const instance = await form.load(definition)
  const draft = instance.fill(data as never, as ? { context: { as } } : undefined)
  return draft.validate().errors.map((error) => `${error.field}: ${error.message}`)
}

describe('a fill that names its roles', () => {
  test('is valid with only the parts of those roles', async () => {
    expect(await errorsOf({ parties: { member, subject }, fields: { dob: '1999-04-02' } }, ['member'])).toEqual([])
  })

  test('refuses a value in a field of another role, and names both roles', async () => {
    const errors = await errorsOf({ parties: { member, subject }, fields: { dob: '1999-04-02', title: 'Chief' } }, [
      'member',
    ])
    expect(errors).toEqual([
      'fields.title: This field belongs to Official (official), and this fill is for Member (member). Remove the value, or fill for official too.',
    ])
  })

  test('refuses the party of another role', async () => {
    const errors = await errorsOf({ parties: { member, subject, official }, fields: { dob: '1999-04-02' } }, ['member'])
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('parties.official: This party belongs to Official (official)')
  })

  test('takes a party that another role gives', async () => {
    const errors = await errorsOf({ parties: { subject }, fields: { title: 'Chief' } }, ['official'])
    expect(errors.some((error) => error.startsWith('parties.subject'))).toBe(true)
    expect(await errorsOf({ parties: { official }, fields: { title: 'Chief' } }, ['official'])).toEqual([])
  })

  test('takes a shared field from each of its roles', async () => {
    expect(
      await errorsOf({ parties: { member, subject }, fields: { dob: '1999-04-02', remarks: 'None' } }, ['member']),
    ).toEqual([])
    expect(
      await errorsOf({ parties: { official }, fields: { title: 'Chief', remarks: 'None' } }, ['official']),
    ).toEqual([])
  })

  test('refuses a role that the form does not have', async () => {
    const instance = await form.load(definition)
    expect(() => instance.fill({} as never, { context: { as: ['clerk'] } })).toThrow(
      'Unknown fill role "clerk": not a party role of this form. The party roles are: member, official, helper, subject.',
    )
  })

  test('does not offer the items of another role as open items', async () => {
    const instance = await form.load(definition)
    const state = instance.fill({} as never, { context: { as: ['member'] } }).getFillState({ includeOptional: true })
    expect(state.candidates.map((target) => target.key).sort()).toEqual(['dob', 'member', 'remarks', 'subject'])
  })
})

describe('a fill that names no roles', () => {
  test('takes each part, and demands the part of each role the form always has', async () => {
    const errors = await errorsOf({ parties: { member, subject }, fields: { dob: '1999-04-02' } })
    expect(errors.some((error) => error.startsWith('fields.title'))).toBe(true)
    expect(errors.some((error) => error.startsWith('parties.official'))).toBe(true)
    expect(
      await errorsOf({ parties: { member, subject, official }, fields: { dob: '1999-04-02', title: 'Chief' } }),
    ).toEqual([])
  })

  test('demands the items of a role that may not exist only when its party is in the data', async () => {
    const whole = { parties: { member, subject, official, helper }, fields: { dob: '1999-04-02', title: 'Chief' } }
    const errors = await errorsOf(whole)
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('fields.helperPhone')
  })

  test('refuses a value of a role that may not exist when the data has no such party', async () => {
    const errors = await errorsOf({
      parties: { member, subject, official },
      fields: { dob: '1999-04-02', title: 'Chief', helperPhone: '555' },
    })
    expect(errors).toEqual([
      'fields.helperPhone: This field belongs to Helper (helper), and the data has no such party. Add the party, or remove the value.',
    ])
  })
})

describe('a form with no filledBy', () => {
  test('is filled as before, with or without roles', async () => {
    const plain = await form.load({
      kind: 'form',
      name: 'plain',
      version: '1.0.0',
      parties: { member: { label: 'Member' }, official: { label: 'Official', min: 0 } },
      fields: { title: { type: 'text' } },
    })
    const draft = plain.fill({ parties: { member }, fields: { title: 'Chief' } } as never, {
      context: { as: ['member'] },
    })
    expect(draft.validate().errors).toEqual([])
  })
})

describe('a field whose owner differs from the fieldset or list above it', () => {
  const nested = {
    kind: 'form',
    name: 'nested',
    version: '1.0.0',
    filledBy: 'member',
    parties: { member: { label: 'Member', min: 0 }, official: { label: 'Official', min: 0, filledBy: 'official' } },
    fields: {
      office: {
        type: 'fieldset',
        fields: { city: { type: 'text' }, stamp: { type: 'text', filledBy: 'official' } },
      },
      rows: {
        type: 'list',
        item: { type: 'fieldset', fields: { note: { type: 'text' }, mark: { type: 'text', filledBy: 'official' } } },
      },
    },
  } as const
  const official = { id: 'official-0', name: 'Jo Smith' }
  const errors = async (fields: Record<string, unknown>, as: string[]) => {
    const draft = (await form.load(nested)).fill({ parties: { official }, fields } as never, { context: { as } })
    return draft.validate().errors.map((error) => error.field)
  }

  test('takes the value of the child from the role of the child', async () => {
    expect(await errors({ office: { stamp: 'Seen' }, rows: [{ mark: 'x' }] }, ['official'])).toEqual([])
  })

  test('refuses only the sibling that belongs to the other role', async () => {
    expect(
      await errors({ office: { stamp: 'Seen', city: 'Ohio' }, rows: [{ mark: 'x', note: 'n' }] }, ['official']),
    ).toEqual(['fields.office.city', 'fields.rows[0].note'])
  })

  test('refuses the whole fieldset once when each value in it belongs to the other role', async () => {
    expect(await errors({ office: { city: 'Ohio' } }, ['official'])).toEqual(['fields.office'])
  })
})

describe('a form with no filledBy and a role that needs two parties when it has one', () => {
  test('still refuses one party of that role', async () => {
    const pair = await form.load({
      kind: 'form',
      name: 'pair',
      version: '1.0.0',
      parties: { witness: { label: 'Witness', min: 2, max: 3, required: false } },
      fields: { note: { type: 'text' } },
    })
    const draft = pair.fill({ parties: { witness: [{ id: 'witness-0', name: 'A B' }] } } as never)
    expect(draft.validate().errors.map((error) => error.message)).toEqual([
      'Role "witness" requires at least 2 party(ies), but only 1 provided',
    ])
  })
})
