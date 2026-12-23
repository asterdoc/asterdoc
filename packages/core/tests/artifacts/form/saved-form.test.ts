import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { FormValidationError, runtimeFormFromJSON, SealMismatchError, verifySeal } from '@/index'
import { form } from '@/artifacts'
import type { SealAdapter } from '@asterdoc/types'

const pdf = new Uint8Array(readFileSync(join(__dirname, 'fixtures', 'large-contract.pdf')))
const adapter: SealAdapter = { convert: async () => ({ pdf }) }
const at = '2026-12-21T10:00:00Z'
const roundTrip = (value: { toJSON(): unknown }) => JSON.parse(JSON.stringify(value.toJSON()))

const sale = async () =>
  await form.load(
    form()
      .name('sale')
      .version('1.0.0')
      .title('Sale')
      .fields({
        price: { type: 'money', label: 'Price', required: true },
        note: { type: 'text', label: 'Note', default: 'none' },
      })
      .parties({
        buyer: { label: 'Buyer', partyType: 'person', signature: { required: true } },
        seller: { label: 'Seller', partyType: 'organization', signature: { required: true, witnesses: 1 } },
      })
      .annexes({ deed: { title: 'Deed' } })
      .inlineLayer('md', {
        mimeType: 'text/markdown',
        text: 'Sale at {{fields.price}}.',
        signatures: {
          buyer: {
            party: { role: 'buyer' },
            type: 'signature',
            placement: { page: 1, x: 10, y: 10, width: 100, height: 20 },
          },
          seller: {
            party: { role: 'seller' },
            type: 'signature',
            placement: { page: 1, x: 10, y: 50, width: 100, height: 20 },
          },
        },
      })
      .defaultLayer('md')
      .build(),
  )

const draft = async () =>
  (await sale())
    .fill({
      fields: { price: { amount: 100, currency: 'USD' } },
      parties: { buyer: { name: 'Bea' }, seller: { name: 'Acme', legalName: 'Acme Inc.' } },
      annexes: { deed: { name: 'deed.pdf', mimeType: 'application/pdf' } },
    })
    .addSigner('ceo', { person: { name: 'Cy' } })
    .addSignatory('seller', 'seller-0', { signerId: 'ceo', capacity: 'CEO' })

const sealed = async () => await (await draft()).seal({ adapter })
const executed = async () =>
  (await sealed())
    .captureSignature('buyer', 'buyer-0', 'buyer-0', 'buyer', { timestamp: at })
    .captureSignature('seller', 'seller-0', 'ceo', 'seller', { timestamp: at })
    .addWitness({ id: 'w', party: { name: 'Wes' } })
    .addAttestation({
      witnessId: 'w',
      signature: { timestamp: at, method: 'typed' },
      attestsTo: [{ role: 'seller', partyId: 'seller-0', signerId: 'ceo', locationId: 'seller' }],
    })
    .finalize()

const problemsOf = async (json: never) => {
  try {
    await runtimeFormFromJSON(json)
  } catch (error) {
    if (error instanceof FormValidationError) return error.errors.map(({ field }) => field)
    throw error
  }
  return []
}

describe('loading a saved form', () => {
  test.each([
    ['draft', draft],
    ['unsealed signable', async () => (await draft()).prepareForSigning()],
    ['sealed', sealed],
    ['executed', executed],
  ] as const)('gives back a %s form as it was saved, time after time', async (_, make) => {
    const saved = roundTrip(await make())
    const once = roundTrip(await runtimeFormFromJSON(saved))
    expect(once).toEqual(saved)
    expect(roundTrip(await runtimeFormFromJSON(once))).toEqual(saved)
  })

  test('refuses an unknown phase and an executed form with no execution time', async () => {
    const json = roundTrip(await executed())
    await expect(runtimeFormFromJSON({ ...json, phase: 'banana' })).rejects.toThrow('unknown phase "banana"')
    await expect(runtimeFormFromJSON({ ...json, executedAt: undefined })).rejects.toThrow('needs executedAt')
    await expect(runtimeFormFromJSON({ ...json, executedAt: 'yesterday' })).rejects.toThrow('needs executedAt')
  })

  test('refuses a draft that carries a seal', async () => {
    const json = roundTrip(await sealed())
    await expect(runtimeFormFromJSON({ ...json, phase: 'draft' })).rejects.toThrow('a draft form has no seal')
  })

  test('names every part of an unsealed form that the form itself would not take', async () => {
    const json = roundTrip((await draft()).prepareForSigning())
    json.fields.price = { amount: 'lots', currency: 'USD' }
    json.annexes = { deed: { name: 5 } }
    json.signers.ghost = { person: {} }
    json.signatories.buyer = { 'buyer-0': [{ signerId: 'nobody' }] }
    json.captures = [
      { role: 'buyer', partyId: 'buyer-9', signerId: 'ceo', locationId: 'x', type: 'signature', timestamp: at },
    ]
    json.witnesses = ['Wes']
    json.targetLayer = 'pdf'
    const fields = await problemsOf(json as never)
    for (const part of [
      'fields.price',
      'annexes.deed',
      'signers.ghost',
      'signatories.buyer',
      'captures[0]',
      'witnesses[0]',
      'targetLayer',
    ]) {
      expect(
        fields.some((field) => field.startsWith(part)),
        part,
      ).toBe(true)
    }
  })

  test('refuses a capture with no real time, and the same capture twice', async () => {
    const json = roundTrip(await executed())
    const [capture] = json.captures
    expect(await problemsOf({ ...json, captures: [{ ...capture, timestamp: 'noon' }] } as never)).toContain(
      'captures[0]',
    )
    expect(await problemsOf({ ...json, captures: [...json.captures, capture] } as never)).toEqual(['captures[2]'])
  })

  test('refuses an executed form whose signatures are not complete', async () => {
    const json = roundTrip(await executed())
    await expect(runtimeFormFromJSON({ ...json, captures: [json.captures[0]] })).rejects.toThrow(
      'Invalid executed form: Cannot finalize',
    )
    await expect(runtimeFormFromJSON({ ...json, attestations: [] })).rejects.toThrow('Invalid executed form')
  })
})

