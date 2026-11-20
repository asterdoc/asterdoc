import { describe, expect, test, vi } from 'vitest'
import { pdfFiles } from '../../support/pdf-files'
import { checklist, document, form } from '@/artifacts'
import {
  InlineReactLayerError,
  isReactLayerMimeType,
  reactLayersOf,
  REACT_LAYER_MIME_TYPES,
  UnregisteredLayerRendererError,
} from '@/rendering'
import { buildRendererLayer, renderLayer } from '@/artifacts/shared/render-layer'
import { validate } from '@/validation/artifact'
import { REACT_LAYER_FORM_ONLY_RULE } from '@asterdoc/schemas'
import type { Form, AsterdocRenderer, RendererLayer, RenderRequest } from '@asterdoc/types'

const COMPOSITION_PATH = 'src/compositions/purchase-order.tsx'

async function purchaseOrder(mimeType = 'text/tsx') {
  return await form.load({
    kind: 'form',
    name: 'purchase-order',
    version: '1.0.0',
    title: 'Purchase Order',
    fields: { vendor: { type: 'text', label: 'Vendor' } },
    defaultLayer: 'composition',
    layers: {
      composition: { kind: 'file', mimeType, path: COMPOSITION_PATH, title: 'Composition' },
    },
  } as never)
}

/** A stand-in for `@asterdoc/react-pdf`: it records the layer core handed it. */
function recordingRenderer() {
  const seen: RendererLayer[] = []
  const renderer: AsterdocRenderer<RendererLayer, string> = {
    id: 'react-test',
    render(request: RenderRequest<RendererLayer>) {
      seen.push(request.template)
      return `rendered ${request.artifact.name}`
    },
  }
  return { renderer, seen }
}

