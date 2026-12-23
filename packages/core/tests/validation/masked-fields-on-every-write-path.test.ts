import { describe, expect, it } from 'vitest'
import { createMemoryResolver } from '@asterdoc/resolvers/memory'
import { a } from '@/artifacts'
import { canonicalizeFieldValue, runtimeFormFromJSON, validate, validateLayers, FormValidationError } from '@/index'

const definition = {
  kind: 'form' as const,
  name: 'masked',
  version: '1.0.0',
  fields: {
    ssn: { type: 'text' as const, label: 'SSN', mask: '###-##-####', pattern: '^[0-8]\\d{8}$' },
    code: { type: 'text' as const, label: 'Code', mask: 'A-@@' },
    ein: { type: 'text' as const, label: 'EIN', mask: '##-#######', default: '12-3456789' },
    note: { type: 'text' as const, label: 'Note', maxLength: 3 },
    people: {
      type: 'list' as const,
      label: 'People',
      item: {
        type: 'fieldset' as const,
        fields: { anumber: { type: 'text' as const, label: 'A-Number', mask: 'A-#########' } },
      },
    },
  },
}

const form = async () => await a.form.load(definition)
const thrown = async (run: () => unknown): Promise<unknown> => {
  try {
    await run()
  } catch (error) {
    return error
  }
  return undefined
}

describe('canonicalizeFieldValue', () => {
  const ssn = definition.fields.ssn

  it('stores a masked value without its literals, through lists and fieldsets', () => {
    expect(canonicalizeFieldValue(ssn, '123-45-6789', { mode: 'complete' })).toEqual({
      success: true,
      value: '123456789',
    })
    expect(canonicalizeFieldValue(ssn, '123456789', { mode: 'complete' })).toEqual({
      success: true,
      value: '123456789',
    })
    expect(
      canonicalizeFieldValue(definition.fields.people, [{ anumber: 'A-012345678' }, { anumber: '987654321' }], {
        mode: 'complete',
      }),
    ).toEqual({ success: true, value: [{ anumber: '012345678' }, { anumber: '987654321' }] })
  })

  it('passes values of unmasked fields through untouched', () => {
    expect(canonicalizeFieldValue(definition.fields.note, '1-2', { mode: 'complete' })).toEqual({
      success: true,
      value: '1-2',
    })
    expect(canonicalizeFieldValue(ssn, 42, { mode: 'complete' })).toEqual({ success: true, value: 42 })
  })

  it('refuses a value that does not fit, naming the expected shape and path', () => {
    const result = canonicalizeFieldValue(definition.fields.people, [{ anumber: 'B-012345678' }], {
      mode: 'complete',
      path: 'fields.people',
    })
    expect(result).toEqual({
      success: false,
      issues: [
        {
          path: 'fields.people.0.anumber',
          code: 'mask_mismatch',
          candidates: [],
          message: expect.stringContaining('A-#########: 9 digits, written A-123456789 or 123456789'),
        },
      ],
    })
  })

  it('reads a prefix in the stated input form only in progressive mode', () => {
    expect(canonicalizeFieldValue(definition.fields.code, 'A', { mode: 'progressive' })).toEqual({
      success: true,
      value: 'A',
    })
    expect(canonicalizeFieldValue(definition.fields.code, 'A', { mode: 'progressive', input: 'formatted' })).toEqual({
      success: true,
      value: '',
    })
    expect(canonicalizeFieldValue(definition.fields.code, 'A-A', { mode: 'progressive', input: 'formatted' })).toEqual({
      success: true,
      value: 'A',
    })
    expect(canonicalizeFieldValue(definition.fields.code, 'A', { mode: 'complete' }).success).toBe(false)
  })
})

