import { describe, expect, it } from 'vitest'
import { BundleSchema, ChecklistSchema, FormSchema, IDENTIFIER_PATTERN } from '../src/zod'

const form = (parts: Record<string, unknown>) => ({
  kind: 'form',
  name: 'lease',
  version: '1.0.0',
  title: 'Lease',
  ...parts,
})
const text = { type: 'text', label: 'Name' }

const EVERY_OBJECT_HAS = Object.getOwnPropertyNames(Object.prototype).filter((name) => /^[a-z]/.test(name))

describe('An identifier cannot be a name every object already has', () => {
  it('refuses each such name and accepts longer names that start with one', () => {
    expect(EVERY_OBJECT_HAS).toContain('constructor')
    for (const name of EVERY_OBJECT_HAS) expect([name, IDENTIFIER_PATTERN.test(name)]).toEqual([name, false])
    for (const name of ['constructorName', 'toStringValue', 'construct', 'valueOf2'])
      expect([name, IDENTIFIER_PATTERN.test(name)]).toEqual([name, true])
  })

  it.each([
    ['a field', { fields: { constructor: text } }],
    ['a nested field', { fields: { home: { type: 'fieldset', fields: { toString: text } } } }],
    ['a party role', { parties: { constructor: { label: 'Builder' } } }],
    ['a definition', { defs: { valueOf: { type: 'number', value: '1' } } }],
  ])('refuses %s with such a name', (_what, parts) => {
    expect(FormSchema.safeParse(form(parts)).success).toBe(false)
  })

  it('accepts the same form under other names', () => {
    const parts = { fields: { builder: text }, parties: { builderCompany: { label: 'Builder' } } }
    expect(FormSchema.safeParse(form(parts)).error).toBeUndefined()
  })
})

describe('The other names a person gives to a part of an artifact', () => {
  const slot = { party: { role: 'tenant' }, type: 'signature', placement: 'flow' }
  const named: Array<[string, (name: string) => boolean]> = [
    [
      'a bundle content key',
      (key) =>
        BundleSchema.safeParse({ kind: 'bundle', name: 'packet', contents: [{ type: 'path', key, path: './a.json' }] })
          .success,
    ],
    [
      'a signature slot id',
      (id) =>
        FormSchema.safeParse(
          form({
            layers: {
              md: {
                kind: 'inline',
                mimeType: 'text/markdown',
                text: 'x',
                signatures: Object.fromEntries([[id, slot]]),
              },
            },
          }),
        ).success,
    ],
    [
      'a checklist item id',
      (id) => ChecklistSchema.safeParse({ kind: 'checklist', name: 'steps', items: [{ id, title: 'First' }] }).success,
    ],
  ]

  it.each(named)('cannot be a name every object already has: %s', (_what, accepts) => {
    for (const name of EVERY_OBJECT_HAS) expect([name, accepts(name)]).toEqual([name, false])
    for (const name of ['constructor-1', 'Constructor', 'toStringValue', 'tenant-signature']) {
      expect([name, accepts(name)]).toEqual([name, true])
    }
  })
})
