import { describe, expect, it } from 'vitest'
import { executeUpdateFill, executeValidateInput } from '../src'

const artifact = {
  kind: 'form',
  name: 'move',
  title: 'Move',
  fields: { home: { type: 'address', required: true }, rent: { type: 'money' }, note: { type: 'text' } },
  layers: { text: { kind: 'inline', mimeType: 'text/plain', text: '{{fields.note}}' } },
  defaultLayer: 'text',
}
const source = { source: 'artifact' as const, artifact }
const incomplete = { line1: '1 Main St', locality: 'Austin', country: 'US' }
const complete = { ...incomplete, region: 'TX', postalCode: '78701' }
const update = (data: object, patch: object) =>
  executeUpdateFill({ ...source, data: { fields: data }, patch: { fields: patch } })

describe('update_fill', () => {
  it.each([
    ['an address without the members its country needs', { home: incomplete }, 'region'],
    ['an address without a city', { home: { line1: '1 Main St', country: 'AE' } }, 'locality'],
    ['an amount without a currency', { rent: { amount: 5 } }, 'currency'],
  ])('refuses %s, and names what is missing', async (_case, patch, missing) => {
    const result = await update({ note: 'x' }, patch)
    expect(result.accepted).toBe(false)
    expect(result.data).toBeUndefined()
    expect(JSON.stringify(result.errors)).toContain(missing)
  })

  it('refuses a change of country that leaves the address incomplete', async () => {
    const result = await update({ home: { ...incomplete, country: 'AE' } }, { home: { country: 'US' } })
    expect(result.accepted).toBe(false)
  })

  it('takes one member of an address that is complete, and takes its own result back', async () => {
    const first = await update({ home: complete }, { home: { line1: '2 Main St' } })
    expect(first).toMatchObject({ accepted: true, data: { fields: { home: { ...complete, line1: '2 Main St' } } } })
    const second = await executeUpdateFill({ ...source, data: first.data, patch: { fields: { note: 'y' } } })
    expect(second).toMatchObject({ accepted: true, complete: true })
  })
})

it('validate_input refuses an address without the members its country needs', async () => {
  const check = (value: object) => executeValidateInput({ ...source, target: 'field', field_path: 'home', value })
  expect(await check(incomplete)).toMatchObject({
    valid: false,
    errors: [{ path: ['fields', 'home', 'region'] }, { path: ['fields', 'home', 'postalCode'] }],
  })
  expect(await check(complete)).toMatchObject({ valid: true })
  expect(await check({ ...incomplete, country: 'AE' })).toMatchObject({ valid: true })
})
