import { describe, expect, test } from 'vitest'
import { form, FormValidationError } from '@/artifacts'

const definition = {
  kind: 'form',
  name: 'certification',
  version: '1.0.0',
  filledBy: 'member',
  parties: {
    member: { label: 'Member', min: 0 },
    official: { label: 'Official', min: 0, filledBy: 'official' },
    helper: { label: 'Helper', min: 0, filledBy: 'helper' },
  },
  fields: {
    name: { type: 'text' },
    helperPhone: { type: 'text', filledBy: 'helper' },
  },
  annexes: { stamp: { title: 'Stamp', filledBy: 'official' } },
} as const

const stamp = { name: 'a.pdf', mimeType: 'application/pdf', checksum: `sha256:${'a'.repeat(64)}` }
const member = { id: 'member-0', name: 'Ana Lopez' }
const official = { id: 'official-0', name: 'Jo Smith' }

const fillErrors = async (data: Record<string, unknown>, as: string[]) => {
  try {
    ;(await form.load(definition)).fill(data as never, { context: { as } })
    return []
  } catch (error) {
    if (!(error instanceof FormValidationError)) throw error
    return error.errors.map((each) => `${each.field}${each.cause ? `:${each.cause}` : ''}`)
  }
}

describe('a refusal', () => {
  test('names the cause: a role outside the fill, or a role with no party in the data', async () => {
    const draft = (await form.load(definition)).fill(
      { parties: { member }, fields: { helperPhone: '555' }, annexes: { stamp } } as never,
      { context: { as: ['member'], given: ['helper'] } },
    )
    expect(draft.getFillState().notApplicable.map((item) => `${item.key}:${item.cause}`)).toEqual([
      'helperPhone:absent',
      'stamp:scope',
    ])
    expect(draft.validate().errors.map((error) => `${error.field}:${error.cause}`)).toEqual([
      'fields.helperPhone:absent',
      'annexes.stamp:scope',
    ])
  })

  test('is not there for a value of a given role with its party in the data', async () => {
    const helper = { id: 'helper-0', name: 'Pat Hill' }
    const draft = (await form.load(definition)).fill(
      { parties: { member, helper }, fields: { helperPhone: '555' } } as never,
      { context: { as: ['member'], given: ['helper'] } },
    )
    expect(draft.getFillState().notApplicable).toEqual([])
  })
})

describe('a value of another role, in data with a value of the wrong type', () => {
  test('is reported with the type error, in the first step', async () => {
    expect(await fillErrors({ parties: { member }, fields: { name: 5 }, annexes: { stamp } }, ['member'])).toEqual([
      'annexes.stamp:scope',
      'fields.name',
    ])
    const parsed = (await form.load(definition)).safeParseData(
      { parties: { member }, fields: { name: 5 }, annexes: { stamp } },
      { context: { as: ['member'] } },
    )
    expect(parsed.errors?.map((error) => error.field)).toEqual(['annexes.stamp', 'fields.name'])
  })

  test('uses computed party requiredness even when there is a type error', async () => {
    const instance = await form.load({
      ...definition,
      defs: { needsHelper: { type: 'boolean', value: 'true' } },
      parties: { ...definition.parties, helper: { ...definition.parties.helper, required: 'needsHelper' } },
    })
    const result = instance.safeParseData(
      { parties: { member }, fields: { name: 5, helperPhone: '555' } },
      { context: { as: ['member', 'helper'] } },
    )
    expect(result.errors?.map(({ field, cause }) => ({ field, cause }))).toEqual([
      { field: 'fields.name', cause: undefined },
    ])
  })

  test('returns a validation result for a null payload', async () => {
    const instance = await form.load(definition)
    expect(instance.safeParseData(null as never)).toMatchObject({ success: false, errors: expect.any(Array) })
  })

  test('leaves the type error alone when the value belongs to the fill', async () => {
    expect(
      await fillErrors({ parties: { member, official }, fields: { name: 5 }, annexes: { stamp } }, [
        'member',
        'official',
      ]),
    ).toEqual(['fields.name'])
  })

  test('is reported with the type error when a draft is updated', async () => {
    const draft = (await form.load(definition)).fill({ parties: { member }, annexes: { stamp } } as never, {
      context: { as: ['member'] },
    })
    expect(() => draft.update({ fields: { name: 5 } } as never)).toThrow(FormValidationError)
    try {
      draft.update({ fields: { name: 5 } } as never)
    } catch (error) {
      expect((error as FormValidationError).errors.map((each) => each.field)).toEqual(['annexes.stamp', 'fields.name'])
    }
  })
})
