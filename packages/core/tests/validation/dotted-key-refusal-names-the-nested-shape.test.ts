import { describe, expect, test } from 'vitest'
import { form } from '@/artifacts'

const load = async () =>
  await form.load({
    kind: 'form',
    name: 'nested',
    version: '1.0.0',
    parties: { client: { label: 'Client' } },
    fields: {
      residence: {
        type: 'fieldset',
        label: 'Residence',
        fields: { street: { type: 'text', label: 'Street' }, city: { type: 'text', label: 'City' } },
      },
      children: { type: 'list', label: 'Children', item: { type: 'fieldset', fields: { name: { type: 'text' } } } },
    },
  } as any)

const messages = async (fields: Record<string, unknown>) => {
  const filled = (await load()).safeFill({ fields } as never)
  if (filled.success) return []
  return ((filled.error as any).errors as Array<{ message: string }>).map((error) => error.message)
}

describe('a key written as a path', () => {
  test('is refused with the nested shape to write', async () => {
    expect(await messages({ 'residence.street': '1 Main St', 'residence.city': 'Columbus' })).toEqual([
      'Unknown field(s): residence.street, residence.city. A key is one name, not a path: nest the value, as { "fields": { "residence": { "street": ..., "city": ... } } }.',
    ])
  })

  test('is refused with a list where it names a row', async () => {
    expect((await messages({ 'children[0].name': 'Ana' }))[0]).toContain(
      'as { "fields": { "children": [{ "name": ... }] } }.',
    )
  })

  test('that names a party says where a party goes', async () => {
    expect((await messages({ 'parties.client': {} }))[0]).toContain('A party goes next to "fields": ')
  })

  test('that names a party role the form does not have gets no shape', async () => {
    expect(await messages({ 'parties.nobody': {} })).toEqual(['Unknown field(s): parties.nobody'])
  })

  test('never reaches the prototype of an object, however it is written', async () => {
    for (const key of [
      'parties.__proto__.polluted',
      '__proto__.polluted',
      'parties.client.__proto__.polluted',
      'constructor.prototype.polluted',
    ])
      expect((await messages({ [key]: 1 }))[0]).toContain('Unknown field(s)')
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  test('of any length is refused as a validation error', async () => {
    expect((await messages({ [`parties.client${'.a'.repeat(20_000)}`]: 1 }))[0]).toContain('Unknown field(s)')
  })

  test('that names nothing of the form gets no shape', async () => {
    expect(await messages({ 'office.street': 'x' })).toEqual(['Unknown field(s): office.street'])
    expect(await messages({ emial: 'x' })).toEqual(['Unknown field(s): emial'])
  })

  test('is accepted in the shape the refusal names', async () => {
    expect(
      await messages({ residence: { street: '1 Main St', city: 'Columbus' }, children: [{ name: 'Ana' }] }),
    ).toEqual([])
  })
})