describe('React layers dispatch by MIME type', () => {
  test('validation rejects an inline layer of a React MIME type, naming the rule', async () => {
    for (const mimeType of REACT_LAYER_MIME_TYPES) {
      await expect(
        form.load({
          kind: 'form',
          name: 'purchase-order',
          version: '1.0.0',
          title: 'Purchase Order',
          fields: { vendor: { type: 'text', label: 'Vendor' } },
          layers: { composition: { kind: 'inline', mimeType, text: 'export default () => null' } },
        } as never),
      ).rejects.toThrow(/React layers must be file layers/)
    }
  })

  test('validation accepts a file layer of a React MIME type', async () => {
    for (const mimeType of REACT_LAYER_MIME_TYPES) {
      const layers = ((await purchaseOrder(mimeType)).toJSON() as Form).layers
      const layer = layers?.composition
      if (!layer || layer.kind !== 'file') throw new Error('the composition layer is not a file layer')
      expect(layer.mimeType).toBe(mimeType)
      expect(layer.path).toBe(COMPOSITION_PATH)
    }
  })

  test.each([...REACT_LAYER_MIME_TYPES])(
    'a %s layer renders through the renderer registered for it',
    async (mimeType) => {
      const { renderer, seen } = recordingRenderer()
      const definition = await purchaseOrder(mimeType)

      await expect(
        (async () =>
          (await definition).render({ data: { fields: { vendor: 'Acme' } }, renderers: { [mimeType]: renderer } }))(),
      ).resolves.toBe('rendered purchase-order')
      await expect(
        (async () =>
          (await definition).fill({ fields: { vendor: 'Acme' } }).render({ renderers: { [mimeType]: renderer } }))(),
      ).resolves.toBe('rendered purchase-order')

      expect(seen).toHaveLength(2)
      for (const template of seen) {
        // The layer is a pointer, so core passes the path and the key and
        // reads nothing: a resolver is neither used nor required.
        expect(template.type).toBe('react')
        expect(template.mimeType).toBe(mimeType)
        expect(template.path).toBe(COMPOSITION_PATH)
        expect(template.key).toBe('composition')
        expect(template.content).toBeUndefined()
      }
    },
  )

  test('the registry is matched case-insensitively, as the built-in dispatch is', async () => {
    const { renderer } = recordingRenderer()
    const definition = await purchaseOrder('text/tsx')
    await expect(
      (async () => (await definition).render({ data: { fields: {} }, renderers: { 'TEXT/TSX': renderer } }))(),
    ).resolves.toBe('rendered purchase-order')
  })

  test('an explicit renderer override still wins over the registry', async () => {
    const { renderer: registered } = recordingRenderer()
    const render = vi.fn(async () => 'override output')
    const override: AsterdocRenderer<RendererLayer, string> = { id: 'override', render }

    await expect(
      (async () =>
        (await purchaseOrder()).render({
          data: { fields: {} },
          renderer: override,
          renderers: { 'text/tsx': registered },
        }))(),
    ).resolves.toBe('override output')
    expect(render).toHaveBeenCalledOnce()
  })

  test('a React layer with nothing registered fails naming the layer, the type and the option', async () => {
    const definition = await purchaseOrder()
    await expect((async () => (await definition).render({ data: { fields: {} } }))()).rejects.toThrow(
      UnregisteredLayerRendererError,
    )
    await expect((async () => (await definition).render({ data: { fields: {} } }))()).rejects.toThrow(
      /Layer "composition" has MIME type text\/tsx and no renderer is registered for it/,
    )
    await expect((async () => (await definition).render({ data: { fields: {} } }))()).rejects.toThrow(
      /`renderers` option/,
    )
    await expect((async () => (await definition).render({ data: { fields: {} } }))()).rejects.toThrow(
      /`reactLayerRenderers\(\{ baseDir \}\)` or `reactLayerRenderers\(\{ components \}\)` from @asterdoc\/react-pdf builds the entries/,
    )
  })

  test('a registered renderer is not consulted for a layer of another type', async () => {
    const { renderer, seen } = recordingRenderer()
    const markdown = await form.load(
      form()
        .name('invoice')
        .fields({ customer: { type: 'text', label: 'Customer' } })
        .inlineLayer('markdown', { mimeType: 'text/markdown', text: '# {{fields.customer}}' })
        .defaultLayer('markdown')
        .build(),
    )

    await expect(
      markdown.render({ data: { fields: { customer: 'Acme' } }, renderers: { 'text/tsx': renderer } }),
    ).resolves.toBe('# Acme')
    expect(seen).toHaveLength(0)
  })

  test('resolving layer content refuses a React layer instead of returning its source', async () => {
    const definition = await purchaseOrder()
    await expect(
      renderLayer((await definition).layers, 'composition', { resolver: { read: async () => new Uint8Array() } }),
    ).rejects.toThrow(UnregisteredLayerRendererError)
  })

  test('a React MIME type is recognised without regard to case, as MIME types compare', async () => {
    // Validation and dispatch have to agree here: if one were case-sensitive
    // and the other not, `TEXT/TSX` would validate and then fail at render.
    expect(isReactLayerMimeType('TEXT/TSX')).toBe(true)
    expect(isReactLayerMimeType('Text/Jsx')).toBe(true)

    await expect(
      form.load({
        kind: 'form',
        name: 'purchase-order',
        version: '1.0.0',
        title: 'Purchase Order',
        fields: { vendor: { type: 'text', label: 'Vendor' } },
        layers: { composition: { kind: 'inline', mimeType: 'TEXT/TSX', text: 'export default () => null' } },
      } as never),
    ).rejects.toThrow(/React layers must be file layers/)

    const { renderer, seen } = recordingRenderer()
    const cased = await purchaseOrder('Text/Jsx')
    await expect(
      (async () => (await cased).render({ data: { fields: {} }, renderers: { 'text/jsx': renderer } }))(),
    ).resolves.toBe('rendered purchase-order')
    expect(seen[0]?.mimeType).toBe('Text/Jsx')

    await expect((async () => (await cased).render({ data: { fields: {} } }))()).rejects.toThrow(
      UnregisteredLayerRendererError,
    )
  })

  test('reactLayersOf reports every React layer an artifact declares, in order', async () => {
    const artifact = (
      await form.load(
        {
          kind: 'form',
          name: 'purchase-order',
          version: '1.0.0',
          title: 'Purchase Order',
          fields: { vendor: { type: 'text', label: 'Vendor' } },
          defaultLayer: 'signing',
          layers: {
            composition: { kind: 'file', mimeType: 'text/tsx', path: COMPOSITION_PATH },
            summary: { kind: 'file', mimeType: 'Text/Jsx', path: 'summary.jsx' },
            signing: { kind: 'inline', mimeType: 'text/plain', text: 'sign here' },
            printed: { kind: 'file', mimeType: 'application/pdf', path: 'order.pdf' },
          },
        } as never,
        { resolver: pdfFiles() },
      )
    ).toJSON() as Form

    expect(reactLayersOf(artifact)).toEqual([
      { key: 'composition', path: COMPOSITION_PATH, mimeType: 'text/tsx' },
      { key: 'summary', path: 'summary.jsx', mimeType: 'Text/Jsx' },
    ])
    expect(reactLayersOf({ layers: undefined })).toEqual([])
  })

  test('validation rejects a React layer on a document or checklist, naming the rule', async () => {
    const composition = { kind: 'file', mimeType: 'text/tsx', path: COMPOSITION_PATH }
    const brochure = {
      kind: 'document',
      name: 'brochure',
      version: '1.0.0',
      title: 'Brochure',
      layers: { composition },
    }
    const opening = {
      kind: 'checklist',
      name: 'opening',
      version: '1.0.0',
      title: 'Opening',
      items: [{ id: 'keys', title: 'Collect keys' }],
      layers: { composition },
    }
    for (const artifact of [brochure, opening]) {
      const result = validate(artifact)
      expect(result.issues).toEqual([
        { message: REACT_LAYER_FORM_ONLY_RULE, path: ['layers', 'composition', 'mimeType'] },
      ])
    }
    expect(() => document(brochure as never)).toThrow(/Only a form can declare a React layer/)
    expect(() => checklist(opening as never)).toThrow(/Only a form can declare a React layer/)
    // The same layer on a form is valid.
    expect(validate((await purchaseOrder()).toJSON()).issues).toBeUndefined()
  })

  test('validation leaves a document or checklist file layer of another MIME type alone', () => {
    const layers = { page: { kind: 'file', mimeType: 'text/html', path: 'page.html' } }
    expect(validate({ kind: 'document', name: 'd', version: '1.0.0', title: 'D', layers }).issues).toBeUndefined()
    expect(
      validate({ kind: 'checklist', name: 'c', version: '1.0.0', title: 'C', items: [{ id: 'a', title: 'A' }], layers })
        .issues,
    ).toBeUndefined()
  })

  test('an inline React layer built past validation fails, naming the rule', async () => {
    // Validation rejects this shape, so only a layer assembled by hand can reach
    // the render path with it. It still fails loudly rather than handing a
    // renderer the module source as a template.
    await expect(
      buildRendererLayer(
        'composition',
        { kind: 'inline', mimeType: 'text/tsx', text: 'export default () => null' },
        undefined,
        undefined,
        'artifact',
      ),
    ).rejects.toThrow(InlineReactLayerError)
    await expect(
      buildRendererLayer(
        'composition',
        { kind: 'inline', mimeType: 'text/tsx', text: 'export default () => null' },
        undefined,
        undefined,
        'artifact',
      ),
    ).rejects.toThrow(/React layers must be file layers/)
  })
})