describe('writing a masked field', () => {
  it('stores the canonical value from fill, update and safeUpdate, with or without separators', async () => {
    const draft = (await form()).fill({ fields: { ssn: '123-45-6789' } })
    expect(draft.getField('ssn')).toBe('123456789')
    expect(draft.update({ fields: { code: 'A-XY' } }).getField('code')).toBe('XY')
    const updated = draft.safeUpdate({ fields: { people: [{ anumber: 'A-012345678' }] } })
    expect(updated.success && updated.data.getField('people')).toEqual([{ anumber: '012345678' }])
  })

  it('stores a default without its literals', async () => {
    expect((await form()).fill().getField('ein')).toBe('123456789')
    const changed = (await form()).fill({ fields: { ein: '98-7654321' } })
    expect(changed.reset('fields.ein').getField('ein')).toBe('123456789')
  })

  it('refuses a value that does not fit with a structured mask_mismatch issue', async () => {
    const error = await thrown(async () => (await form()).fill().update({ fields: { ssn: '123-456-789' } }))
    expect(error).toBeInstanceOf(FormValidationError)
    expect((error as FormValidationError).errors).toEqual([
      expect.objectContaining({ field: 'fields.ssn', code: 'mask_mismatch' }),
    ])
    expect((await form()).fill().safeUpdate({ fields: { ssn: '12345678X' } }).success).toBe(false)
  })

  it('accepts a prefix while drafting and refuses it on completion', async () => {
    const draft = (await form()).fill({ fields: { ssn: '123' } })
    expect(draft.getField('ssn')).toBe('123')
    expect(draft.validate().errors).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: 'fields.ssn', code: 'mask_mismatch' })]),
    )
    expect((await form()).safeParseData({ fields: { ssn: '123' } }).success).toBe(false)
    expect((await form()).safeParseData({ fields: { ssn: '123-45-6789' } })).toMatchObject({
      success: true,
      data: { fields: { ssn: '123456789' } },
    })
  })

  it('applies pattern and maxLength to the canonical value, on completion only', async () => {
    expect((await form()).fill({ fields: { ssn: '9' } }).getField('ssn')).toBe('9')
    const failed = (await form()).safeParseData({ fields: { ssn: '923-45-6789' } })
    expect(failed.success).toBe(false)
    if (!failed.success) {
      expect(failed.errors).toEqual([
        expect.objectContaining({
          field: 'fields.ssn',
          message: 'Does not match required pattern (evaluated against the stored value without mask literals)',
        }),
      ])
    }
    expect((await form()).safeParseData({ fields: { ssn: '823-45-6789' } }).success).toBe(true)
    expect((await form()).fill().safeUpdate({ fields: { note: '1234' } }).success).toBe(false)
  })

  it('validates one field input with the stated input form', async () => {
    const instance = await form()
    expect((await instance).validateFieldInput({ fieldPath: 'ssn', value: '123-45-6789' })).toMatchObject({
      success: true,
      value: '123456789',
    })
    expect((await instance).validateFieldInput({ fieldPath: 'code', value: 'A' })).toMatchObject({
      success: true,
      value: 'A',
    })
    expect((await instance).validateFieldInput({ fieldPath: 'code', value: 'A-', input: 'formatted' })).toMatchObject({
      success: true,
      value: '',
    })
    expect((await instance).validateFieldInput({ fieldPath: 'people.0.anumber', value: 'A-012345678' })).toMatchObject({
      success: true,
      value: '012345678',
    })
    expect((await instance).validateFieldInput({ fieldPath: 'code', value: 'A-' })).toMatchObject({
      success: false,
      errors: [expect.objectContaining({ code: 'mask_mismatch' })],
    })
    expect((await instance).validateFieldsPatch({ ssn: '123-45-6789' })).toMatchObject({
      success: true,
      value: { ssn: '123456789' },
    })
  })

  it('keeps stored values unchanged on restore and on repeated writes', async () => {
    const draft = (await form()).fill({ fields: { ssn: '123-45-6789', code: 'A' } })
    const restored = await runtimeFormFromJSON(draft.toJSON())
    expect(restored.getField('ssn')).toBe('123456789')
    expect(restored.getField('code')).toBe('A')
    const again = (restored as typeof draft).update({
      fields: { ssn: restored.getField('ssn') as string, code: restored.getField('code') as string },
    })
    expect([again.getField('ssn'), again.getField('code')]).toEqual(['123456789', 'A'])
  })

  it('canonicalizes stored values on restore and refuses one that does not fit', async () => {
    const json = (await form()).fill().toJSON()
    expect(
      (await runtimeFormFromJSON({ ...json, fields: { ...json.fields, ssn: '123-45-6789' } })).getField('ssn'),
    ).toBe('123456789')
    await expect(runtimeFormFromJSON({ ...json, fields: { ...json.fields, ssn: '12-34' } })).rejects.toThrow(
      FormValidationError,
    )
  })
})

