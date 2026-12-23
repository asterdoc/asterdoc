import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { a, LayerChecksumError, runtimeFormFromJSON, SealMismatchError, verifySeal } from '@asterdoc/core'
import { hostedSealAdapter } from '@asterdoc/sdk'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const canonicalPdf = readFileSync(path.resolve(__dirname, '../fixtures/pdfs/w9.pdf'))

describe('Sealing and Conversion Guide', () => {
  test('seals a PDF layer locally without an adapter', async () => {
    const form = await a.form.load(
      {
        name: 'local-pdf',
        fields: {},
        parties: { signer: { label: 'Signer', partyType: 'person', signature: { required: true } } },
        layers: {
          pdf: {
            kind: 'file',
            mimeType: 'application/pdf',
            path: 'w9.pdf',
            signatures: {
              signature: {
                party: { role: 'signer' },
                type: 'signature',
                placement: { page: 1, x: 50, y: 50, width: 120, height: 30 },
              },
            },
          },
        },
        defaultLayer: 'pdf',
      },
      { resolver: { read: async () => Uint8Array.from(canonicalPdf) } },
    )

    const signable = await form
      .fill({ fields: {}, parties: { signer: { id: 'signer-0', name: 'Ada' } } })
      .addSigner('ada', { person: { name: 'Ada' } })
      .addSignatory('signer', 'signer-0', { signerId: 'ada' })
      .seal()

    expect(signable.canonicalPdfBytes).toBeInstanceOf(Uint8Array)
    expect(signable.canonicalPdfHash).toMatch(/^sha256:/)
  })

  test('uses the hosted adapter only to convert a rendered non-PDF layer', async () => {
    const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as Record<string, string>
      expect(request.source_mime_type).toBe('text/markdown')
      expect(atob(request.content_base64)).toBe('# Hello Ada')
      return Response.json({
        document: {
          content_base64: canonicalPdf.toString('base64'),
          mime_type: 'application/pdf',
        },
      })
    })
    const form = await a.form.load({
      name: 'hosted-markdown',
      fields: { name: { type: 'text', required: true } },
      parties: { signer: { label: 'Signer', partyType: 'person', signature: { required: true } } },
      layers: {
        markdown: {
          kind: 'inline',
          mimeType: 'text/markdown',
          text: '# Hello {{fields.name}}',
          signatures: {
            signature: {
              party: { role: 'signer' },
              type: 'signature',
              placement: { page: 1, x: 50, y: 50, width: 120, height: 30 },
            },
          },
        },
      },
      defaultLayer: 'markdown',
    })

    const signable = await form
      .fill({ fields: { name: 'Ada' }, parties: { signer: { id: 'signer-0', name: 'Ada' } } })
      .addSigner('ada', { person: { name: 'Ada' } })
      .addSignatory('signer', 'signer-0', { signerId: 'ada' })
      .seal({
        adapter: hostedSealAdapter({ apiKey: 'test-key', baseUrl: 'https://api.example.test', fetch }),
      })

    expect(fetch).toHaveBeenCalledOnce()
    expect(signable.canonicalPdfHash).toMatch(/^sha256:/)
  })

  describe('integrity', () => {
    const digest = `sha256:${createHash('sha256').update(canonicalPdf).digest('hex')}`
    const signingForm = async (checksum?: string) =>
      await a.form.load(
        {
          name: 'integrity-pdf',
          version: '1.0.0',
          fields: {},
          parties: { signer: { label: 'Signer', partyType: 'person', signature: { required: true } } },
          layers: {
            pdf: {
              kind: 'file',
              mimeType: 'application/pdf',
              path: 'w9.pdf',
              ...(checksum !== undefined && { checksum }),
              signatures: {
                signature: {
                  party: { role: 'signer' },
                  type: 'signature',
                  placement: { page: 1, x: 50, y: 50, width: 120, height: 30 },
                },
              },
            },
          },
          defaultLayer: 'pdf',
        },
        { resolver: { read: async () => Uint8Array.from(canonicalPdf) } },
      )
    const seal = (form: Awaited<ReturnType<typeof signingForm>>) =>
      form
        .fill({ fields: {}, parties: { signer: { id: 'signer-0', name: 'Ada' } } })
        .addSigner('ada', { person: { name: 'Ada' } })
        .addSignatory('signer', 'signer-0', { signerId: 'ada' })
        .seal()

    test('a seal records the content hash, and nothing uncovered when every file has a checksum', async () => {
      const form = await signingForm(digest)
      const signable = await seal(form)
      expect(signable.integrity).toEqual({
        contentHash: await form.contentHash(),
        recordHash: expect.stringMatching(/^sha256:[0-9a-f]{64}$/),
        sdkVersion: expect.any(String),
        uncovered: [],
      })
    })

    test('a saved form is compared with its seal, and with the record hash kept elsewhere', async () => {
      const signable = await seal(await signingForm(digest))
      const kept = signable.integrity!.recordHash
      const pdf = signable.canonicalPdfBytes!
      const saved = signable.toJSON()
      expect(await verifySeal(saved, pdf, { recordHash: kept })).toEqual({ valid: true, mismatches: [] })
      const changed = { ...saved, parties: { signer: { id: 'signer-0', name: 'Bea' } } } as typeof saved
      const check = await verifySeal(changed, pdf, { recordHash: kept })
      expect(check.mismatches.map(({ part }) => part)).toEqual(['record'])
      await expect(runtimeFormFromJSON(changed)).rejects.toBeInstanceOf(SealMismatchError)
    })

    test('a layer without a checksum is listed as uncovered', async () => {
      const signable = await seal(await signingForm())
      expect(signable.integrity?.uncovered).toEqual([{ kind: 'layer', layer: 'pdf', path: 'w9.pdf' }])
    })

    test('a checksum that does not match the bytes fails the load with LayerChecksumError', async () => {
      await expect(signingForm(`sha256:${'0'.repeat(64)}`)).rejects.toBeInstanceOf(LayerChecksumError)
    })

    test('a runtime definition is frozen', async () => {
      const draft = (await signingForm(digest)).fill({})
      expect(() => {
        ;(draft.form.fields as Record<string, unknown>).extra = {}
      }).toThrow(TypeError)
    })
  })
})
