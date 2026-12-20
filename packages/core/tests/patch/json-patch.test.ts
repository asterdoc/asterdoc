import { describe, expect, it } from 'vitest'
import {
  applyArtifactPatch,
  applyJsonPatch,
  ASTERDOC_SCHEMA_URL,
  escapeJsonPointerSegment,
  JsonPatchError,
  parseJsonPointer,
  safeApplyArtifactPatch,
  toJsonPointer,
  unescapeJsonPointerSegment,
  type EnumField,
  type Form,
  type JsonPatchOperation,
} from '@/index'

function baseForm(): Form {
  return {
    $schema: ASTERDOC_SCHEMA_URL,
    kind: 'form',
    name: 'patch-target',
    version: '1.0.0',
    title: 'Patch Target',
    parties: {
      applicant: { label: 'Applicant', partyType: 'person', filledBy: 'applicant' },
      preparer: { label: 'Preparer', partyType: 'person', filledBy: 'preparer' },
    },
    fields: {
      fullName: { type: 'text', label: 'Full Name', required: true, filledBy: 'applicant' },
      status: {
        type: 'enum',
        label: 'Status',
        enum: [
          { value: 'open', label: 'Open' },
          { value: 'closed', label: 'Closed' },
        ],
        filledBy: ['applicant'],
      },
      note: { type: 'text', label: 'Note', default: 'N/A', filledBy: 'applicant' },
    },
    rules: {
      nonEmpty: {
        expr: 'fields.fullName != ""',
        message: 'Name required',
        paths: ['fields.fullName'],
      },
    },
    tests: [
      {
        name: 'valid case',
        input: { fields: { fullName: 'Ada Lovelace', note: 'Hi' } },
        expect: { valid: true },
      },
    ],
  }
}

describe('RFC 6901 JSON Pointer helpers', () => {
  it('round-trips AcroForm names containing dots, brackets, slashes, and tildes', () => {
    const acroName = 'topmostSubform[0].Page1[0].f1_01/a~b~0~1[0]'
    const segments = ['layers', 'pdf', 'bindings', acroName]
    const pointer = toJsonPointer(segments)

    expect(pointer).toBe('/layers/pdf/bindings/topmostSubform[0].Page1[0].f1_01~1a~0b~00~01[0]')
    expect(parseJsonPointer(pointer)).toEqual(segments)
    expect(escapeJsonPointerSegment(acroName)).toBe('topmostSubform[0].Page1[0].f1_01~1a~0b~00~01[0]')
    expect(unescapeJsonPointerSegment('topmostSubform[0].Page1[0].f1_01~1a~0b~00~01[0]')).toBe(acroName)
  })

  it('handles root pointer and numeric segments', () => {
    expect(toJsonPointer([])).toBe('')
    expect(parseJsonPointer('')).toEqual([])
    expect(toJsonPointer(['tests', 0, 'input', 'fields', 'owners', 1, 'ssn'])).toBe(
      '/tests/0/input/fields/owners/1/ssn',
    )
    expect(parseJsonPointer('/tests/0/input/fields/owners/1/ssn')).toEqual([
      'tests',
      '0',
      'input',
      'fields',
      'owners',
      '1',
      'ssn',
    ])
  })

  it('rejects invalid pointers and invalid tilde escapes', () => {
    expect(() => parseJsonPointer('fields/name')).toThrow(/must start with "\/"/)
    expect(() => parseJsonPointer('/fields/bad~2name')).toThrow(/Invalid JSON Pointer escape/)
    expect(() => parseJsonPointer('/fields/trailing~')).toThrow(/Invalid JSON Pointer escape/)
  })
})

