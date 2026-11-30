/**
 * Tests for code snippets in concepts/forms.mdx (Anatomy of a Form)
 */
import { describe, test, expect } from 'vitest'
import { a } from '@asterdoc/sdk'

describe('Forms Concept', () => {
  // ============================================================================
  // Fields
  // ============================================================================

  describe('fields', () => {
    const form = a
      .form()
      .name('application')
      .fields({
        fullName: { type: 'text', label: 'Full Name', required: true },
        age: { type: 'number', label: 'Age' },
        startDate: { type: 'date', label: 'Start Date' },
      })
      .build()

    test('defines form with typed fields', () => {
      expect(form.kind).toBe('form')
      expect(form.name).toBe('application')
      expect(Object.keys(form.fields!)).toEqual(['fullName', 'age', 'startDate'])
    })
  })

  // ============================================================================
  // Primitives
  // ============================================================================

  describe('primitives', () => {
    const form = a
      .form()
      .name('primitives-example')
      .fields({
        propertyAddress: { type: 'address', label: 'Property Address' },
        monthlyRent: { type: 'money', label: 'Monthly Rent' },
        tenantPhone: { type: 'phone', label: 'Phone Number' },
      })
      .build()

    test('defines form with primitive field types', () => {
      expect(form.fields!.propertyAddress.type).toBe('address')
      expect(form.fields!.monthlyRent.type).toBe('money')
      expect(form.fields!.tenantPhone.type).toBe('phone')
    })
  })

  // ============================================================================
  // Parties
  // ============================================================================

  describe('parties', () => {
    const form = a
      .form()
      .name('lease')
      .parties({
        landlord: a.party().label('Landlord'),
        tenant: a.party().label('Tenant').max(4),
      })
      .build()

    test('defines form with party roles', () => {
      expect(form.parties).toBeDefined()
      expect(Object.keys(form.parties!)).toEqual(['landlord', 'tenant'])
    })
  })

  // ============================================================================
  // Parts for other parties
  // ============================================================================

  describe('parts for other parties', async () => {
    const form = await a.form.load(
      a
        .form()
        .name('leave-request')
        .filledBy('employee')
        .parties({
          employee: a.party().label('Employee'),
          manager: a.party().label('Manager').filledBy('manager'),
        })
        .fields({
          startDate: a.field.date().label('First day of leave').required(),
          approved: a.field.boolean().label('Approved').required().filledBy('manager'),
        })
        .build(),
    )
    const data = { parties: { employee: { name: 'Dana Reyes' } }, fields: { startDate: '2027-03-01' } }

    test('a fill for the employee does not demand the manager part', () => {
      expect(form.fill(data, { context: { as: ['employee'] } }).isValid()).toBe(true)
    })

    test('a fill with no roles demands every part', () => {
      expect(form.fill(data).isValid()).toBe(false)
    })
  })

  // ============================================================================
  // Signatures
  // ============================================================================

  describe('signatures', () => {
    const form = a
      .form()
      .name('purchase')
      .parties({
        buyer: a.party().label('Buyer').signature({ required: true, witnesses: 1 }),
        seller: a.party().label('Seller').signature({ required: true }),
      })
      .build()

    test('defines signature requirements per party', () => {
      expect(form.parties!.buyer.signature).toBeDefined()
      expect(form.parties!.buyer.signature!.required).toBe(true)
      expect(form.parties!.seller.signature).toBeDefined()
    })
  })

  // ============================================================================
  // Annexes
  // ============================================================================

  describe('annexes', () => {
    const form = a
      .form()
      .name('lease-application')
      .annexes({
        photoId: a.annex().title('Photo ID').required(true),
        proofOfIncome: a.annex().title('Proof of Income').required(true),
      })
      .build()

    test('defines form with annexes', () => {
      expect(form.annexes).toBeDefined()
      expect(Object.keys(form.annexes!)).toEqual(['photoId', 'proofOfIncome'])
    })
  })
})
