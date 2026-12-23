import { describe, expect, it } from 'vitest'
import type { Form } from '@asterdoc/types'
import { validateFormData } from '@/validation/data'
import { validateFieldInput } from '@/validation/progressive'
import { canonicalizeFieldValue } from '@/validation/canonicalize'
import { address } from '@/primitives'

const form = {
  kind: 'form',
  name: 'move',
  version: '1.0.0',
  title: 'Move',
  fields: {
    home: { type: 'address', label: 'Home' },
    coded: { type: 'address', label: 'Coded', codes: true },
    secret: { type: 'address', label: 'Secret', sensitive: true },
    past: {
      type: 'list',
      label: 'Past',
      item: { type: 'fieldset', label: 'Row', fields: { place: { type: 'address', label: 'Place' } } },
    },
  },
} as unknown as Form

const line = { line1: '1 High Street', locality: 'Town' }
const check = (fields: Record<string, unknown>) => validateFormData(form, { fields })
const errors = (fields: Record<string, unknown>) =>
  (check(fields).errors ?? []).map(({ field, message }) => ({ field, message }))

describe('an address in a country', () => {
  it.each(['HK', 'AE', 'SG', 'IE', 'Hong Kong', 'Ireland'])(
    'that does not always use them may leave out region and postal code: %s',
    (country) => {
      expect(errors({ home: { ...line, country } })).toEqual([])
    },
  )

  it.each(['US', 'usa', 'United States', 'CA', 'AU', 'BR', 'CN', 'IN', 'MX'])(
    'that uses both must give a region and a postal code: %s',
    (country) => {
      expect(errors({ home: { ...line, country } }).map(({ field }) => field)).toEqual([
        'fields.home.region',
        'fields.home.postalCode',
      ])
      expect(errors({ home: { ...line, region: 'X', postalCode: '12345', country } })).toEqual([])
    },
  )

  it('that uses only a postal code must give only that', () => {
    expect(errors({ home: { ...line, country: 'DE' } })).toEqual([
      {
        field: 'fields.home.postalCode',
        message: 'Missing required field: fields.home.postalCode. An address in DE needs a postal code.',
      },
    ])
  })

  it('inside a list row is checked too, along with every other error', () => {
    expect(
      errors({ past: [{ place: { ...line, country: 'HK' } }, { place: { ...line, region: 'TX', country: 'US' } }] }),
    ).toEqual([
      {
        field: 'fields.past.1.place.postalCode',
        message: 'Missing required field: fields.past.1.place.postalCode. An address in US needs a postal code.',
      },
    ])
    expect(errors({ home: { line1: '1 High Street', region: 'TX', country: 'US' } }).map(({ field }) => field)).toEqual(
      ['fields.home.locality', 'fields.home.postalCode'],
    )
  })

  it('is not named when the address is sensitive', () => {
    expect(errors({ secret: { ...line, country: 'DE' } })[0]?.message).toBe(
      'Missing required field: fields.secret.postalCode. An address in its country needs a postal code.',
    )
  })
})

describe('an address given on its own', () => {
  const missing = (fieldPath: string, value: unknown) =>
    validateFieldInput(form, { fieldPath, value }).errors?.map(({ field }) => field)

  it('needs what the whole form would ask of it', () => {
    const american = { ...line, region: 'TX', country: 'US' }
    expect(missing('home', american)).toEqual(['fields.home.postalCode'])
    expect(missing('past.1.place', american)).toEqual(['fields.past.1.place.postalCode'])
    expect(missing('past.1', { place: american })).toEqual(['fields.past.1.place.postalCode'])
    expect(missing('past', [{ place: american }])).toEqual(['fields.past.0.place.postalCode'])
    expect(missing('home', { ...american, postalCode: '78701' })).toBeUndefined()
    expect(missing('home', { ...line, country: 'AE' })).toBeUndefined()
  })

  it('may be given one member at a time', () => {
    expect(missing('coded.country', 'US')).toBeUndefined()
    expect(missing('home.postalCode', '78701')).toBeUndefined()
  })
})

describe('the letters of a postal code', () => {
  const canadian = { ...line, region: 'ON', postalCode: 'k1a 0b1', country: 'CA' }

  it('are stored in capitals, with and without place codes', () => {
    for (const key of ['home', 'coded']) {
      const result = check({ [key]: canadian })
      expect(result.errors).toBeNull()
      expect(result.data).toMatchObject({ fields: { [key]: { postalCode: 'K1A 0B1' } } })
    }
    expect(address(canadian).postalCode).toBe('K1A 0B1')
    expect(
      address().line1('1 High Street').locality('London').postalCode('sw1a 2aa').country('GB').build().postalCode,
    ).toBe('SW1A 2AA')
  })

  it('leave the rest of a partial address patch as given', () => {
    const field = form.fields!.home!
    expect(canonicalizeFieldValue(field, { postalCode: 'k1a 0b1' }, { mode: 'progressive' })).toEqual({
      success: true,
      value: { postalCode: 'K1A 0B1' },
    })
    expect(canonicalizeFieldValue(field, { country: 'Canada' }, { mode: 'progressive' })).toEqual({
      success: true,
      value: { country: 'Canada' },
    })
  })
})