type Json = Record<string, any>
const changes: [string, (json: Json) => void][] = [
  ['an answer', (json) => (json.fields.price.amount = 1)],
  ['a party', (json) => (json.parties.buyer.name = 'Bob')],
  ['an annex', (json) => (json.annexes.deed.name = 'other.pdf')],
  ['a signer', (json) => (json.signers.ceo.person.name = 'Mallory')],
  ['a signatory', (json) => (json.signatories.seller['seller-0'][0].capacity = 'Owner')],
  ['the signature map', (json) => (json.signatureMap[0].page = 9)],
  ['the PDF hash', (json) => (json.canonicalPdfHash = `sha256:${'0'.repeat(64)}`)],
  ['the clock', (json) => (json.context.asOf = { date: '2020-01-01', datetime: '2020-01-01T00:00:00.000Z' })],
  ['what the seal did not cover', (json) => (json.integrity.uncovered = [])],
]

describe('a sealed form that was changed after it was saved', () => {
  test.each(changes)('does not load when the change is in %s', async (_, change) => {
    for (const make of [sealed, executed]) {
      const json = roundTrip(await make())
      change(json)
      const loading = runtimeFormFromJSON(json as never)
      await expect(loading).rejects.toBeInstanceOf(SealMismatchError)
      await expect(loading).rejects.toMatchObject({ mismatches: [{ part: 'record' }] })
    }
  })

  test('does not load when the change is in the form definition', async () => {
    const json = roundTrip(await sealed())
    json.form.title = 'Gift'
    await expect(runtimeFormFromJSON(json)).rejects.toMatchObject({ mismatches: [{ part: 'definition' }] })
  })

  test.each(['integrity', 'signatureMap', 'canonicalPdfHash'])('does not load without its %s', async (part) => {
    const json = roundTrip(await sealed())
    delete json[part]
    await expect(runtimeFormFromJSON(json)).rejects.toMatchObject({ mismatches: [{ part: 'seal' }] })
  })

  test('does not load without its record hash', async () => {
    const json = roundTrip(await sealed())
    delete json.integrity.recordHash
    await expect(runtimeFormFromJSON(json)).rejects.toThrow('integrity.recordHash missing')
  })
})

describe('verifySeal', () => {
  test('finds nothing on a sealed or executed form and its stored PDF, also after captures', async () => {
    const form = await sealed()
    const bytes = form.canonicalPdfBytes!
    expect(await verifySeal(form, bytes)).toEqual({ valid: true, mismatches: [] })
    const done = await executed()
    expect(await verifySeal(roundTrip(done), done.canonicalPdfBytes!)).toEqual({ valid: true, mismatches: [] })
    expect(await verifySeal(form, bytes, { recordHash: form.integrity!.recordHash })).toMatchObject({ valid: true })
  })

  test('names each part that does not match', async () => {
    const form = await sealed()
    const json = roundTrip(form)
    json.form.title = 'Gift'
    json.fields.price.amount = 1
    const { valid, mismatches } = await verifySeal(json, new Uint8Array([1, 2, 3]))
    expect(valid).toBe(false)
    expect(mismatches.map(({ part }) => part)).toEqual(['definition', 'record', 'pdf'])
  })

  test('finds a form sealed again after a change only with the record hash kept elsewhere', async () => {
    const original = await sealed()
    const forged = await (await draft()).update({ parties: { buyer: { name: 'Bob' } } }).seal({ adapter })
    expect((await verifySeal(forged, forged.canonicalPdfBytes!)).valid).toBe(true)
    const kept = await verifySeal(forged, forged.canonicalPdfBytes!, { recordHash: original.integrity!.recordHash })
    expect(kept.mismatches).toEqual([
      { part: 'record', message: 'integrity.recordHash is not the record hash you kept' },
    ])
  })

  test('says so when the form was never sealed', async () => {
    const { valid, mismatches } = await verifySeal((await draft()).prepareForSigning(), pdf)
    expect(valid).toBe(false)
    expect(mismatches).toEqual([{ part: 'seal', message: 'the form is not sealed' }])
  })
})
