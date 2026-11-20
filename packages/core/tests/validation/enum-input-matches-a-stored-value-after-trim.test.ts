import { describe, expect, it } from 'vitest'
import { form, FormValidationError } from '@/index'

const definition = (options: string[]) => ({
  kind: 'form' as const,
  name: 'states',
  version: '1.0.0',
  title: 'States',
  fields: {
    state: { type: 'enum' as const, label: 'State', enum: options.map((value) => ({ value })) },
    states: { type: 'multiselect' as const, label: 'States', enum: options.map((value) => ({ value })) },
    homes: {
      type: 'list' as const,
      label: 'Homes',
      maxItems: 2,
      item: {
        type: 'fieldset' as const,
        fields: { state: { type: 'enum' as const, label: 'State', enum: options.map((value) => ({ value })) } },
      },
    },
  },
})

const loadOf = (options: string[]) => form.load(definition(options) as never)
const refusal = (run: () => unknown): FormValidationError => {
  try {
    run()
  } catch (error) {
    if (error instanceof FormValidationError) return error
    throw error
  }
  throw new Error('Expected a refusal')
}

describe('an enum value that equals one stored value after trimming the spaces at its ends', () => {
  it('is accepted at fill and stored as the stored value, for an enum, a multiselect and an enum in a list row', async () => {
    const draft = (await loadOf([' TX', ' NY'])).fill({
      fields: { state: 'TX', states: ['NY ', ' TX'], homes: [{ state: 'NY' }] },
    } as never)
    expect(draft.validate().errors).toEqual([])
    expect(draft.givenFields).toEqual({ state: ' TX', states: [' NY', ' TX'], homes: [{ state: ' NY' }] })
  })

  it('is accepted at update and stored as the stored value', async () => {
    const draft = (await loadOf([' TX', ' NY']))
      .fill({ fields: {} } as never)
      .update({ fields: { state: 'NY' } } as never)
    expect(draft.givenFields).toEqual({ state: ' NY' })
  })
})

describe('an enum value that is refused', () => {
  it('matches two stored values after trimming, and the message quotes each value so the spaces show', async () => {
    const loaded = await loadOf([' TX', 'TX ', ' NY'])
    const error = refusal(() => loaded.fill({ fields: { state: 'TX' } } as never))
    expect(error.errors).toEqual([
      { field: 'fields.state', message: 'Must be one of: " TX", "TX ", " NY"', value: undefined },
    ])
  })

  it('matches no stored value, and the message quotes each value', async () => {
    const loaded = await loadOf([' TX', ' NY'])
    const error = refusal(() => loaded.fill({ fields: { state: 'CA' } } as never))
    expect(error.errors.map((issue) => issue.message)).toEqual(['Must be one of: " TX", " NY"'])
  })
})

describe('an enum value that matches a stored value exactly', () => {
  it('is kept as given, even when another stored value equals it after trimming', async () => {
    const draft = (await loadOf(['TX', ' TX'])).fill({ fields: { state: 'TX', states: [' TX'] } } as never)
    expect(draft.givenFields).toEqual({ state: 'TX', states: [' TX'] })
  })
})
