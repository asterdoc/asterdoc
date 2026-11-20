import { describe, expect, it } from 'vitest'
import { createMemoryResolver } from '@asterdoc/resolvers/memory'
import { form, validateLayers } from '@/index'

const resolver = createMemoryResolver({ contents: {} })

const artifact = (fields: Record<string, unknown>) => ({
  kind: 'form' as const,
  name: 'rows',
  version: '1.0.0',
  title: 'Rows',
  fields,
})

const rows = { type: 'list', label: 'Rows', minItems: 1, item: { type: 'text', label: 'Row', maxLength: 10 } }
const picks = { type: 'multiselect', label: 'Picks', min: 1, enum: [{ value: 'a' }, { value: 'b' }] }

describe('a list or multiselect with a least count and no required', () => {
  it('is accepted with no value at all, and refused when given empty', async () => {
    const loaded = await form.load(artifact({ rows }) as never)
    expect(loaded.fill({ fields: {} } as never).validate().errors).toEqual([])
    expect(loaded.safeFill({ fields: { rows: [] } } as never)).toEqual({
      success: false,
      error: expect.objectContaining({ message: expect.stringContaining('Must be at least 1') }),
    })
  })

  it('gets a warning from artifact validation that names the field and says to add required', async () => {
    const result = await validateLayers(artifact({ rows, picks }), { resolver })
    expect(result.issues).toBeUndefined()
    expect(result.warnings).toEqual([
      {
        message: expect.stringContaining('Field "fields.rows" has minItems: 1 and no required: an absent list passes'),
        path: ['fields', 'rows', 'required'],
        severity: 'warning',
        code: 'list-presence',
      },
      {
        message: expect.stringContaining(
          'Field "fields.picks" has min: 1 and no required: an absent multiselect passes',
        ),
        path: ['fields', 'picks', 'required'],
        severity: 'warning',
        code: 'list-presence',
      },
    ])
    expect(result.warnings?.[0]?.message).toContain('Add "required": true')
  })

  it('gets the warning inside a fieldset and inside a list row, and with required: false', async () => {
    const nested = {
      group: { type: 'fieldset', label: 'Group', fields: { rows: { ...rows, required: false } } },
      people: {
        type: 'list',
        label: 'People',
        required: true,
        minItems: 1,
        maxItems: 2,
        item: { type: 'fieldset', fields: { picks } },
      },
    }
    const result = await validateLayers(artifact(nested), { resolver })
    expect(result.warnings?.map((warning) => warning.path)).toEqual([
      ['fields', 'group', 'fields', 'rows', 'required'],
      ['fields', 'people', 'item', 'fields', 'picks', 'required'],
    ])
  })
})

describe('a list or multiselect whose least count needs no warning', () => {
  it('is required, or required under a condition', async () => {
    const fields = {
      isFollowToJoin: { type: 'boolean', label: 'Follow to join' },
      dependents: { ...rows, required: 'fields.isFollowToJoin == true' },
      rows: { ...rows, required: true },
      picks: { ...picks, required: true },
    }
    expect((await validateLayers(artifact(fields), { resolver })).warnings).toBeUndefined()
  })

  it('has no least count, or a least count of 0', async () => {
    const fields = {
      rows: { ...rows, minItems: 0 },
      plain: { ...rows, minItems: undefined },
      picks: { ...picks, min: 0 },
    }
    expect((await validateLayers(artifact(fields), { resolver })).warnings).toBeUndefined()
  })
})
