import { describe, expect, test } from 'vitest'
import { textRenderer } from '@asterdoc/render/text'
import { form } from '@/artifacts'

const definition = {
  kind: 'form' as const,
  name: 'lease-note',
  version: '1.0.0',
  title: 'Lease note',
  fields: { rent: { type: 'number' as const, label: 'Rent' } },
  parties: {
    tenant: { label: 'Tenant', partyType: 'person' as const, signature: { required: true } },
    guarantor: { label: 'Guarantor', partyType: 'person' as const, min: 0, max: 3, signature: { required: true } },
  },
  layers: {
    md: {
      kind: 'inline' as const,
      mimeType: 'text/markdown',
      text: 'Tenant {{signature(parties.tenant, "tenant-sign")}}\n{{#each parties.guarantor}}Guarantor {{signature(item, "guarantor-sign")}}\n{{/each}}',
    },
  },
  defaultLayer: 'md',
}

const data = {
  fields: { rent: 900 },
  parties: { tenant: { name: 'Jane Doe' }, guarantor: [{ name: 'Ann Lee' }, { name: 'Bo Park' }] },
}

function recorder() {
  const seen: unknown[] = []
  const renderer = {
    render: async (request: { data: { parties?: unknown } }) => {
      seen.push(request.data.parties)
      return ''
    },
  }
  return { seen, renderer: renderer as never }
}

describe('the parties of a payload rendered from a form definition', () => {
  test('print the signature line that a filled form prints', async () => {
    const instance = await form.load(definition)
    const fromDefinition = await instance.render({ data: data as never, renderer: textRenderer() })
    const fromFilled = await instance.fill(data as never).render({ renderer: textRenderer() })
    expect(fromDefinition).toBe(fromFilled)
    expect(fromDefinition).toContain('Guarantor')
    expect(fromDefinition).not.toContain('error')
  })

  test('reach the renderer with the id, role and signatories a filled form gives them', async () => {
    const instance = await form.load(definition)
    const fromDefinition = recorder()
    const fromFilled = recorder()
    await instance.render({ data: data as never, renderer: fromDefinition.renderer })
    await instance.fill(data as never).render({ renderer: fromFilled.renderer })
    expect(fromDefinition.seen).toEqual(fromFilled.seen)
    expect(fromDefinition.seen).toEqual([
      {
        tenant: { name: 'Jane Doe', id: 'tenant-0', _role: 'tenant', signatories: [] },
        guarantor: [
          { name: 'Ann Lee', id: 'guarantor-0', _role: 'guarantor', signatories: [] },
          { name: 'Bo Park', id: 'guarantor-1', _role: 'guarantor', signatories: [] },
        ],
      },
    ])
  })

  test('carry the signatories and signers of the payload', async () => {
    const signer = { person: { name: 'Sam Roe' } }
    const { seen, renderer } = recorder()
    await (
      await form.load(definition)
    ).render({
      data: {
        fields: {},
        parties: { tenant: { name: 'Jane Doe', id: 'tenant-0' } },
        signers: { sam: signer },
        signatories: { tenant: { 'tenant-0': [{ signerId: 'sam', capacity: 'Agent' }] } },
      } as never,
      renderer,
    })
    expect(seen).toEqual([
      {
        tenant: {
          name: 'Jane Doe',
          id: 'tenant-0',
          _role: 'tenant',
          signatories: [{ signerId: 'sam', capacity: 'Agent', signer, _role: 'tenant', _partyId: 'tenant-0' }],
        },
      },
    ])
  })

  test('leave out a role that the payload gives no value', async () => {
    const { seen, renderer } = recorder()
    await (
      await form.load(definition)
    ).render({
      data: { fields: {}, parties: { tenant: undefined, guarantor: [] } } as never,
      renderer,
    })
    expect(seen).toEqual([{ guarantor: [] }])
  })
})
