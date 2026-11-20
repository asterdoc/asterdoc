import { describe, expect, it } from 'vitest'
import { validate } from '@/index'

const artifact = (bindings: Record<string, string>) => ({
  kind: 'form' as const,
  name: 'attachment',
  version: '1.0.0',
  title: 'Attachment',
  fields: { unitType: { type: 'enum' as const, label: 'Unit type', enum: [{ value: 'apt' }, { value: 'ste' }] } },
  defs: {
    unitType: { type: 'string' as const, value: 'fields.unitType' },
    unitIsSte: { type: 'boolean' as const, value: "fields.unitType == 'ste'" },
    phone: { type: 'string' as const, value: "'215-485-2665'" },
  },
  layers: { pdf: { kind: 'file' as const, mimeType: 'application/pdf', path: 'form.pdf', bindings } },
})

describe('a PDF binding that tests an option of a def', () => {
  it('is refused, with a message that names the binding and says to bind a boolean def', () => {
    const issues = validate(artifact({ box: 'defs.unitType:ste' })).issues
    expect(issues).toEqual([expect.objectContaining({ path: ['layers', 'pdf', 'bindings', 'box'] })])
    expect(issues?.[0]?.message).toContain(
      'Binding "defs.unitType:ste" tests the option "ste" of the computed value defs.unitType, and a box bound so never prints',
    )
    expect(issues?.[0]?.message).toContain('Bind the box to a boolean def instead')
  })
})

describe('a PDF binding to a def that prints', () => {
  it('binds a boolean def, an option of a field, or a split part of a def', () => {
    expect(
      validate(
        artifact({ box: 'defs.unitIsSte', option: 'unitType:ste', area: 'defs.phone:1', flag: 'defs.unitIsSte:yes' }),
      ).issues,
    ).toBeUndefined()
  })
})
