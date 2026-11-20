import type { Form } from '@asterdoc/types'
import { describe, expect, test } from 'vitest'
import { validateFieldInput, validateFieldsPatch, validateFormData } from '@/validation'
import { cachedForDefinition, derivedDefinition, sealDefinition } from '@/utils/definition-cache'

function codeForm(maxLength: number): Form {
  return {
    kind: 'form',
    name: 'code-form',
    version: '1.0.0',
    title: 'Code form',
    fields: { code: { type: 'text', maxLength } },
  } as Form
}

describe('data schemas cached per definition', () => {
  test('a sealed definition never gets the data schema of another definition', () => {
    const short = sealDefinition(codeForm(3))
    const long = sealDefinition(codeForm(10))
    const value = { fields: { code: 'ABCDEF' } }

    expect(validateFormData(short, value).success).toBe(false)
    expect(validateFormData(long, value).success).toBe(true)
    expect(validateFormData(short, value).success).toBe(false)
  })

  test('a sealed definition never gets the field schemas of another definition', () => {
    const short = sealDefinition(codeForm(3))
    const long = sealDefinition(codeForm(10))

    expect(validateFieldInput(short, { fieldPath: 'code', value: 'ABCDEF' }).success).toBe(false)
    expect(validateFieldInput(long, { fieldPath: 'code', value: 'ABCDEF' }).success).toBe(true)
    expect(validateFieldsPatch(short, { code: 'ABCDEF' }).success).toBe(false)
    expect(validateFieldsPatch(long, { code: 'ABCDEF' }).success).toBe(true)
  })

  test('a progressive check of a sealed masked form uses that form alone', () => {
    const masked = (pattern: string) =>
      sealDefinition({
        ...codeForm(10),
        fields: { code: { type: 'text', mask: '###', pattern } },
      } as Form)
    const digits = masked('^[0-9]{3}$')
    const sevens = masked('^7{3}$')

    expect(validateFormData(digits, { fields: { code: '123' } }).success).toBe(true)
    expect(validateFormData(sevens, { fields: { code: '123' } }).success).toBe(false)
    expect(validateFormData(sevens, { fields: { code: '12' } }, { mode: 'progressive' }).success).toBe(true)
  })

  test('an unsealed definition is checked against its current state', () => {
    const definition = codeForm(10)
    const value = { fields: { code: 'ABCDEF' } }
    expect(validateFormData(definition, value).success).toBe(true)
    expect(validateFieldsPatch(definition, { code: 'ABCDEF' }).success).toBe(true)

    ;(definition.fields!.code as { maxLength: number }).maxLength = 3
    expect(validateFormData(definition, value).success).toBe(false)
    expect(validateFieldsPatch(definition, { code: 'ABCDEF' }).success).toBe(false)
    expect(validateFieldInput(definition, { fieldPath: 'code', value: 'ABCDEF' }).success).toBe(false)
  })

  test('a sealed definition builds a cached value once', () => {
    const definition = sealDefinition(codeForm(3))
    let builds = 0
    const build = () => ({ build: ++builds })
    expect(cachedForDefinition(definition, 'value', build)).toBe(cachedForDefinition(definition, 'value', build))
    expect(builds).toBe(1)
  })

  test('an unsealed definition builds a fresh value each time', () => {
    const definition = codeForm(3)
    let builds = 0
    const build = () => ({ build: ++builds })
    expect(cachedForDefinition(definition, 'value', build)).not.toBe(cachedForDefinition(definition, 'value', build))
    expect(builds).toBe(2)
  })

  test('a definition derived from a sealed definition is sealed and kept', () => {
    const definition = sealDefinition(codeForm(3))
    const derived = derivedDefinition(definition, 'copy', () => ({ ...definition, title: 'Copy' }))
    expect(Object.isFrozen(derived)).toBe(true)
    expect(derivedDefinition(definition, 'copy', () => ({ ...definition }))).toBe(derived)
    expect(cachedForDefinition(derived, 'value', () => ({}))).toBe(cachedForDefinition(derived, 'value', () => ({})))
  })

  test('a definition derived from an unsealed definition is neither sealed nor kept', () => {
    const definition = codeForm(3)
    const derived = derivedDefinition(definition, 'copy', () => ({ ...definition }))
    expect(Object.isFrozen(derived)).toBe(false)
    expect(derivedDefinition(definition, 'copy', () => ({ ...definition }))).not.toBe(derived)
  })
})
