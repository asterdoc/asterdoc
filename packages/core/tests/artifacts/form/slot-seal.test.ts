import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test, expect } from 'vitest'
import { form, SealConfigError } from '@/artifacts'
import type { SealAdapter, SealAdapterRequest, SignatureSlot } from '@asterdoc/types'

/**
 * Signature-slot sealing: one `signatures` map per layer, one engine
 * for absolute, anchor, and (later) auto placements. These tests encode the
 * fail-loud contract: authoring mistakes throw before any conversion runs,
 * with every problem named.
 */
describe('Signature slots', () => {
  const contractPdf = new Uint8Array(readFileSync(join(__dirname, 'fixtures', 'large-contract.pdf')))

  const pureConverter: SealAdapter = {
    convert: async () => ({ pdf: contractPdf }),
  }

  const buildForm = async (slots: Record<string, SignatureSlot>) =>
    await form.load(
      form()
        .name('slot-contract')
        .version('1.0.0')
        .title('Slot Contract')
        .fields({ amount: { type: 'number', label: 'Amount', required: true } })
        .parties({
          client: { label: 'Client', partyType: 'person', signature: { required: true } },
          witness: { label: 'Witness', partyType: 'person' },
        })
        .inlineLayer('md', {
          mimeType: 'text/markdown',
          text: 'Agreement.\n\nWitnessed by: ____\n',
          signatures: slots,
        })
        .defaultLayer('md')
        .build(),
    )

  const fillAndSign = (draft: ReturnType<Awaited<ReturnType<typeof buildForm>>['fill']>) =>
    draft
      .addSigner('client-signer', { person: { name: 'Cleo Client' } })
      .addSignatory('client', 'client-0', { signerId: 'client-signer' })

  const filled = async (slots: Record<string, SignatureSlot>) =>
    fillAndSign(
      (await buildForm(slots)).fill({
        fields: { amount: 5 },
        parties: {
          client: { id: 'client-0', name: 'Cleo Client' },
          witness: { id: 'witness-0', name: 'Wanda Witness' },
        },
      }),
    )

  test('absolute placement resolves without any locator work', async () => {
    const sealed = await (
      await filled({
        'client-sig': {
          party: { role: 'client' },
          type: 'signature',
          placement: { page: 2, x: 72, y: 500, width: 200, height: 50 },
        },
      })
    ).seal({ adapter: pureConverter })

    expect(sealed.signatureMap).toEqual([
      expect.objectContaining({
        id: 'client-sig',
        signerId: 'client-signer',
        type: 'signature',
        page: 2,
        x: 72,
        y: 500,
        width: 200,
        height: 50,
      }),
    ])
  })

  test('anchor placement resolves through the built-in locator, offsets applied', async () => {
    const sealed = await (
      await filled({
        'client-sig': {
          party: { role: 'client' },
          type: 'signature',
          placement: {
            anchor: { text: 'Witnessed by:', offsetX: 90, offsetY: 12 },
            width: 220,
            height: 44,
          },
        },
      })
    ).seal({ adapter: pureConverter })

    const field = sealed.signatureMap![0]!
    expect(field.page).toBeGreaterThan(1)
    expect(field.x).toBeGreaterThan(90)
    expect(field.width).toBe(220)
    expect(field.height).toBe(44)
  })

  test('anchor occurrence picks a repeated match deterministically', async () => {
    const at = async (occurrence: number) =>
      (
        await filled({
          'client-sig': {
            party: { role: 'client' },
            type: 'signature',
            placement: {
              anchor: { text: 'Approved by manager', occurrence },
              width: 200,
              height: 40,
            },
          },
        })
      ).seal({ adapter: pureConverter })

    const [first, third] = await Promise.all([await at(1), await at(3)])
    expect(first.signatureMap![0]!.page).toBeLessThan(third.signatureMap![0]!.page)
  })

  test('mixed absolute and anchor slots merge into one map in slot order', async () => {
    const sealed = await (
      await filled({
        'client-sig': {
          party: { role: 'client' },
          type: 'signature',
          placement: { anchor: { text: 'Witnessed by:' }, width: 200, height: 40 },
        },
        'client-date': {
          party: { role: 'client' },
          type: 'date_signed',
          placement: { page: 1, x: 400, y: 700, width: 100, height: 20 },
        },
      })
    ).seal({ adapter: pureConverter })

    expect(sealed.signatureMap!.map((field) => field.id)).toEqual(['client-sig', 'client-date'])
    expect(sealed.signatureMap![1]!.type).toBe('date_signed')
  })

  describe('SealingRequest.anchorFields', () => {
    const capturing = () => {
      const requests: SealAdapterRequest[] = []
      const adapter: SealAdapter = {
        convert: async (request) => {
          requests.push(request)
          return { pdf: contractPdf }
        },
      }
      return { adapter, requests }
    }

    const anchorSlot: SignatureSlot = {
      party: { role: 'client' },
      type: 'signature',
      placement: { anchor: { text: 'Witnessed by:', offsetX: 90 }, width: 220, height: 44 },
    }
    const absoluteSlot: SignatureSlot = {
      party: { role: 'client' },
      type: 'date_signed',
      placement: { page: 1, x: 400, y: 700, width: 100, height: 20 },
    }

    test('seal() sends anchor-placed slots', async () => {
      const { adapter, requests } = capturing()
      await (await filled({ 'client-sig': anchorSlot, 'client-date': absoluteSlot })).seal({ adapter })

      expect(requests).toHaveLength(1)
      expect(requests[0]!.anchorFields).toEqual([
        {
          id: 'client-sig',
          signerIndex: 0,
          signerId: 'client-signer',
          type: 'signature',
          page: 1,
          x: 0,
          y: 0,
          width: 220,
          height: 44,
          anchor: { text: 'Witnessed by:', offsetX: 90, offsetY: 0 },
        },
      ])
    })

    test('prepareSeal() sends anchor-placed unified slots', async () => {
      const { adapter, requests } = capturing()
      await (await filled({ 'client-sig': anchorSlot })).prepareSeal({ adapter })

      expect(requests.length).toBeGreaterThan(0)
      for (const request of requests) {
        expect(request.anchorFields?.map((field) => field.id)).toEqual(['client-sig'])
      }
    })

    test('is absent when no slot uses anchor placement', async () => {
      const { adapter, requests } = capturing()
      await (await filled({ 'client-sig': { ...absoluteSlot, type: 'signature' } })).seal({ adapter })

      expect(requests).toHaveLength(1)
      expect(requests[0]).not.toHaveProperty('anchorFields')
    })

    test('is absent when the only anchor slot targets an unfilled party index', async () => {
      const { adapter, requests } = capturing()
      await (
        await filled({
          'client-sig': { ...absoluteSlot, type: 'signature' },
          'client-2-sig': { ...anchorSlot, party: { role: 'client', index: 3 } },
        })
      ).seal({ adapter })

      expect(requests).toHaveLength(1)
      expect(requests[0]).not.toHaveProperty('anchorFields')
    })
  })

  test('unknown party role fails at entry, before conversion', async () => {
    let converted = false
    const trackingConverter: SealAdapter = {
      convert: async () => {
        converted = true
        return { pdf: contractPdf }
      },
    }
    await expect(
      (
        await filled({
          bad: {
            party: { role: 'ghost' },
            type: 'signature',
            placement: 'flow',
          },
        })
      ).seal({ adapter: trackingConverter }),
    ).rejects.toThrowError(SealConfigError)
    expect(converted).toBe(false)
  })

  test('a required-signature party with zero slots fails loud', async () => {
    // 'client' requires a signature; a slot map that only places the witness
    // would produce a sealed document the client can never sign.
    await expect(
      (
        await filled({
          'witness-sig': {
            party: { role: 'witness' },
            type: 'signature',
            placement: { page: 1, x: 0, y: 0, width: 100, height: 30 },
          },
        })
      ).seal({ adapter: pureConverter }),
    ).rejects.toThrow(/requires a signature but no signature slot places it/)
  })

  test('a person with no signatory signs its slot as itself (signerId = party id)', async () => {
    const draft = (
      await buildForm({
        'client-sig': {
          party: { role: 'client' },
          type: 'signature',
          placement: { page: 1, x: 0, y: 0, width: 100, height: 30 },
        },
      })
    ).fill({
      fields: { amount: 5 },
      parties: {
        client: { id: 'client-0', name: 'Cleo Client' },
        witness: { id: 'witness-0', name: 'Wanda Witness' },
      },
    })
    const sealed = await draft.seal({ adapter: pureConverter })
    expect(sealed.signatureMap).toEqual([expect.objectContaining({ id: 'client-sig', signerId: 'client-0' })])
  })

  test('slots for unfilled party indexes are skipped, not errors', async () => {
    const sealed = await (
      await filled({
        'client-sig': {
          party: { role: 'client' },
          type: 'signature',
          placement: { page: 1, x: 10, y: 10, width: 100, height: 30 },
        },
        'client-2-sig': {
          party: { role: 'client', index: 3 },
          type: 'signature',
          placement: { page: 1, x: 10, y: 100, width: 100, height: 30 },
        },
      })
    ).seal({ adapter: pureConverter })
    expect(sealed.signatureMap).toHaveLength(1)
  })

  test('non-PDF layer without a converter is a config error naming the gap', async () => {
    await expect(
      (
        await filled({
          'client-sig': {
            party: { role: 'client' },
            type: 'signature',
            placement: { page: 1, x: 0, y: 0, width: 100, height: 30 },
          },
        })
      ).seal(),
    ).rejects.toThrow(/without a converter/)
  })

  describe('a signer with no place to sign', () => {
    const at = (role: string, index = 0): SignatureSlot => ({
      party: { role, index },
      type: 'signature',
      placement: { page: 1, x: 72, y: 100 + 60 * index, width: 200, height: 50 },
    })

    test('is refused when a party that must sign has a second signatory', async () => {
      const draft = (await filled({ 'client-sig': at('client') }))
        .addSigner('spouse', { person: { name: 'Sam' } })
        .addSignatory('client', 'client-0', { signerId: 'spouse' })
      for (const attempt of ['seal', 'prepareSeal'] as const) {
        const refused = draft[attempt]({ adapter: pureConverter })
        await expect(refused).rejects.toBeInstanceOf(SealConfigError)
        await expect(refused).rejects.toThrow(
          'client[0] has 2 signatories and one place to sign, so "spouse" cannot sign',
        )
      }
    })

    test('is refused when a role has more parties that must sign than the layer has places', async () => {
      const lease = await form.load(
        form()
          .name('lease')
          .version('1.0.0')
          .title('Lease')
          .parties({ tenant: { label: 'Tenant', partyType: 'person', max: 3, signature: { required: true } } })
          .inlineLayer('md', { mimeType: 'text/markdown', text: 'Lease', signatures: { one: at('tenant') } })
          .defaultLayer('md')
          .build(),
      )
      const tenants = (names: string[]) => lease.fill({ parties: { tenant: names.map((name) => ({ name })) } })
      await expect(tenants(['Ann', 'Ben']).seal({ adapter: pureConverter })).rejects.toThrow(
        'tenant[1] has no signature slot on this layer',
      )
      expect((await tenants(['Ann']).seal({ adapter: pureConverter })).signatureMap).toHaveLength(1)
    })

    test('is refused when a party that must sign has only a place for initials', async () => {
      const refused = (await filled({ 'client-ini': { ...at('client'), type: 'initials' } })).seal({
        adapter: pureConverter,
      })
      await expect(refused).rejects.toThrow(
        'party role "client" requires a signature but no signature slot places it on this layer',
      )
      const second = (
        await form.load(
          form()
            .name('lease')
            .version('1.0.0')
            .title('Lease')
            .parties({ tenant: { label: 'Tenant', partyType: 'person', max: 2, signature: { required: true } } })
            .inlineLayer('md', {
              mimeType: 'text/markdown',
              text: 'Lease',
              signatures: { one: at('tenant'), two: { ...at('tenant', 1), type: 'initials' } },
            })
            .defaultLayer('md')
            .build(),
        )
      ).fill({ parties: { tenant: [{ name: 'Ann' }, { name: 'Ben' }] } })
      await expect(second.seal({ adapter: pureConverter })).rejects.toThrow(
        'tenant[1] has no signature slot on this layer',
      )
    })

    test('is not refused for initials only when the role need not sign', async () => {
      const draft = await filled({ 'client-sig': at('client'), 'witness-ini': { ...at('witness'), type: 'initials' } })
      expect((await draft.seal({ adapter: pureConverter })).sealWarnings).toEqual([])
    })

    test('is reported by seal() as prepareSeal() reports it when the role need not sign', async () => {
      const draft = (await filled({ 'client-sig': at('client'), 'spare-sig': { ...at('client', 1), required: false } }))
        .addSigner('w', { person: { name: 'Wanda Witness' } })
        .addSignatory('witness', 'witness-0', { signerId: 'w' })
      const expected = [
        'slot "spare-sig" skipped: client[1] is not filled',
        'witness[0] has no signature slot on this layer, so "w" cannot sign',
      ]
      const sealed = await draft.seal({ adapter: pureConverter })
      expect(sealed.sealWarnings).toEqual(expected)
      expect((await draft.prepareSeal({ adapter: pureConverter })).warnings).toEqual(expected)
      expect(sealed.toJSON()).not.toHaveProperty('sealWarnings')
    })
  })
})
