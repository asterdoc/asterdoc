import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { bundle, form, runtimeBundleFromJSON, SealMismatchError } from '@/index'
import type { SealAdapter } from '@asterdoc/types'

const pdf = new Uint8Array(readFileSync(join(__dirname, '..', 'form', 'fixtures', 'large-contract.pdf')))
const adapter: SealAdapter = { convert: async () => ({ pdf }) }

const lease = async (name = 'lease', version = '1.0.0', edition?: string) => {
  const builder = form()
    .name(name)
    .version(version)
    .title('Lease')
    .fields({ rent: { type: 'number', label: 'Rent', default: 10 } })
    .parties({ tenant: { label: 'Tenant', partyType: 'person', signature: { required: true } } })
    .inlineLayer('md', {
      mimeType: 'text/markdown',
      text: 'Rent {{fields.rent}}',
      signatures: {
        tenant: {
          party: { role: 'tenant' },
          type: 'signature',
          placement: { page: 1, x: 10, y: 10, width: 100, height: 20 },
        },
      },
    })
    .defaultLayer('md')
  return await form.load((edition ? builder.edition({ key: edition, label: edition }) : builder).build())
}
const filled = async (...identity: Parameters<typeof lease>) =>
  (await lease(...identity)).fill({ parties: { tenant: { name: 'Tia' } } })

const packet = async () =>
  bundle()
    .name('packet')
    .version('1.0.0')
    .inline('lease', await lease())
    .build()

describe('a bundle content', () => {
  test('is refused when it is another artifact of the same kind, whichever way it comes in', async () => {
    const definition = await packet()
    const other = await filled('sublease')
    const message = 'content "lease" is the artifact "sublease" but the bundle declares "lease"'
    expect(() => definition.prepare({ lease: other })).toThrow(message)
    expect(() => definition.prepare().setContent('lease', other)).toThrow(message)
    expect(() => definition.prepare().updateContents({ lease: other })).toThrow(message)
    const signable = definition.prepare({ lease: await filled() }).prepareForSigning()
    expect(() => signable.updateContent('lease', other.prepareForSigning())).toThrow(message)
    const json = structuredClone(signable.toJSON())
    json.contents.lease = other.prepareForSigning().toJSON()
    await expect(runtimeBundleFromJSON(json)).rejects.toThrow(message)
  })

  test('is refused when it is another version or edition than the bundle names', async () => {
    const definition = bundle()
      .name('packet')
      .version('1.0.0')
      .registry('lease', '@acme/forms/lease/2026@2.0.0')
      .build()
    const version = await filled('lease', '1.0.0', '2026')
    const edition = await filled('lease', '2.0.0', '2025')
    expect(() => definition.prepare({ lease: version })).toThrow('version 1.0.0 but the bundle declares version 2.0.0')
    expect(() => definition.prepare({ lease: edition })).toThrow('edition 2025 but the bundle declares edition 2026')
    const right = definition.prepare({ lease: await filled('lease', '2.0.0', '2026') })
    expect(right.getContentKeys()).toEqual(['lease'])
  })

  test('is not compared when the bundle names a file, which says nothing about the artifact in it', async () => {
    const definition = bundle().name('packet').version('1.0.0').path('lease', './lease.json').build()
    expect(definition.prepare({ lease: await filled('sublease') }).hasContent('lease')).toBe(true)
  })
})

describe('a sealed form in a bundle', () => {
  const signable = async () => {
    const inner = (await packet()).prepare({ lease: await filled() }).prepareForSigning()
    return inner.updateContent('lease', await (await filled()).seal({ adapter }))
  }
  const nested = async () => {
    const inner = await signable()
    const outer = bundle().name('outer').version('1.0.0').inline('inner', inner.bundle).build()
    return outer
      .prepare({ inner: (await packet()).prepare({ lease: await filled() }) })
      .prepareForSigning()
      .updateContent('inner', inner)
  }

  test('keeps its signature map, PDF hash and record through save and load', async () => {
    const saved = JSON.parse(JSON.stringify((await signable()).toJSON()))
    const loaded = await runtimeBundleFromJSON(saved)
    expect(saved.contents.lease.signatureMap).toHaveLength(1)
    expect(saved.contents.lease.integrity.recordHash).toStartWith('sha256:')
    expect(JSON.parse(JSON.stringify(loaded.toJSON()))).toEqual(saved)
  })

  test('is checked against its seal when the bundle loads, also in a bundle inside a bundle', async () => {
    const saved = JSON.parse(JSON.stringify((await signable()).toJSON()))
    saved.contents.lease.fields.rent = 1
    await expect(runtimeBundleFromJSON(saved)).rejects.toBeInstanceOf(SealMismatchError)

    const outer = JSON.parse(JSON.stringify((await nested()).toJSON()))
    expect((await runtimeBundleFromJSON(structuredClone(outer))).phase).toBe('signable')
    outer.contents.inner.contents.lease.fields.rent = 1
    await expect(runtimeBundleFromJSON(outer)).rejects.toBeInstanceOf(SealMismatchError)
  })

  test('refuses a capture at a place its signature map does not have', async () => {
    const saved = JSON.parse(JSON.stringify((await signable()).toJSON()))
    saved.contents.lease.captures = [
      {
        role: 'tenant',
        partyId: 'tenant-0',
        signerId: 'tenant-0',
        locationId: 'x',
        type: 'signature',
        timestamp: '2026-12-21T10:00:00Z',
      },
    ]
    await expect(runtimeBundleFromJSON(saved)).rejects.toThrow('location "x" not found in signatureMap')
  })

  test('keeps which values of a draft member are defaults', async () => {
    const saved = JSON.parse(JSON.stringify((await packet()).prepare({ lease: await filled() }).toJSON()))
    expect(saved.contents.lease.defaulted).toEqual(['rent'])
    const loaded = await runtimeBundleFromJSON(saved)
    expect(loaded.getContent('lease')).toMatchObject({ givenFields: {} })
  })
})
