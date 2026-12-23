import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { bundle, form, FormRuleViolationError, FormValidationError, runtimeFormFromJSON, sealBundle } from '@/index'
import type { SealAdapter } from '@asterdoc/types'

const pdf = new Uint8Array(readFileSync(join(__dirname, 'fixtures', 'large-contract.pdf')))
const adapter: SealAdapter = { convert: async () => ({ pdf }) }

const sale = async () =>
  await form.load(
    form()
      .name('sale')
      .version('1.0.0')
      .title('Sale')
      .fields({
        offer: { type: 'number', label: 'Offer', required: true, filledBy: 'buyer' },
        ask: { type: 'number', label: 'Ask', required: true, filledBy: 'seller' },
      })
      .rules({ met: { expr: 'fields.offer >= fields.ask', message: 'The offer is below the ask.' } })
      .parties({
        buyer: { label: 'Buyer', partyType: 'person', filledBy: 'buyer', signature: { required: true } },
        seller: { label: 'Seller', partyType: 'person', filledBy: 'seller', signature: { required: true } },
      })
      .inlineLayer('md', {
        mimeType: 'text/markdown',
        text: 'Offer {{fields.offer}}',
        signatures: Object.fromEntries(
          ['buyer', 'seller'].map((role, index) => [
            role,
            {
              party: { role },
              type: 'signature' as const,
              placement: { page: 1, x: 10, y: 10 + 40 * index, width: 100, height: 20 },
            },
          ]),
        ),
      })
      .defaultLayer('md')
      .build(),
  )

const forBuyer = async () =>
  (await sale()).fill({ fields: { offer: 5 }, parties: { buyer: { name: 'Bea' } } }, { context: { as: ['buyer'] } })

describe('signing a draft that was filled for one role', () => {
  test('is refused while the rest of the form is empty, and the error names the option', async () => {
    const draft = await forBuyer()
    expect(draft.validate().valid).toBe(true)
    for (const sign of [
      async () => draft.prepareForSigning(),
      async () => await draft.prepareSeal({ adapter }),
      async () => await draft.seal({ adapter }),
    ]) {
      const refused = sign()
      await expect(refused).rejects.toBeInstanceOf(FormValidationError)
      await expect(refused).rejects.toThrow('This draft was filled for "buyer" only')
      await expect(refused).rejects.toThrow('ask')
    }
  })

  test('is refused when a rule over the whole form fails', async () => {
    const draft = (await sale()).fill(
      { fields: { offer: 5 }, parties: { buyer: { name: 'Bea' } } },
      { context: { as: ['buyer'] } },
    )
    const json = draft.toJSON()
    const whole = await runtimeFormFromJSON({
      ...json,
      fields: { offer: 5, ask: 9 },
      parties: { ...json.parties, seller: { id: 'seller-0', name: 'Sol' } },
    } as never)
    if (whole.phase !== 'draft') throw new Error('expected a draft')
    expect(() => whole.prepareForSigning()).toThrow(FormRuleViolationError)
  })

  test('signs what the role answers with partial, and the record keeps the role', async () => {
    const draft = await forBuyer()
    const sealed = await draft.seal({ adapter, partial: true })
    expect(sealed.context.as).toEqual(['buyer'])
    expect(sealed.sealWarnings).toEqual(['slot "seller" skipped: seller[0] is not filled'])
    expect(draft.prepareForSigning({ partial: true }).phase).toBe('signable')
    expect((await draft.prepareSeal({ adapter, partial: true })).signatureMap.map(({ id }) => id)).toEqual(['buyer'])
  })

  test('signs the whole form once the other role is there, and the record names no role', async () => {
    const json = (await forBuyer()).toJSON()
    const draft = await runtimeFormFromJSON({
      ...json,
      fields: { offer: 5, ask: 4 },
      parties: { ...json.parties, seller: { id: 'seller-0', name: 'Sol' } },
    } as never)
    if (draft.phase !== 'draft') throw new Error('expected a draft')
    const sealed = await draft.seal({ adapter })
    expect(sealed.context).toEqual({ asOf: draft.context.asOf })
    expect(sealed.signatureMap?.map(({ id }) => id)).toEqual(['buyer', 'seller'])
  })

  test('is refused inside a bundle too, unless the bundle is told partial', async () => {
    const definition = bundle()
      .name('packet')
      .version('1.0.0')
      .inline('sale', await sale())
      .build()
    const draft = await forBuyer()
    const packet = definition.prepare({ sale: draft })
    expect(() => packet.prepareForSigning()).toThrow('This draft was filled for "buyer" only')
    expect(packet.prepareForSigning({ partial: true }).phase).toBe('signable')

    const contents = { sale: draft }
    await expect(sealBundle(definition.toJSON(), { contents, adapter })).rejects.toThrow('filled for "buyer" only')
    const sealed = await sealBundle(definition.toJSON(), { contents, adapter, partial: true })
    expect(sealed.signatureMap.map(({ slot }) => slot)).toEqual(['buyer'])
  })
})
