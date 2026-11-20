import type { Artifact, Form } from '@asterdoc/types'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { bundle, checklist, document, form } from '@/artifacts'
import { adoptRuntimeDefinition, assertValidArtifactDefinition } from '@/artifacts/shared/artifact-methods'
import * as artifactValidation from '@/validation/artifact'

vi.mock('@/validation/artifact', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/validation/artifact')>()
  return { ...original, validateDefinition: vi.fn(original.validateDefinition) }
})

const checks = vi.mocked(artifactValidation.validateDefinition)

function ageForm(): Form {
  return {
    kind: 'form',
    name: 'age-form',
    version: '1.0.0',
    title: 'Age form',
    fields: { age: { type: 'number', min: 0 } },
  } as Form
}

beforeEach(() => {
  checks.mockClear()
})

describe('a runtime definition is checked once', () => {
  test('a definition the runtime adopted is not checked again', () => {
    const definition = adoptRuntimeDefinition(ageForm())
    expect(checks).toHaveBeenCalledTimes(1)
    adoptRuntimeDefinition(definition)
    assertValidArtifactDefinition(definition)
    expect(checks).toHaveBeenCalledTimes(1)
  })

  test('later instances of a filled form skip the definition check', async () => {
    const definition = await form.load(ageForm())
    const draft = definition.fill({ fields: { age: 20 } })
    const afterFill = checks.mock.calls.length
    draft
      .update({ fields: { age: 30 } })
      .clone()
      .update({ fields: { age: 40 } })
    expect(checks).toHaveBeenCalledTimes(afterFill)
  })

  test('adopting freezes the whole definition', () => {
    const definition = adoptRuntimeDefinition(ageForm())
    expect(Object.isFrozen(definition)).toBe(true)
    expect(Object.isFrozen(definition.fields!.age)).toBe(true)
  })

  test('an invalid definition is refused each time it is adopted', () => {
    const definition = { ...ageForm(), fields: { age: { type: 'no-such-type' } } } as unknown as Form
    expect(() => adoptRuntimeDefinition(definition)).toThrow(/Invalid form definition/)
    expect(() => adoptRuntimeDefinition(definition)).toThrow(/Invalid form definition/)
    expect(Object.isFrozen(definition)).toBe(false)
  })

  test('a definition the caller froze only at the top is still checked and frozen deeply', () => {
    const invalid = Object.freeze({ ...ageForm(), fields: { age: { type: 'no-such-type' } } }) as unknown as Form
    expect(() => adoptRuntimeDefinition(invalid)).toThrow(/Invalid form definition/)

    const valid = Object.freeze(ageForm())
    adoptRuntimeDefinition(valid)
    expect(Object.isFrozen(valid.fields!.age)).toBe(true)
  })

  test('an unadopted definition is checked again after a change', () => {
    const definition = ageForm()
    assertValidArtifactDefinition(definition)
    ;(definition.fields!.age as { type: string }).type = 'no-such-type'
    expect(() => assertValidArtifactDefinition(definition)).toThrow(/Invalid form definition/)
  })

  test('an authoring definition changed to invalid after a fill is refused at the next fill', async () => {
    const definition = await form.load(ageForm())
    definition.fill({ fields: { age: 20 } })
    const authoring = definition.toJSON({ includeSchema: false }) as unknown as {
      fields: Record<string, { type: string }>
    }
    authoring.fields.age!.type = 'no-such-type'
    expect(() => definition.fill({ fields: { age: 20 } })).toThrow(/Invalid form definition/)
  })
})

const otherKinds: Array<{
  kind: string
  valid: () => Artifact
  invalid: () => Artifact
  transitions: (definition: Artifact) => void
}> = [
  {
    kind: 'document',
    valid: () =>
      ({
        kind: 'document',
        name: 'a-document',
        version: '1.0.0',
        title: 'A document',
        layers: { default: { kind: 'inline', mimeType: 'text/plain', text: 'Hello' } },
      }) as unknown as Artifact,
    transitions: (definition) => {
      const draft = document(definition as never).prepare()
      const before = checks.mock.calls.length
      draft.clone().setTargetLayer('default')
      expect(checks).toHaveBeenCalledTimes(before)
    },
    invalid: () =>
      ({
        kind: 'document',
        name: 'a-document',
        version: '1.0.0',
        title: 'A document',
        layers: { default: { kind: 'no-such-layer', text: 'Hello' } },
      }) as unknown as Artifact,
  },
  {
    kind: 'checklist',
    valid: () =>
      ({
        kind: 'checklist',
        name: 'a-checklist',
        version: '1.0.0',
        title: 'A checklist',
        items: [{ id: 'reviewed', title: 'Reviewed', status: { kind: 'boolean' } }],
      }) as unknown as Artifact,
    transitions: (definition) => {
      const draft = checklist(definition as never).fill({ reviewed: true } as never)
      const before = checks.mock.calls.length
      draft.update({ reviewed: false } as never).clone()
      expect(checks).toHaveBeenCalledTimes(before)
    },
    invalid: () =>
      ({
        kind: 'checklist',
        name: 'a-checklist',
        version: '1.0.0',
        title: 'A checklist',
        items: [{ id: 'reviewed', title: 'Reviewed', status: { kind: 'no-such-status' } }],
      }) as unknown as Artifact,
  },
  {
    kind: 'bundle',
    valid: () =>
      ({
        kind: 'bundle',
        name: 'a-bundle',
        version: '1.0.0',
        title: 'A bundle',
        contents: [{ type: 'path', key: 'letter', path: './letter.yaml' }],
      }) as unknown as Artifact,
    transitions: (definition) => {
      const draft = bundle(definition as never).prepare()
      const before = checks.mock.calls.length
      draft.clone().updateContents({})
      expect(checks).toHaveBeenCalledTimes(before)
    },
    invalid: () =>
      ({
        kind: 'bundle',
        name: 'a-bundle',
        version: '1.0.0',
        title: 'A bundle',
        contents: [{ type: 'no-such-content', key: 'letter' }],
      }) as unknown as Artifact,
  },
]

describe.each(otherKinds)('a runtime $kind definition is checked once', ({ kind, valid, invalid, transitions }) => {
  test(`later instances of a prepared ${kind} skip the definition check`, () => {
    transitions(valid())
  })

  test(`an adopted ${kind} definition is frozen and not checked again`, () => {
    const definition = adoptRuntimeDefinition(valid())
    expect(checks).toHaveBeenCalledTimes(1)
    expect(Object.isFrozen(definition)).toBe(true)
    adoptRuntimeDefinition(definition)
    assertValidArtifactDefinition(definition)
    expect(checks).toHaveBeenCalledTimes(1)
  })

  test(`an invalid ${kind} definition is refused each time it is adopted`, () => {
    const definition = invalid()
    const refusal = new RegExp(`Invalid ${kind} definition`)
    expect(() => adoptRuntimeDefinition(definition)).toThrow(refusal)
    expect(() => adoptRuntimeDefinition(definition)).toThrow(refusal)
    expect(Object.isFrozen(definition)).toBe(false)
  })
})
