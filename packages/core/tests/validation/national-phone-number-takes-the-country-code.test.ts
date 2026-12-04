import { describe, expect, test } from 'vitest'
import { form } from '@/artifacts'

const load = async (fields: Record<string, unknown>) =>
  await form.load({ kind: 'form', name: 'contact', version: '1.0.0', fields } as any)

const numberOf = async (fields: Record<string, unknown>, number: string) => {
  const filled = (await load(fields)).safeFill({ fields: { phone: { number } } } as never)
  return filled.success ? (filled.data as any).fields.phone.number : undefined
}

const open = { type: 'phone', label: 'Telephone' }
const us = { ...open, countryCode: '1' }
const state = { type: 'region', label: 'State', country: 'US' }

describe('the listing of a phone field', () => {
  const inputOf = async (fields: Record<string, unknown>) =>
    (await load(fields))
      .fill()
      .getFillBatch()
      .open.find((target) => target.key === 'phone')!.input

  test('says what happens to a number with no country code in this field', async () => {
    expect(await inputOf({ phone: us })).toContain('takes +1, the only code this field accepts')
    expect(await inputOf({ phone: open, other: us, state })).toContain('with no country code is refused')
  })
})

describe('a phone number given with no country code', () => {
  test('takes the country code of its own field, however it is punctuated', async () => {
    for (const number of ['6145550142', '(614) 555-0142', '614.555.0142', '614 555 0142'])
      expect(await numberOf({ phone: us }, number)).toBe('+16145550142')
    expect(await numberOf({ phone: { ...open, countryCode: '44' }, state }, '020 7946 0958')).toBe('+442079460958')
  })

  test('takes the code through fieldsets and lists', async () => {
    const filled = (
      await load({
        calls: { type: 'list', label: 'Calls', item: { type: 'fieldset', fields: { phone: us } } },
      })
    ).safeFill({ fields: { calls: [{ phone: { number: '614-555-0142' } }] } } as never)
    expect(filled.success && (filled.data as any).fields.calls[0].phone.number).toBe('+16145550142')
  })

  test('is refused in a field open to every country, whatever the other fields of the form say', async () => {
    for (const number of ['3012345678', '55 1234 5678', '6145550142'])
      expect(await numberOf({ phone: open, other: us, state }, number)).toBeUndefined()
  })

  test('is refused when it is not a number of the country of its field', async () => {
    expect(await numberOf({ phone: us }, '555-0142')).toBeUndefined()
    expect(await numberOf({ phone: us }, 'call me')).toBeUndefined()
  })

  test('leaves an international number as it is in an open field, and refuses another country in a US field', async () => {
    expect(await numberOf({ phone: open, other: us }, '+442079460958')).toBe('+442079460958')
    expect(await numberOf({ phone: us }, '+442079460958')).toBeUndefined()
  })
})
