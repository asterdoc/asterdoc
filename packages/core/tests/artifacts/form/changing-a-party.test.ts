import { describe, expect, test } from 'vitest'
import { form } from '@/artifacts'

const deed = async () =>
  await form.load(
    form()
      .name('deed')
      .version('1.0.0')
      .title('Deed')
      .fields({ home: { type: 'address', label: 'Home' } })
      .parties({
        buyer: { label: 'Buyer', partyType: 'any', signature: { required: true } },
        tenant: { label: 'Tenant', partyType: 'person', max: 3 },
      })
      .annexes({ id: { title: 'ID' } })
      .build(),
  )

const john = { name: 'John Doe' }
const mary = { name: 'Mary Major' }
const acme = { name: 'Acme', legalName: 'Acme Inc.', taxId: '12-3456789' }

const signedFor = async (parties: Record<string, unknown>) => {
  const filled = (await deed()).fill({ parties } as never).addSigner('s1', { person: john })
  return filled
}

describe('update() with a party or an annex', () => {
  test('replaces the party, so a person keeps nothing of the organization before', async () => {
    const draft = (await signedFor({ buyer: acme })).update({ parties: { buyer: mary } })
    expect(draft.getParty('buyer')).toEqual({ id: 'buyer-0', name: 'Mary Major' })
  })

  test('replaces the annex, so the new file does not carry the checksum of the old one', async () => {
    const checksum = `sha256:${'a'.repeat(64)}`
    const draft = (await deed())
      .fill({ annexes: { id: { name: 'old.pdf', mimeType: 'application/pdf', checksum } } })
      .update({ annexes: { id: { name: 'new.png', mimeType: 'image/png' } } })
    expect(draft.getAnnex('id')).toEqual({ name: 'new.png', mimeType: 'image/png' })
  })

  test('leaves the roles and annexes the patch does not name as they are', async () => {
    const draft = (await signedFor({ buyer: john, tenant: [mary] })).update({ parties: { buyer: acme } })
    expect(draft.getParties('tenant').map(({ name }) => name)).toEqual(['Mary Major'])
  })

  test('still merges a field of several members', async () => {
    const draft = (await deed())
      .fill({
        fields: { home: { line1: '1 Main St', locality: 'Austin', region: 'TX', postalCode: '78701', country: 'US' } },
      })
      .update({ fields: { home: { line1: '2 Main St' } } } as never)
    expect(draft.fields.home).toMatchObject({ line1: '2 Main St', locality: 'Austin' })
  })
})

describe('a signatory signs for one party', () => {
  const johnForBuyer = async () =>
    (await signedFor({ buyer: john, tenant: [john, mary] })).addSignatory('buyer', 'buyer-0', { signerId: 's1' })

  test('and is dropped when update() puts somebody else at that position', async () => {
    const draft = (await johnForBuyer()).update({ parties: { buyer: mary } })
    expect(draft.getSignatories('buyer', 'buyer-0')).toEqual([])
    expect(draft.hasSigner('s1')).toBe(true)
  })

  test('and is dropped when setParty() does', async () => {
    const draft = (await johnForBuyer()).setParty('buyer', mary)
    expect(draft.getSignatories('buyer', 'buyer-0')).toEqual([])
  })

  test('and stays when the party is given again unchanged, or another role changes', async () => {
    const draft = (await johnForBuyer()).update({ parties: { buyer: john } }).setParty('tenant', [mary])
    expect(draft.getSignatories('buyer', 'buyer-0')).toEqual([{ signerId: 's1' }])
  })

  test('and is dropped for the party that setParty() leaves out of a list', async () => {
    const draft = (await signedFor({ tenant: [john, mary] }))
      .addSignatory('tenant', 'tenant-0', { signerId: 's1' })
      .setParty('tenant', [mary])
    expect(draft.signatories).toEqual({})
  })

  test('and moves with the party when an earlier party is removed or another is added', async () => {
    const draft = (await signedFor({ tenant: [mary, john] }))
      .addSignatory('tenant', 'tenant-1', { signerId: 's1' })
      .removeParty('tenant', 0)
      .addParty('tenant', mary)
    expect(draft.getSignatories('tenant', 'tenant-0')).toEqual([{ signerId: 's1' }])
    expect(draft.getSignatories('tenant', 'tenant-1')).toEqual([])
  })
})
