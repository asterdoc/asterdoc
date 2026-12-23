import { describe, expect, it } from 'vitest'
import { validateLayers } from '@/index'

function pdf(objects: string[]): Uint8Array {
  let text = '%PDF-1.5\n'
  const offsets: number[] = []
  objects.forEach((body, index) => {
    offsets.push(text.length)
    text += `${index + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = text.length
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`
  text += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new TextEncoder().encode(text)
}

const button = (y: number, states: string, extra: string) =>
  `<< /Type /Annot /Subtype /Widget /Rect [20 ${y} 34 ${y + 14}] /P 3 0 R /AP << /N << ${states} >> >> ${extra} >>`

const template = pdf([
  '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R 5 0 R 6 0 R 9 0 R] /DA (/Helv 0 Tf 0 g) >> >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [4 0 R 5 0 R 7 0 R 8 0 R 9 0 R] >>',
  button(700, '/On 10 0 R /Off 10 0 R', '/FT /Btn /T (agree)'),
  '<< /Type /Annot /Subtype /Widget /Rect [20 660 200 676] /P 3 0 R /FT /Ch /Ff 131072 /T (state) /Opt [(CA) (NY)] >>',
  '<< /FT /Btn /T (appeal) /Kids [7 0 R 8 0 R] >>',
  button(620, '/Yes 10 0 R /Off 10 0 R', '/Parent 6 0 R'),
  button(600, '/No 10 0 R /Off 10 0 R', '/Parent 6 0 R'),
  '<< /Type /Annot /Subtype /Widget /Rect [20 560 200 576] /P 3 0 R /FT /Tx /T (note) >>',
  '<< /Type /XObject /Subtype /Form /BBox [0 0 14 14] /Length 0 >>\nstream\n\nendstream',
])

const options = (...values: string[]) => ({
  type: 'enum' as const,
  label: 'Choice',
  enum: values.map((value) => ({ value, label: value })),
})

const check = async (
  fields: Record<string, unknown>,
  bindings: Record<string, unknown>,
  layer: Record<string, unknown> = {},
) =>
  await validateLayers(
    {
      kind: 'form',
      name: 'choices',
      version: '1.0.0',
      title: 'Choices',
      fields,
      layers: { pdf: { kind: 'file', mimeType: 'application/pdf', path: 'choices.pdf', bindings, ...layer } },
      defaultLayer: 'pdf',
    },
    { resolver: { read: async () => template } },
  )

describe('a binding to a checkbox, radio group or dropdown', () => {
  it('passes when the PDF field has a state or option for each value', async () => {
    const result = await check(
      { agree: { type: 'boolean', label: 'Agree' }, state: options('CA', 'NY'), appeal: options('Yes', 'No') },
      { agree: 'agree', state: 'state', appeal: 'appeal' },
    )
    expect(result.issues).toBeUndefined()
  })

  it('is an error when a value has none, naming the values and those the PDF field can hold', async () => {
    const result = await check(
      { state: options('CA', 'TX', 'WA'), appeal: { type: 'boolean', label: 'Appeal' } },
      { state: 'state', appeal: 'appeal' },
    )
    expect(result.issues).toEqual([
      expect.objectContaining({
        message: expect.stringMatching(/^Layer "pdf", PDF field "state": .*"TX", "WA".*"CA", "NY"/),
        path: ['layers', 'pdf', 'bindings', 'state'],
        severity: 'error',
        code: 'pdf-unknown-option',
      }),
      expect.objectContaining({
        message: expect.stringMatching(/^Layer "pdf", PDF field "appeal": .*true, false.*"Yes", "No"/),
        path: ['layers', 'pdf', 'bindings', 'appeal'],
        code: 'pdf-unknown-option',
      }),
    ])
  })
})

describe('a PDF layer whose locale has no built-in words', () => {
  const fields = { agree: { type: 'boolean', label: 'Agree' } }
  const format = { locale: 'ja-JP' }

  it('warns about a boolean that prints as text, and not about one that ticks a box', async () => {
    const result = await check(fields, { note: 'agree', agree: 'agree' }, { format })
    expect(result.issues).toBeUndefined()
    expect(result.warnings).toEqual([
      expect.objectContaining({
        message: expect.stringMatching(/^Layer "pdf", binding "note" prints in locale "ja-JP".*fields\.agree/),
        path: ['layers', 'pdf', 'bindings', 'note'],
        severity: 'warning',
        code: 'locale-words',
      }),
    ])
  })

  it('does not warn under a locale that has them', async () => {
    const result = await check(fields, { note: 'agree' }, { format: { locale: 'fr-FR' } })
    expect(result.warnings).toBeUndefined()
  })
})
