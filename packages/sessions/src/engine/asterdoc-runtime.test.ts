import { describe, expect, it } from 'vitest'
import { createAsterdocRuntime } from './asterdoc-runtime'

describe('createAsterdocRuntime', () => {
  it('keeps a core expression failure unresolved instead of offering fallback state', async () => {
    const runtime = await createAsterdocRuntime({
      $schema: 'https://schema.asterdoc.com/2026-11-06.json',
      kind: 'form',
      name: 'runtime-failure',
      version: '1.0.0',
      title: 'Runtime failure',
      parties: {},
      fields: {
        gate: { type: 'boolean', required: true },
        dependent: {
          type: 'text',
          visible: 'fields.gate ===',
          required: true,
        },
      },
      layers: {
        composition: {
          kind: 'file',
          mimeType: 'text/plain',
          path: 'runtime-failure.txt',
        },
      },
      defaultLayer: 'composition',
    })

    const state = runtime.getFillState({}, {}, {})
    expect(state.resolved).toBe(false)
    expect(state.openRequired).toEqual([])
    expect(state.openOptional).toEqual([])
    expect(state.done).toEqual([])
    expect(state.diagnostics?.length).toBeGreaterThan(0)
  })

  const pricedArtifact = () => ({
    $schema: 'https://schema.asterdoc.com/2026-11-06.json',
    kind: 'form',
    name: 'priced',
    version: '1.0.0',
    title: 'Priced',
    parties: {},
    fields: {
      quantity: { type: 'number', required: true },
      divisor: { type: 'number', required: true },
      note: { type: 'text', required: true },
    },
    defs: {
      total: { type: 'number', value: 'fields.quantity * 2' },
      share: { type: 'number', value: 'fields.quantity / fields.divisor' },
    },
    layers: {
      composition: { kind: 'file', mimeType: 'text/plain', path: 'priced.txt' },
    },
    defaultLayer: 'composition',
  })

  it('keeps asking for required fields while computed values are missing their inputs', async () => {
    const state = (await createAsterdocRuntime(pricedArtifact())).getFillState({}, {}, {})
    expect(state.resolved).toBe(true)
    expect(state.diagnostics).toBeUndefined()
    expect(state.openRequired.map((field) => field.fieldPath)).toEqual(['quantity', 'divisor', 'note'])
  })

  it('reports a failing computed value as a diagnostic and keeps asking for the rest', async () => {
    const state = (await createAsterdocRuntime(pricedArtifact())).getFillState({ quantity: 3, divisor: 0 }, {}, {})
    expect(state.resolved).toBe(true)
    expect(state.diagnostics).toEqual([expect.stringContaining('division-by-zero')])
    expect(state.openRequired.map((field) => field.fieldPath)).toEqual(['note'])
    expect(state.done.map((field) => field.fieldPath)).toEqual(['quantity', 'divisor'])
  })

  describe('a masked text field', () => {
    const masked = async () =>
      await createAsterdocRuntime({
        $schema: 'https://schema.asterdoc.com/2026-11-06.json',
        kind: 'form',
        name: 'masked',
        version: '1.0.0',
        title: 'Masked',
        parties: {},
        fields: { ssn: { type: 'text', mask: '###-##-####', required: true } },
        layers: { composition: { kind: 'file', mimeType: 'text/plain', path: 'masked.txt' } },
        defaultLayer: 'composition',
      })

    it('stores a value given with or without separators without them', async () => {
      expect((await masked()).validateField('ssn', '123-45-6789')).toEqual({ ok: true, value: '123456789' })
      expect((await masked()).validateField('ssn', '123456789')).toEqual({ ok: true, value: '123456789' })
    })

    it('keeps the mask_mismatch code and the expected shape on a refusal', async () => {
      expect((await masked()).validateField('ssn', '123-456-789')).toEqual({
        ok: false,
        issues: [
          {
            fieldPath: 'fields.ssn',
            code: 'mask_mismatch',
            candidates: [],
            message: expect.stringContaining('Expected ###-##-####'),
          },
        ],
      })
    })
  })
})
