import { describe, expect, test } from 'vitest'
import { bundle, checklist, form, validate } from '@/index'

const NAMES = ['constructor', 'toString', 'hasOwnProperty']
const markdown = {
  layers: { md: { kind: 'inline' as const, mimeType: 'text/markdown', text: 'x' } },
  defaultLayer: 'md',
}
const lease = {
  kind: 'form' as const,
  name: 'lease',
  version: '1.0.0',
  fields: { rent: { type: 'number' as const, label: 'Rent' } },
  parties: { owner: { label: 'Owner', partyType: 'organization' as const } },
  ...markdown,
}

describe.each(NAMES)('the name "%s", which every object has', (name) => {
  test('is refused as a bundle content key, with the reason', () => {
    const packet = { kind: 'bundle', name: 'packet', contents: [{ type: 'inline', key: name, artifact: lease }] }
    expect(validate(packet).issues).toEqual([
      { path: ['contents', 0, 'key'], message: expect.stringContaining('A name every object already has') },
    ])
  })

  test('is no content of a bundle', async () => {
    const draft = bundle()
      .name('packet')
      .version('1.0.0')
      .inline('lease', await form.load(lease))
      .build()
      .prepare({})
    const asked = draft as unknown as {
      hasContent(key: string): boolean
      getContent(key: string): unknown
      removeContent(key: string): unknown
    }
    expect(asked.hasContent(name)).toBe(false)
    expect(asked.getContent(name)).toBeUndefined()
    expect(() => asked.removeContent(name)).toThrow(`Content key "${name}" not found`)
  })

  test('is no role, field, annex, signer or layer of a form', async () => {
    const draft = (await form.load(lease)).fill({ parties: { owner: { name: 'Acme', legalName: 'Acme' } } })
    const asked = draft as unknown as Record<string, (...args: unknown[]) => unknown>
    expect(() => asked.getParty!(name)).toThrow(`Role "${name}" not found`)
    expect(() => asked.setTargetLayer!(name)).toThrow(`Layer "${name}" not found`)
    expect(() => asked.clear!(`fields.${name}`)).toThrow(`unknown field "${name}"`)
    expect(() => asked.addSignatory!('owner', 'owner-0', { signerId: name })).toThrow(
      `Signer with ID "${name}" not found`,
    )
    expect(asked.getField!(name)).toBeUndefined()
    expect(asked.getAnnex!(name)).toBeUndefined()
    expect(asked.getSigner!(name)).toBeUndefined()
    expect(asked.hasSigner!(name)).toBe(false)
  })

  test('is a signer when a signer is given that id', async () => {
    const draft = (await form.load(lease))
      .fill({ parties: { owner: { name: 'Acme', legalName: 'Acme' } } })
      .addSigner(name, { person: { name: 'Ann' } })
      .addSignatory('owner', 'owner-0', { signerId: name })
    expect(draft.getSigner(name)?.person.name).toBe('Ann')
    expect(draft.getSignatories('owner', 'owner-0')).toEqual([{ signerId: name }])
  })

  test('is no layer of a checklist', () => {
    const steps = checklist({ kind: 'checklist', name: 'steps', items: [{ id: 'first', title: 'First' }], ...markdown })
    expect(() =>
      (steps.fill({}) as unknown as { setTargetLayer(layer: string): unknown }).setTargetLayer(name),
    ).toThrow(`Layer "${name}" not found`)
  })
})

test('the name "__proto__" is refused wherever an artifact gives a name', () => {
  const text = JSON.stringify(lease)
  expect(validate(JSON.parse(text.replace('"rent":', '"__proto__":'))).issues).toEqual([
    { path: ['fields', '__proto__'], message: expect.stringContaining('"__proto__" cannot be used') },
  ])
})
