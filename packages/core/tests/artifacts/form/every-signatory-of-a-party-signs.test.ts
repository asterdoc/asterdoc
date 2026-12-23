import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import type { SigningField } from '@asterdoc/types'
import { form, runtimeFormFromJSON, SealConfigError } from '@/artifacts'

const pdf = new Uint8Array(readFileSync(join(__dirname, 'fixtures', 'one-field-form.pdf')))

const company = async (required = true) =>
  (
    await form.load({
      kind: 'form',
      name: 'lease',
      version: '1.0.0',
      parties: { owner: { label: 'Owner', partyType: 'organization', signature: { required } } },
      layers: { md: { kind: 'inline', mimeType: 'text/markdown', text: 'Signed by {{signedCount("owner")}}' } },
      defaultLayer: 'md',
    })
  )
    .fill({ parties: { owner: { name: 'Acme', legalName: 'Acme' } } })
    .addSigner('ann', { person: { name: 'Ann' } })
    .addSigner('ben', { person: { name: 'Ben' } })
    .addSignatory('owner', 'owner-0', { signerId: 'ann' })
    .addSignatory('owner', 'owner-0', { signerId: 'ben' })

const field = (signerId: string, signerIndex: number, type: SigningField['type'] = 'signature'): SigningField => ({
  id: `${signerId}-${type}`,
  signerIndex,
  signerId,
  type,
  page: 1,
  x: 10,
  y: 10 + signerIndex * 50,
  width: 100,
  height: 20,
})
const reporting = (signatureMap: SigningField[]) => ({ adapter: { convert: async () => ({ pdf, signatureMap }) } })

describe('a party with two signatories', () => {
  test('has signed when both have, and the form is not executed before that', async () => {
    const one = (await company()).prepareForSigning().captureSignature('owner', 'owner-0', 'ann', 'here')
    expect(one.getSignatureStatus('owner')).toMatchObject({ collected: 0, complete: false })
    expect(() => one.finalize()).toThrow('required signatures')
    expect(await one.render()).toContain('Signed by 0')

    const both = one.captureSignature('owner', 'owner-0', 'ben', 'there')
    expect(both.getSignatureStatus('owner')).toMatchObject({
      collected: 1,
      complete: true,
      parties: [{ partyId: 'owner-0', hasSignatory: true, hasCapture: true }],
    })
    expect(await both.render()).toContain('Signed by 1')
    expect(both.finalize().phase).toBe('executed')
  })

  test('does not load as executed with one of the two signatures', async () => {
    const executed = (await company())
      .prepareForSigning()
      .captureSignature('owner', 'owner-0', 'ann', 'here')
      .captureSignature('owner', 'owner-0', 'ben', 'there')
      .finalize()
    const saved = JSON.parse(JSON.stringify(executed.toJSON()))
    expect((await runtimeFormFromJSON(saved)).phase).toBe('executed')
    saved.captures.pop()
    await expect(runtimeFormFromJSON(saved)).rejects.toThrow('required signatures')
  })

  test('may finalize without signatures when the role need not sign', async () => {
    expect((await company(false)).prepareForSigning().finalize().phase).toBe('executed')
  })
})

describe('the signature map an adapter reports', () => {
  test('is refused by seal() when it names a signer the form does not have', async () => {
    const refused = (await company()).seal(reporting([field('ann', 0), field('ben', 1), field('nobody', 2)]))
    await expect(refused).rejects.toBeInstanceOf(SealConfigError)
    await expect(refused).rejects.toThrow('signatureMap[2]: signer "nobody" is not a signer of this form')
  })

  test('is refused when it has no signature field for a signatory who must sign', async () => {
    const refused = (await company()).seal(reporting([field('ann', 0), field('ben', 1, 'initials')]))
    await expect(refused).rejects.toThrow('signer "ben" of party "owner-0" must sign and has no signature field')
  })

  test('is kept when every signatory has a field, and the sealed form loads and is executed', async () => {
    const sealed = await (await company()).seal(reporting([field('ann', 0), field('ben', 1)]))
    const loaded = await runtimeFormFromJSON(JSON.parse(JSON.stringify(sealed.toJSON())))
    if (loaded.phase !== 'signable') throw new Error('expected a signable form')
    const signed = loaded
      .captureSignature('owner', 'owner-0', 'ann', 'ann-signature')
      .captureSignature('owner', 'owner-0', 'ben', 'ben-signature')
    expect(signed.finalize().phase).toBe('executed')
  })

  test('may be empty, for a document that is signed outside the form', async () => {
    expect((await (await company()).seal(reporting([]))).signatureMap).toEqual([])
  })
})