describe('validating a masked artifact', () => {
  it('refuses a default that does not fit the mask', () => {
    const result = validate({
      ...definition,
      fields: { ...definition.fields, ein: { ...definition.fields.ein, default: '123' } },
    })
    expect(result.issues).toEqual([
      expect.objectContaining({
        path: ['fields', 'ein', 'default'],
        message: expect.stringContaining('does not fill the mask'),
      }),
    ])
    expect(validate(definition).issues).toBeUndefined()
  })

  it('takes a mask string on a binding but not on a layer, which takes only true or false', () => {
    const pdf = (layer: Record<string, unknown>) => ({
      ...definition,
      layers: { pdf: { kind: 'file' as const, mimeType: 'application/pdf', path: 'form.pdf', ...layer } },
    })
    const refused = validate(pdf({ format: { text: { mask: '### ## ####' } } }))
    expect(refused.issues).toEqual([
      expect.objectContaining({
        path: expect.arrayContaining(['format', 'text', 'mask']),
        message: expect.stringContaining(
          'takes only true or false; set a mask string on a binding or a template placeholder',
        ),
      }),
    ])
    expect(validate(pdf({ format: { text: { mask: false } } })).issues).toBeUndefined()
    expect(
      validate(pdf({ bindings: { box: { path: 'fields.ssn', format: { text: { mask: '### ## ####' } } } } })).issues,
    ).toBeUndefined()
  })

  it('refuses a split binding to a group the mask does not have', () => {
    const layer = (bindings: Record<string, string>) => ({
      ...definition,
      layers: { pdf: { kind: 'file' as const, mimeType: 'application/pdf', path: 'form.pdf', bindings } },
    })
    expect(validate(layer({ last: 'ssn:3' })).issues).toBeUndefined()
    expect(validate(layer({ last: 'ssn:4' })).issues).toEqual([
      expect.objectContaining({
        message: expect.stringContaining('names group 4, but the mask ###-##-#### has 3 groups'),
      }),
    ])
  })

  it('refuses a masked field whose pattern cannot match any stored value', () => {
    const dashed = validate({
      ...definition,
      fields: {
        ...definition.fields,
        spouseTin: {
          type: 'text' as const,
          label: 'Spouse TIN',
          mask: '###-##-####',
          pattern: '^[0-9]{3}-[0-9]{2}-[0-9]{4}$',
        },
      },
    })
    expect(dashed.issues).toEqual([
      expect.objectContaining({
        path: ['fields', 'spouseTin', 'pattern'],
        message: expect.stringContaining('123-45-6789'),
      }),
    ])

    const nested = validate({
      ...definition,
      fields: {
        people: {
          type: 'list' as const,
          label: 'People',
          item: {
            type: 'fieldset' as const,
            fields: {
              anumber: { type: 'text' as const, label: 'A-Number', mask: 'A-#########', pattern: '^A-[0-9]{9}$' },
            },
          },
        },
      },
    })
    expect(nested.issues).toEqual([
      expect.objectContaining({
        path: ['fields', 'people', 'item', 'fields', 'anumber', 'pattern'],
        message: expect.stringContaining('cannot match any stored value of mask'),
      }),
    ])
  })

  it('refuses a masked field whose minLength or maxLength excludes its token count', () => {
    const tooHigh = validate({
      ...definition,
      fields: {
        ssn: { type: 'text' as const, label: 'SSN', mask: '###-##-####', minLength: 11, maxLength: 11 },
      },
    })
    expect(tooHigh.issues).toEqual([
      expect.objectContaining({
        path: ['fields', 'ssn', 'minLength'],
        message: expect.stringContaining('exceeds the 9 stored token characters'),
      }),
    ])

    const tooLow = validate({
      ...definition,
      fields: {
        ssn: { type: 'text' as const, label: 'SSN', mask: '###-##-####', maxLength: 8 },
      },
    })
    expect(tooLow.issues).toEqual([
      expect.objectContaining({
        path: ['fields', 'ssn', 'maxLength'],
        message: expect.stringContaining('shorter than the 9 stored token characters'),
      }),
    ])
  })

  it('accepts satisfiable masked patterns, unanchored searches, and compatible length bounds', () => {
    const valid = validate({
      ...definition,
      fields: {
        ssn: {
          type: 'text' as const,
          label: 'SSN',
          mask: '###-##-####',
          minLength: 9,
          maxLength: 9,
          pattern: '^[0-8]\\d{8}$',
        },
        weight: {
          type: 'text' as const,
          label: 'Weight',
          mask: '# # #',
          pattern: '^(000|0[3-9][0-9]|[1-6][0-9][0-9])$',
        },
        monthYear: { type: 'text' as const, label: 'Date', mask: '##-####', pattern: '^(0[1-9]|1[0-2])[0-9]{4}$' },
        zip: { type: 'text' as const, label: 'ZIP', mask: '#####', pattern: '[0-9]{3}' },
        lookahead: { type: 'text' as const, label: 'Code', mask: '###', pattern: '^(?!999)[0-9]{3}$' },
      },
    })
    expect(valid.issues).toBeUndefined()
  })
})

describe('a family-first person format', () => {
  const people = {
    kind: 'form' as const,
    name: 'people',
    version: '1.0.0',
    fields: {
      client: { type: 'person' as const, label: 'Client' },
      city: { type: 'text' as const, label: 'City', maxLength: 20 },
    },
  }
  const resolver = createMemoryResolver({ contents: { 'note.md': new TextEncoder().encode('{{fields.client}}') } })

  it('warns that a person with only a name cannot be reordered, on a layer and on a binding', async () => {
    const onLayer = await validateLayers(
      {
        ...people,
        layers: {
          note: {
            kind: 'file',
            mimeType: 'text/markdown',
            path: 'note.md',
            format: { person: { order: 'family-first' } },
          },
        },
      },
      { resolver },
    )
    expect(onLayer.issues).toBeUndefined()
    expect(onLayer.warnings).toEqual([
      expect.objectContaining({
        path: ['layers', 'note', 'format', 'person', 'order'],
        message: expect.stringContaining('cannot be reordered'),
        code: 'person-family-first',
      }),
    ])
    const plain = await validateLayers(
      { ...people, layers: { note: { kind: 'file', mimeType: 'text/markdown', path: 'note.md' } } },
      { resolver },
    )
    expect(plain.warnings).toBeUndefined()
  })
})
