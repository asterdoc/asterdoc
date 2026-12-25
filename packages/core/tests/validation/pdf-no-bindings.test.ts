import { describe, expect, it } from 'vitest'
import { ASTERDOC_SCHEMA_URL, validateLayers, type Form } from '@/index'

const encoder = new TextEncoder()

function buildPdf(widgets: readonly string[]): Uint8Array {
  const refs = widgets.map((_, index) => `${index + 4} 0 R`).join(' ')
  const acro = widgets.length > 0 ? ` /AcroForm << /Fields [${refs}] /DA (/Helv 0 Tf 0 g) >>` : ''
  const annots = widgets.length > 0 ? ` /Annots [${refs}]` : ''
  const objects = [
    `<< /Type /Catalog /Pages 2 0 R${acro} >>`,
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792]${annots} >>`,
    ...widgets,
  ]
  let text = '%PDF-1.5\n'
  const offsets: number[] = []
  objects.forEach((body, index) => {
    offsets.push(text.length)
    text += `${index + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = text.length
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`
  text += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return encoder.encode(text)
}

function textWidget(name: string): string {
  return `<< /FT /Tx /T (${name}) /Subtype /Widget /Rect [20 700 220 714] /P 3 0 R /DA (/Helv 10 Tf 0 g) >>`
}

function signatureWidget(name: string): string {
  return `<< /FT /Sig /T (${name}) /Subtype /Widget /Rect [20 650 220 680] /P 3 0 R >>`
}

function baseForm(
  layer: NonNullable<Form['layers']>[string],
  fields: Form['fields'] = { taxpayerName: { type: 'text', label: 'Taxpayer Name' } },
): Form {
  return {
    $schema: ASTERDOC_SCHEMA_URL,
    kind: 'form',
    name: 'binding-check',
    version: '1.0.0',
    title: 'Binding Check',
    fields,
    layers: { pdf: layer },
    defaultLayer: 'pdf',
  }
}

describe('pdf-no-bindings validation', () => {
  it('errors when a fillable PDF layer omits bindings and no top-level field id matches', async () => {
    const pdf = buildPdf([textWidget('f1_01[0]'), textWidget('f1_02[0]')])
    const form = baseForm({ kind: 'file', mimeType: 'application/pdf', path: 'form.pdf' })

    const result = await validateLayers(form, { resolver: { read: async () => pdf } })
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: 'pdf-no-bindings',
        path: ['layers', 'pdf'],
      }),
    )
  })

  it('warns without failing when bindings is explicitly empty on a fillable PDF', async () => {
    const pdf = buildPdf([textWidget('f1_01[0]')])
    const form = baseForm({ kind: 'file', mimeType: 'application/pdf', path: 'form.pdf', bindings: {} })

    const result = await validateLayers(form, { resolver: { read: async () => pdf } })
    expect(result.issues).toBeUndefined()
    expect(result.warnings).toContainEqual(
      expect.objectContaining({
        code: 'pdf-no-bindings',
        path: ['layers', 'pdf', 'bindings'],
        severity: 'warning',
      }),
    )
  })

  it('warns at bindingsFrom when borrowing empty bindings from a sibling layer', async () => {
    const pdf = buildPdf([textWidget('f1_01[0]')])
    const form: Form = {
      ...baseForm({ kind: 'file', mimeType: 'application/pdf', path: 'form.pdf', bindings: {} }),
      layers: {
        pdf: { kind: 'file', mimeType: 'application/pdf', path: 'form.pdf', bindings: {} },
        copy: { kind: 'file', mimeType: 'application/pdf', path: 'form.pdf', bindingsFrom: 'pdf' },
      },
    }

    const result = await validateLayers(form, { resolver: { read: async () => pdf } })
    expect(result.issues).toBeUndefined()
    expect(result.warnings).toContainEqual(
      expect.objectContaining({
        code: 'pdf-no-bindings',
        path: ['layers', 'copy', 'bindingsFrom'],
        severity: 'warning',
      }),
    )
  })

  it('preserves implicit bindings when a top-level non-fieldset field id matches a fillable PDF field', async () => {
    const pdf = buildPdf([textWidget('taxpayerName')])
    const form = baseForm({ kind: 'file', mimeType: 'application/pdf', path: 'form.pdf' })

    const result = await validateLayers(form, { resolver: { read: async () => pdf } })
    expect(result.issues).toBeUndefined()
    expect(result.warnings?.filter((w) => w.code === 'pdf-no-bindings') ?? []).toEqual([])
  })

  it('still errors when only a fieldset id matches a PDF field name', async () => {
    const pdf = buildPdf([textWidget('address')])
    const form = baseForm(
      { kind: 'file', mimeType: 'application/pdf', path: 'form.pdf' },
      {
        address: {
          type: 'fieldset',
          label: 'Address',
          fields: { city: { type: 'text', label: 'City' } },
        },
      },
    )

    const result = await validateLayers(form, { resolver: { read: async () => pdf } })
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        code: 'pdf-no-bindings',
        path: ['layers', 'pdf'],
      }),
    )
  })

  it('allows static and signature-only PDFs without bindings', async () => {
    const staticPdf = buildPdf([])
    const sigOnlyPdf = buildPdf([signatureWidget('Signature1')])
    const form = baseForm({ kind: 'file', mimeType: 'application/pdf', path: 'form.pdf' })

    const staticResult = await validateLayers(form, { resolver: { read: async () => staticPdf } })
    expect(staticResult.issues).toBeUndefined()
    expect(staticResult.warnings?.filter((w) => w.code === 'pdf-no-bindings') ?? []).toEqual([])

    const sigResult = await validateLayers(form, { resolver: { read: async () => sigOnlyPdf } })
    expect(sigResult.issues).toBeUndefined()
    expect(sigResult.warnings?.filter((w) => w.code === 'pdf-no-bindings') ?? []).toEqual([])
  })

  it('does not duplicate errors when bindingsFrom names a missing layer', async () => {
    const pdf = buildPdf([textWidget('f1_01[0]')])
    const form = baseForm({ kind: 'file', mimeType: 'application/pdf', path: 'form.pdf', bindingsFrom: 'ghost' })

    const result = await validateLayers(form, { resolver: { read: async () => pdf } })
    const paths = (result.issues ?? []).map((issue) => issue.path)
    expect(paths).toContainEqual(['layers', 'pdf', 'bindingsFrom'])
    expect((result.issues ?? []).filter((issue) => (issue as { code?: string }).code === 'pdf-no-bindings')).toEqual([])
  })

  it('enforces pdf-no-bindings on party-only fillable forms with no fields', async () => {
    const pdf = buildPdf([textWidget('SignerName')])
    const partyOnly: Form = {
      ...baseForm({ kind: 'file', mimeType: 'application/pdf', path: 'form.pdf' }, {}),
      parties: { signer: { label: 'Signer', partyType: 'person' } },
    }

    const omitted = await validateLayers(partyOnly, { resolver: { read: async () => pdf } })
    expect(omitted.issues).toContainEqual(
      expect.objectContaining({
        code: 'pdf-no-bindings',
        path: ['layers', 'pdf'],
      }),
    )

    const empty: Form = {
      ...partyOnly,
      layers: { pdf: { kind: 'file', mimeType: 'application/pdf', path: 'form.pdf', bindings: {} } },
    }
    const warned = await validateLayers(empty, { resolver: { read: async () => pdf } })
    expect(warned.issues).toBeUndefined()
    expect(warned.warnings).toContainEqual(
      expect.objectContaining({
        code: 'pdf-no-bindings',
        path: ['layers', 'pdf', 'bindings'],
        severity: 'warning',
      }),
    )

    const bound: Form = {
      ...partyOnly,
      layers: {
        pdf: {
          kind: 'file',
          mimeType: 'application/pdf',
          path: 'form.pdf',
          bindings: { SignerName: 'parties.signer.name' },
        },
      },
    }
    const ok = await validateLayers(bound, { resolver: { read: async () => pdf } })
    expect(ok.issues).toBeUndefined()
    expect(ok.warnings?.filter((w) => w.code === 'pdf-no-bindings') ?? []).toEqual([])
  })
})
