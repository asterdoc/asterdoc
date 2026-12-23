import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { form } from '@/artifacts'
import type { Attestation, SealAdapter } from '@asterdoc/types'

const fixturePdf = new Uint8Array(
  readFileSync(join(__dirname, '..', 'artifacts', 'form', 'fixtures', 'one-field-form.pdf')),
)

/**
 * An attestation names its witness exactly once, and only a named witness
 * marks a party witnessed (types-006).
 */
const signable = async (witnesses = 0) => {
  const adapter: SealAdapter = {
    async convert() {
      return {
        pdf: fixturePdf,
        signatureMap: [
          {
            id: 'buyer-sig',
            signerIndex: 0,
            signerId: 'bea',
            type: 'signature',
            page: 1,
            x: 0,
            y: 0,
            width: 10,
            height: 10,
          },
        ],
      }
    },
  }
  return await (
    await form.load(
      form()
        .name('sale')
        .version('1.0.0')
        .title('Sale')
        .fields({ price: { type: 'number', label: 'Price' } })
        .parties({ buyer: { label: 'Buyer', partyType: 'person', signature: { required: true, witnesses } } })
        .inlineLayer('text', { mimeType: 'text/plain', text: 'Buyer {{parties.buyer.name}}' })
        .defaultLayer('text')
        .build(),
    )
  )
    .fill({})
    .setParty('buyer', { name: 'Bea Buyer' })
    .addSigner('bea', { person: { name: 'Bea Signer' } })
    .addSignatory('buyer', 'buyer-0', { signerId: 'bea' })
    .seal({ adapter })
}

const signature = { timestamp: '2026-09-24T00:00:00Z', method: 'typed' } as const
const attestsTo = [{ role: 'buyer', partyId: 'buyer-0', signerId: 'bea' }]
const wes = { id: 'wes', party: { name: 'Wes Witness' } }

describe('addAttestation', () => {
  test('rejects an attestation that names no witness, and the party stays unwitnessed', async () => {
    const form = await signable()
    const noWitness = { signature, attestsTo } as unknown as Attestation

    expect(() => form.addAttestation(noWitness)).toThrow('An attestation must name its witness')
    expect(form.getSignatureStatus('buyer').parties[0]?.witnessed).toBe(false)
  })

  test('rejects an attestation that names its witness both ways', async () => {
    const form = (await signable()).addWitness(wes)
    const both = { witnessId: 'wes', witness: wes, signature, attestsTo } as unknown as Attestation

    expect(() => form.addAttestation(both)).toThrow('names its witness once')
  })

  test('rejects a reference to an undeclared witness', async () => {
    const form = await signable()

    expect(() => form.addAttestation({ witnessId: 'nobody', signature, attestsTo })).toThrow(
      'Witness with ID "nobody" not found',
    )
  })

  test('a declared witness, by reference, marks the attested party witnessed', async () => {
    const form = (await signable()).addWitness(wes).addAttestation({ witnessId: 'wes', signature, attestsTo })

    expect(form.getSignatureStatus('buyer').parties[0]?.witnessed).toBe(true)
    expect(form.getAttestationsForParty('buyer', 'buyer-0')).toHaveLength(1)
  })

  test('an inline witness marks the attested party witnessed', async () => {
    const form = (await signable()).addAttestation({ witness: wes, signature, attestsTo })

    expect(form.getSignatureStatus('buyer').parties[0]?.witnessed).toBe(true)
  })

  test('two attestations of one witness are refused, and count as one witness', async () => {
    const form = (await signable(2))
      .captureSignature('buyer', 'buyer-0', 'bea', 'buyer-sig')
      .addWitness(wes)
      .addAttestation({ witnessId: 'wes', signature, attestsTo })
    expect(() => form.addAttestation({ witnessId: 'wes', signature, attestsTo })).toThrow(
      'witness "wes" already attests to signer "bea" of party "buyer-0" in role "buyer"',
    )
    const again = form.addAttestation({
      witnessId: 'wes',
      signature,
      attestsTo: [{ ...attestsTo[0]!, locationId: 'buyer-sig' }],
    })
    expect(again.getSignatureStatus('buyer').complete).toBe(false)
    expect(() => again.finalize()).toThrow('witnesses')

    const second = again.addAttestation({ witness: { id: 'una', party: { name: 'Una' } }, signature, attestsTo })
    expect(second.getSignatureStatus('buyer').complete).toBe(true)
    expect(second.finalize().phase).toBe('executed')
  })

  test.each([
    ['role', { role: 'seller' }, 'Role "seller" not found'],
    ['party', { partyId: 'buyer-7' }, 'party "buyer-7" not found'],
    ['signer', { signerId: 'mallory' }, 'Signer with ID "mallory" not found'],
    ['signing place', { locationId: 'page-9' }, 'location "page-9" not found in signatureMap'],
  ])('rejects a target whose %s the form does not have', async (_, change, message) => {
    const form = (await signable()).addWitness(wes)
    expect(() =>
      form.addAttestation({ witnessId: 'wes', signature, attestsTo: [{ ...attestsTo[0]!, ...change }] }),
    ).toThrow(message)
  })

  test('rejects an attestation of nothing, and one with no valid signature', async () => {
    const form = (await signable()).addWitness(wes)
    expect(() => form.addAttestation({ witnessId: 'wes', signature, attestsTo: [] })).toThrow('at least one signature')
    const unsigned = { witnessId: 'wes', signature: { method: 'typed' }, attestsTo } as unknown as Attestation
    expect(() => form.addAttestation(unsigned)).toThrow('witness signature is not valid')
  })

  test('rejects an inline witness that takes the id of somebody else', async () => {
    const form = (await signable()).addWitness(wes)
    const other = { id: 'wes', party: { name: 'Walt' } }
    expect(() => form.addAttestation({ witness: other, signature, attestsTo })).toThrow('already names another witness')
    expect(form.addAttestation({ witness: wes, signature, attestsTo }).attestations).toHaveLength(1)
  })
})
