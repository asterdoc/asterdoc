import type { Form } from '@asterdoc/types'
import { describe, expect, test } from 'vitest'
import { form } from '@/artifacts'
import { compile } from '@/inference'
import { sealDefinition } from '@/utils/definition-cache'
import {
  validateAnnexInput,
  validateAnnexesPatch,
  validateFieldInput,
  validateFieldsPatch,
  validatePartiesPatch,
} from '@/validation'

const attachment = { name: 'photo.png', mimeType: 'image/png' }

function tagsForm(): Form {
  return {
    kind: 'form',
    name: 'tags-form',
    version: '1.0.0',
    title: 'Tags form',
    fields: {
      tags: { type: 'multiselect', enum: [{ value: 'a' }, { value: 'b' }], default: ['a'] },
    },
    parties: { owner: { label: 'Owner' } },
    annexes: { photo: { title: 'Photo' } },
    allowAdditionalAnnexes: true,
  } as Form
}

function frozenNodes(value: unknown, path = 'schema'): string[] {
  if (value === null || typeof value !== 'object') return []
  const own = Object.isFrozen(value) ? [path] : []
  return [...own, ...Object.entries(value).flatMap(([key, child]) => frozenNodes(child, `${path}.${key}`))]
}

function tagsDefault(definition: Form): unknown[] {
  return (definition.fields!.tags as unknown as { default: unknown[] }).default
}

describe('compiled schemas share nothing', () => {
  test('an authoring instance stays editable after each progressive validator', async () => {
    const definition = await form.load(tagsForm())
    const checks = [
      () => definition.validateFieldsPatch({ tags: ['b'] }),
      () => definition.validateFieldInput({ fieldPath: 'tags', value: ['b'] }),
      () => definition.validateAnnexesPatch({ photo: attachment, extra: attachment }),
      () => definition.validateAnnexInput({ annexId: 'photo', value: attachment }),
      () => definition.validatePartiesPatch({}),
    ]
    for (const check of checks) {
      expect(check().success).toBe(true)
      const authoring = definition.toJSON({ includeSchema: false }) as unknown as Form
      expect(frozenNodes(authoring)).toEqual([])
      expect(() => tagsDefault(authoring).push('b')).not.toThrow()
    }
  })

  test("the exported validators leave the caller's definition editable", () => {
    const definition = tagsForm()
    validateFieldsPatch(definition, { tags: ['b'] })
    validateFieldInput(definition, { fieldPath: 'tags', value: ['b'] })
    validateAnnexesPatch(definition, { photo: attachment, extra: attachment })
    validateAnnexInput(definition, { annexId: 'photo', value: attachment })
    validatePartiesPatch(definition, {})
    expect(frozenNodes(definition)).toEqual([])
    expect(() => tagsDefault(definition).push('b')).not.toThrow()
  })

  test('a compiled schema holds a copy of a field default', () => {
    const definition = tagsForm()
    const schema = compile(definition) as { properties: { fields: { properties: { tags: { default: unknown[] } } } } }
    expect(schema.properties.fields.properties.tags.default).toEqual(['a'])
    expect(schema.properties.fields.properties.tags.default).not.toBe(tagsDefault(definition))
  })

  test('each compile returns new schema nodes', () => {
    const first = compile(tagsForm()) as {
      properties: Record<string, { properties?: Record<string, unknown>; additionalProperties?: unknown }>
    }
    const second = compile(tagsForm()) as typeof first
    expect(first.properties.annexes!.additionalProperties).toEqual(second.properties.annexes!.additionalProperties)
    expect(first.properties.annexes!.additionalProperties).not.toBe(second.properties.annexes!.additionalProperties)
    expect(first.properties.parties!.properties!.owner).not.toBe(second.properties.parties!.properties!.owner)
  })

  test('a progressive check of a sealed form leaves later compile results unfrozen', () => {
    const sealed = sealDefinition(tagsForm())
    expect(validateAnnexesPatch(sealed, { photo: attachment, extra: attachment }).success).toBe(true)
    expect(validatePartiesPatch(sealed, {}).success).toBe(true)
    expect(validateFieldsPatch(sealed, { tags: ['b'] }).success).toBe(true)
    expect(frozenNodes(compile(tagsForm()))).toEqual([])
  })

  test('a default that cannot be cloned still compiles and validates', () => {
    const makeName = () => 'x'
    const definition = {
      ...tagsForm(),
      fields: { name: { type: 'text', default: makeName } },
    } as unknown as Form
    const schema = compile(definition) as { properties: { fields: { properties: { name: { default: unknown } } } } }
    expect(schema.properties.fields.properties.name.default).toBe(makeName)
    expect(validateFieldsPatch(definition, { name: 'y' }).success).toBe(true)
    expect(validateFieldInput(definition, { fieldPath: 'name', value: 'y' }).success).toBe(true)
    expect(validateFieldsPatch(definition, { name: 7 }).success).toBe(false)
  })
})