describe('RFC 6902 applyArtifactPatch / safeApplyArtifactPatch', () => {
  it('supports add, remove, replace, move, copy, and test operations', () => {
    const original = baseForm()
    const ops: JsonPatchOperation[] = [
      { op: 'test', path: '/title', value: 'Patch Target' },
      { op: 'replace', path: '/title', value: 'Updated Title' },
      { op: 'add', path: '/fields/email', value: { type: 'email', label: 'Email', filledBy: 'applicant' } },
      { op: 'copy', from: '/fields/email', path: '/fields/backupEmail' },
      { op: 'move', from: '/fields/backupEmail', path: '/fields/secondaryEmail' },
      { op: 'remove', path: '/fields/email' },
    ]

    const patched = applyArtifactPatch(original, ops)
    expect(patched.title).toBe('Updated Title')
    expect(patched.fields?.email).toBeUndefined()
    expect(patched.fields?.secondaryEmail).toEqual({ type: 'email', label: 'Email', filledBy: 'applicant' })
    expect(original.title).toBe('Patch Target')
    expect(original.fields?.secondaryEmail).toBeUndefined()
  })

  it('distinguishes replace with null from remove for filledBy and test inputs', () => {
    const original = baseForm()
    const withNull = applyArtifactPatch(original, [
      { op: 'replace', path: '/fields/note/filledBy', value: null },
      { op: 'replace', path: '/tests/0/input/fields/note', value: null },
    ])

    expect(Object.hasOwn(withNull.fields!.note!, 'filledBy')).toBe(true)
    expect(withNull.fields!.note!.filledBy).toBeNull()
    expect(Object.hasOwn(withNull.tests![0]!.input.fields!, 'note')).toBe(true)
    expect(withNull.tests![0]!.input.fields!.note).toBeNull()

    const withRemove = applyArtifactPatch(
      original,
      [
        { op: 'remove', path: '/fields/note/filledBy' },
        { op: 'remove', path: '/tests/0/input/fields/note' },
      ],
      { validate: false },
    )

    expect(Object.hasOwn(withRemove.fields!.note!, 'filledBy')).toBe(false)
    expect(Object.hasOwn(withRemove.tests![0]!.input.fields!, 'note')).toBe(false)
  })

  it('supports array index and /- append operations on tests, enum, rules.paths, filledBy, and bundle.contents', () => {
    const original = baseForm()
    const patched = applyArtifactPatch(original, [
      {
        op: 'add',
        path: '/tests/-',
        value: { name: 'missing name', input: { fields: {} }, expect: { valid: false } },
      },
      { op: 'add', path: '/fields/status/enum/-', value: { value: 'pending', label: 'Pending' } },
      { op: 'add', path: '/rules/nonEmpty/paths/-', value: 'fields.status' },
      { op: 'add', path: '/fields/status/filledBy/-', value: 'preparer' },
      { op: 'replace', path: '/fields/status/enum/0/label', value: 'Open Now' },
    ])

    expect(patched.tests).toHaveLength(2)
    expect(patched.tests?.[1]?.name).toBe('missing name')
    expect((patched.fields?.status as EnumField).enum).toEqual([
      { value: 'open', label: 'Open Now' },
      { value: 'closed', label: 'Closed' },
      { value: 'pending', label: 'Pending' },
    ])
    expect(patched.rules?.nonEmpty?.paths).toEqual(['fields.fullName', 'fields.status'])
    expect(patched.fields?.status?.filledBy).toEqual(['applicant', 'preparer'])

    const bundleDoc = {
      $schema: ASTERDOC_SCHEMA_URL,
      kind: 'bundle' as const,
      name: 'packet',
      version: '1.0.0',
      title: 'Packet',
      contents: [{ type: 'path' as const, key: 'first', path: 'first.json' }],
    }
    const patchedBundle = applyArtifactPatch(bundleDoc, [
      { op: 'add', path: '/contents/-', value: { type: 'path', key: 'second', path: 'second.json' } },
    ])
    expect(patchedBundle.contents).toHaveLength(2)
  })

  it('patches PDF AcroForm binding keys containing dots, brackets, and slashes via RFC 6901', () => {
    const acroKey = 'topmostSubform[0].Page1[0].f1_01/line[0]'
    const escaped = escapeJsonPointerSegment(acroKey)
    const formWithLayer: Form = {
      ...baseForm(),
      layers: {
        pdf: {
          kind: 'file',
          mimeType: 'application/pdf',
          path: 'form.pdf',
          bindings: { [acroKey]: 'fullName' },
        },
      },
    }

    const patched = applyArtifactPatch(formWithLayer, [
      { op: 'replace', path: `/layers/pdf/bindings/${escaped}`, value: 'note' },
    ])
    expect((patched.layers?.pdf as { bindings?: Record<string, string> }).bindings?.[acroKey]).toBe('note')
  })

  it('rejects prototype-pollution keys in path, from, and nested values', () => {
    const original = baseForm()
    const badOps: JsonPatchOperation[][] = [
      [{ op: 'add', path: '/__proto__/polluted', value: true }],
      [{ op: 'add', path: '/fields/constructor', value: { type: 'text' } }],
      [{ op: 'add', path: '/fields/prototype', value: { type: 'text' } }],
      [{ op: 'copy', from: '/constructor', path: '/title' }],
      [{ op: 'add', path: '/metadata', value: JSON.parse('{"__proto__":{"pwned":true}}') }],
    ]

    for (const ops of badOps) {
      const result = safeApplyArtifactPatch(original, ops)
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error).toBeInstanceOf(JsonPatchError)
        expect(result.error.code).toBe('unsafe_key')
      }
    }
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    expect(({} as Record<string, unknown>).pwned).toBeUndefined()
  })

  it('is atomic and leaves the original artifact untouched on op or validation failure', () => {
    const original = baseForm()
    const snapshot = structuredClone(original)

    const failedTest = safeApplyArtifactPatch(original, [
      { op: 'replace', path: '/title', value: 'Changed' },
      { op: 'test', path: '/title', value: 'Wrong' },
    ])
    expect(failedTest.success).toBe(false)
    if (!failedTest.success) {
      expect(failedTest.error.code).toBe('test_failed')
      expect(failedTest.error.operationIndex).toBe(1)
    }
    expect(original).toEqual(snapshot)

    const failedValidation = safeApplyArtifactPatch(original, [
      { op: 'replace', path: '/title', value: 'Changed' },
      { op: 'add', path: '/defs', value: { broken: { type: 'boolean', value: 'fields.doesNotExist' } } },
    ])
    expect(failedValidation.success).toBe(false)
    if (!failedValidation.success) {
      expect(failedValidation.error.code).toBe('validation_failed')
      expect(failedValidation.error.issues?.length).toBeGreaterThan(0)
    }
    expect(original).toEqual(snapshot)

    const unchecked = applyArtifactPatch(
      original,
      [{ op: 'add', path: '/defs', value: { broken: { type: 'boolean', value: 'fields.doesNotExist' } } }],
      { validate: false },
    )
    expect(unchecked.defs?.broken).toBeDefined()
  })

  it('rejects invalid array indices, move into child, and non-existent replace targets', () => {
    expect(() => applyJsonPatch({ a: [1, 2] }, [{ op: 'replace', path: '/a/01', value: 3 }])).toThrow(JsonPatchError)
    expect(() => applyJsonPatch({ a: [1, 2] }, [{ op: 'remove', path: '/a/-' }])).toThrow(JsonPatchError)
    expect(() => applyJsonPatch({ a: { b: 1 } }, [{ op: 'move', from: '/a', path: '/a/c' }])).toThrow(JsonPatchError)
    expect(() => applyJsonPatch({ a: 1 }, [{ op: 'replace', path: '/missing', value: 2 }])).toThrow(JsonPatchError)
  })
})
