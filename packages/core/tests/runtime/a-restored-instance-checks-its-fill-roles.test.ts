import { describe, expect, test } from 'vitest'
import {
  bundle,
  checklist,
  form,
  runtimeBundleFromJSON,
  runtimeChecklistFromJSON,
  runtimeFormFromJSON,
} from '@/artifacts'

const definition = {
  kind: 'form',
  name: 'membership',
  version: '1.0.0',
  filledBy: 'member',
  parties: { member: { label: 'Member' }, official: { label: 'Official', min: 0, filledBy: 'official' } },
  fields: { dob: { type: 'date', required: true } },
} as const

const reviewed = () =>
  checklist({ name: 'review', items: [{ id: 'reviewed', title: 'Reviewed', status: { kind: 'boolean' } }] })

describe('a restored form', () => {
  test('refuses a fill role or a given role that the form does not have', async () => {
    const json = (await form.load(definition)).fill({} as never, { context: { as: ['member'] } }).toJSON()
    await expect(runtimeFormFromJSON({ ...json, context: { ...json.context, as: ['ghost'] } })).rejects.toThrow(
      'Unknown fill role "ghost": not a party role of this form. The party roles are: member, official.',
    )
    await expect(
      runtimeFormFromJSON({ ...json, context: { ...json.context, given: ['ghost'] } as never }),
    ).rejects.toThrow('Unknown given role "ghost"')
  })

  test('keeps the roles of the form', async () => {
    const json = (await form.load(definition))
      .fill({} as never, { context: { as: ['member'], given: ['official'] } })
      .toJSON()
    expect((await runtimeFormFromJSON(json)).context).toMatchObject({ as: ['member'], given: ['official'] })
  })
})

describe('a checklist', () => {
  test('refuses fill roles when filled and when restored', () => {
    const json = reviewed().fill({ reviewed: true }).toJSON()
    const refusal = 'as and given name the party roles of a form; a checklist has none.'
    expect(() => reviewed().fill({ reviewed: true }, { context: { as: ['member'] } })).toThrow(refusal)
    expect(() => runtimeChecklistFromJSON({ ...json, context: { ...json.context, as: ['member'] } })).toThrow(refusal)
  })

  test('restores with no roles', () => {
    const json = reviewed().fill({ reviewed: true }).toJSON()
    expect(runtimeChecklistFromJSON(json).context).toEqual(json.context)
  })
})

describe('a bundle', () => {
  test('refuses fill roles when prepared and when restored', async () => {
    const definition = bundle().name('packet').inline('review', reviewed()).build()
    const json = definition.prepare({ review: reviewed().fill({ reviewed: true }) }).toJSON()
    const refusal = 'as and given name the party roles of a form; a bundle has none.'
    expect(() => definition.prepare({}, { context: { as: ['member'] } })).toThrow(refusal)
    await expect(runtimeBundleFromJSON({ ...json, context: { ...json.context, as: ['member'] } })).rejects.toThrow(
      refusal,
    )
  })

  test('restores with no roles', async () => {
    const definition = bundle().name('packet').inline('review', reviewed()).build()
    const json = definition.prepare({ review: reviewed().fill({ reviewed: true }) }).toJSON()
    expect((await runtimeBundleFromJSON(json)).context).toEqual(json.context)
  })
})
