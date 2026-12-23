import { describe, expect, it } from 'vitest'
import { AddressSchema, FormFieldSchema } from '../src/zod'

const accepts = (field: Record<string, unknown>) => FormFieldSchema.safeParse({ label: 'Field', ...field }).success

describe('field limits', () => {
  it('checks a rating bound against the default of the bound it leaves out', () => {
    expect(accepts({ type: 'rating', min: 6 })).toBe(false)
    expect(accepts({ type: 'rating', max: 0 })).toBe(false)
    expect(accepts({ type: 'rating', min: 6, max: 10 })).toBe(true)
    expect(accepts({ type: 'rating', max: 10 })).toBe(true)
    expect(accepts({ type: 'rating' })).toBe(true)
  })

  it('takes percentage bounds below 0 and above 100', () => {
    expect(accepts({ type: 'percentage', min: -20, max: 500 })).toBe(true)
  })

  it('takes an option label of up to 1000 characters', () => {
    const option = (length: number) => ({ type: 'enum', enum: [{ value: 'a', label: 'x'.repeat(length) }] })
    expect(accepts(option(1000))).toBe(true)
    expect(accepts(option(1001))).toBe(false)
  })
})

describe('AddressSchema', () => {
  const address = { line1: '1 Queens Road', locality: 'Hong Kong', country: 'HK' }

  it('takes an address with no region and no postal code', () => {
    expect(AddressSchema.safeParse(address).success).toBe(true)
  })

  it('still checks a region or postal code that is given', () => {
    expect(AddressSchema.safeParse({ ...address, region: '' }).success).toBe(false)
    expect(AddressSchema.safeParse({ ...address, postalCode: 'k1a 0b1' }).success).toBe(false)
    expect(AddressSchema.safeParse({ ...address, postalCode: 'K1A 0B1' }).success).toBe(true)
  })
})
