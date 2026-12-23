import { describe, expect, it } from 'vitest'
import type { Form } from '@asterdoc/types'
import { validateFormData } from '@/validation/data'

const accepts = (field: Record<string, unknown>, value: number) =>
  validateFormData(
    {
      kind: 'form',
      name: 'x',
      version: '1.0.0',
      title: 'X',
      fields: { a: { label: 'A', ...field } },
    } as unknown as Form,
    { fields: { a: value } },
  ).success

describe('the bounds of a field that states none', () => {
  it('are 1 to 5 in steps of 1 for a rating', () => {
    expect([0, 1, 3, 3.5, 5, 6, 99].filter((value) => accepts({ type: 'rating' }, value))).toEqual([1, 3, 5])
  })

  it('are replaced one by one by what a rating states', () => {
    expect(accepts({ type: 'rating', max: 10 }, 10)).toBe(true)
    expect(accepts({ type: 'rating', max: 10 }, 0)).toBe(false)
    expect(accepts({ type: 'rating', min: 0 }, 0)).toBe(true)
    expect(accepts({ type: 'rating', step: 0.5 }, 3.5)).toBe(true)
  })

  it('do not limit a percentage, whose stated bounds do', () => {
    expect(accepts({ type: 'percentage' }, 500)).toBe(true)
    expect(accepts({ type: 'percentage' }, -20)).toBe(true)
    expect(accepts({ type: 'percentage', precision: 2 }, 6.875)).toBe(true)
    expect(accepts({ type: 'percentage', max: 100 }, 101)).toBe(false)
  })
})
