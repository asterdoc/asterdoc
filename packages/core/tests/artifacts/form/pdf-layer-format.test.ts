import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { layer, a } from '@/artifacts'
import { createMemoryResolver } from '@asterdoc/resolvers/memory'
import { createLayerRenderer } from '@asterdoc/render'
import { inspectAcroFormFields, pdfRenderer } from '@asterdoc/render/pdf'
import { LAYER_FORMAT_RULE } from '@asterdoc/schemas'

/**
 * A PDF layer whose template pre-prints the currency symbol declares
 * `format.money.currencyDisplay: 'none'`, and every render of that layer drops
 * the symbol with the default formatter. The declaration is the layer's own:
 * a text layer of the same artifact, and a PDF layer that reuses its bindings,
 * keep the symbol.
 *
 * `one-field-form.pdf` holds one text field, `name`, bound here to a money field.
 */
const fixtures = join(fileURLToPath(new URL('.', import.meta.url)), 'fixtures')
const template = new Uint8Array(readFileSync(join(fixtures, 'one-field-form.pdf')))
const resolver = createMemoryResolver({ contents: { 'form.pdf': template } })

const definition = {
  kind: 'form' as const,
  name: 'layer-format-form',
  version: '1.0.0',
  title: 'Layer Format Form',
  fields: { amount: { type: 'money' as const, label: 'Amount', currency: 'USD' } },
  layers: {
    pdf: {
      kind: 'file' as const,
      mimeType: 'application/pdf',
      path: 'form.pdf',
      bindings: { name: 'amount' },
      format: { money: { currencyDisplay: 'none' as const } },
    },
    pdfSymbol: { kind: 'file' as const, mimeType: 'application/pdf', path: 'form.pdf', bindingsFrom: 'pdf' },
    markdown: { kind: 'inline' as const, mimeType: 'text/markdown', text: 'Amount: {{fields.amount}}' },
  },
  defaultLayer: 'pdf',
}

const filled = async () =>
  (await a.form.load(definition, { resolver })).fill({ fields: { amount: { amount: 12000, currency: 'USD' } } })

const boxValue = async (bytes: unknown) =>
  (await inspectAcroFormFields(bytes as Uint8Array)).find((field) => field.name === 'name')?.value

describe('a PDF layer that declares its money format', () => {
  test('prints the amount without a symbol through the default renderers', async () => {
    expect(await boxValue(await (await filled()).render({ renderer: createLayerRenderer() }))).toBe('12,000.00')
    expect(await boxValue(await (await filled()).render({ renderer: pdfRenderer(), layer: 'pdf' }))).toBe('12,000.00')
  })

  test('prints a date in the pattern the layer declares, and the formatter date elsewhere', async () => {
    const dated = {
      ...definition,
      fields: { signed: { type: 'date' as const, label: 'Signed' } },
      layers: {
        pdf: {
          ...definition.layers.pdf,
          bindings: { name: 'signed' },
          format: { date: { pattern: 'MM/DD/YYYY' as const } },
        },
        pdfPlain: { kind: 'file' as const, mimeType: 'application/pdf', path: 'form.pdf', bindingsFrom: 'pdf' },
      },
    }
    const form = async () => (await a.form.load(dated, { resolver })).fill({ fields: { signed: '2021-06-05' } })
    expect(await boxValue(await (await form()).render({ renderer: pdfRenderer(), layer: 'pdf' }))).toBe('06/05/2021')
    expect(await boxValue(await (await form()).render({ renderer: pdfRenderer(), layer: 'pdfPlain' }))).toBe(
      'Jun 5, 2021',
    )
  })

  test('keeps the symbol on a layer that reuses its bindings but declares no format', async () => {
    expect(await boxValue(await (await filled()).render({ renderer: pdfRenderer(), layer: 'pdfSymbol' }))).toBe(
      '$12,000.00',
    )
  })

  test('keeps the symbol on a text layer of the same artifact', async () => {
    expect(await (await filled()).render({ renderer: createLayerRenderer(), layer: 'markdown' })).toBe(
      'Amount: $12,000.00',
    )
  })

  test('seals the PDF without a symbol', async () => {
    const sealed = await (
      await a.form.load(
        {
          ...definition,
          parties: { signer: { label: 'Signer', partyType: 'person' as const, signature: { required: true } } },
          layers: {
            pdf: {
              ...definition.layers.pdf,
              signatures: {
                signature: {
                  party: { role: 'signer' },
                  type: 'signature' as const,
                  placement: { page: 1, x: 50, y: 50, width: 120, height: 30 },
                },
              },
            },
          },
        },
        { resolver },
      )
    )
      .fill({
        fields: { amount: { amount: 12000, currency: 'USD' } },
        parties: { signer: { id: 'signer-0', name: 'Ada' } },
      })
      .addSigner('ada', { person: { name: 'Ada' } })
      .addSignatory('signer', 'signer-0', { signerId: 'ada' })
      .seal()
    // Sealing flattens the form, so the value is page text.
    const source = new TextDecoder('latin1').decode(sealed.canonicalPdfBytes)
    expect(source).toContain('(12,000.00)')
    expect(source).not.toContain('($12,000.00)')
  })
})

describe('declaring a layer format', () => {
  test('is refused on a layer that prints no values, naming the rule', async () => {
    await expect(
      a.form.load({
        ...definition,
        layers: {
          data: {
            kind: 'file' as const,
            mimeType: 'application/json',
            path: 'a.json',
            format: { money: { currencyDisplay: 'none' as const } },
          },
        },
        defaultLayer: 'data',
      }),
    ).rejects.toThrow(`layers.data.format: ${LAYER_FORMAT_RULE}`)
  })

  test('the layer builders declare it on every layer that prints values', async () => {
    const format = { money: { currencyDisplay: 'none' as const } }
    expect(layer().file().path('1099.pdf').mimeType('application/pdf').format(format).build().format).toEqual(format)
    expect(layer().file().path('1099.md').mimeType('text/markdown').format(format).build().format).toEqual(format)
    expect(layer().inline().text('{{fields.amount}}').mimeType('text/plain').format(format).build().format).toEqual(
      format,
    )
    expect(
      (
        await a.form.load({
          ...definition,
          layers: { markdown: layer().file().path('a.md').mimeType('text/markdown').format(format).build() },
          defaultLayer: 'markdown',
        })
      ).layers?.markdown?.format,
    ).toEqual(format)
  })
})
