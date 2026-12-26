import { describe, expect, it } from 'vitest'
import type { Bindings, Form } from '@asterdoc/types'
import { validate, validateLayers } from '@/index'

const encoder = new TextEncoder()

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
  return encoder.encode(text)
}

function makeTemplate(
  fields: Array<{ name: string; rect: [number, number, number, number]; extra?: string }>,
): Uint8Array {
  const firstId = 4
  const refs = fields.map((_, index) => `${firstId + index} 0 R`).join(' ')
  const objs = [
    `<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [${refs}] /DA (/Helv 10 Tf 0 g) >> >>`,
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [${refs}] >>`,
    ...fields.map(
      ({ name, rect, extra = '/FT /Tx' }) =>
        `<< /Type /Annot /Subtype /Widget ${extra} /T (${name}) /Rect [${rect.join(' ')}] /DA (/Helv 10 Tf 0 g) /P 3 0 R >>`,
    ),
  ]
  return pdf(objs)
}

const formWith = (bindings: Bindings, extraFields: Form['fields'] = {}): Form => ({
  kind: 'form',
  name: 'continues-in-val',
  version: '1.0.0',
  title: 'ContinuesIn Validation',
  fields: {
    explanation: { type: 'text', label: 'Explanation' },
    ...extraFields,
  },
  layers: {
    pdf: { kind: 'file', mimeType: 'application/pdf', path: 'form.pdf', bindings },
  },
  defaultLayer: 'pdf',
})

describe('continuesIn layer validation', () => {
  it('reports missing target, comb target, checkbox target, checkbox primary, and undersized box', async () => {
    const template = makeTemplate([
      { name: 'l1', rect: [50, 700, 250, 716] },
      { name: 'l2', rect: [50, 680, 250, 696] },
      { name: 'comb', rect: [50, 660, 250, 676], extra: '/FT /Tx /Ff 16777216 /MaxLen 10' },
      { name: 'cb', rect: [50, 640, 64, 654], extra: '/FT /Btn /AP << /N << /Yes 1 0 R /Off 1 0 R >> >>' },
      { name: 'pw', rect: [50, 630, 250, 646], extra: '/FT /Tx /Ff 8192' },
      { name: 'tiny', rect: [50, 620, 250, 624] },
    ])
    const resolver = { read: async () => template }

    const missing = await validateLayers(formWith({ l1: { path: 'explanation', continuesIn: ['missingBox'] } }), {
      resolver,
    })
    expect(missing.issues?.some((issue) => issue.message.includes('missingBox'))).toBe(true)
    expect(missing.issues?.[0]?.path).toEqual(['layers', 'pdf', 'bindings', 'l1'])

    const comb = await validateLayers(formWith({ l1: { path: 'explanation', continuesIn: ['comb'] } }), { resolver })
    expect(comb.issues?.some((issue) => issue.message.includes('comb'))).toBe(true)

    const cbTarget = await validateLayers(formWith({ l1: { path: 'explanation', continuesIn: ['cb'] } }), { resolver })
    expect(cbTarget.issues?.some((issue) => issue.message.includes('checkbox'))).toBe(true)

    const cbPrimary = await validateLayers(formWith({ cb: { path: 'explanation', continuesIn: ['l2'] } }), { resolver })
    expect(cbPrimary.issues?.some((issue) => issue.message.includes('checkbox'))).toBe(true)

    const tinyBox = await validateLayers(formWith({ l1: { path: 'explanation', continuesIn: ['l2', 'tiny'] } }), {
      resolver,
    })
    expect(
      tinyBox.issues?.some((issue) => issue.message.includes('tiny') && issue.message.includes('minimum size')),
    ).toBe(true)

    const pwTarget = await validateLayers(formWith({ l1: { path: 'explanation', continuesIn: ['pw'] } }), { resolver })
    expect(pwTarget.issues?.some((issue) => issue.message.includes('password'))).toBe(true)

    const pwPrimary = await validateLayers(formWith({ pw: { path: 'explanation', continuesIn: ['l2'] } }), { resolver })
    expect(pwPrimary.issues?.some((issue) => issue.message.includes('password'))).toBe(true)
  })

  it('does not crash validateLayers with a duplicate layer error when bindings have a continuesIn conflict', async () => {
    const template = makeTemplate([
      { name: 'l1', rect: [50, 700, 250, 716] },
      { name: 'l2', rect: [50, 680, 250, 696] },
    ])
    const result = await validateLayers(
      formWith({
        l1: { path: 'explanation', continuesIn: ['l2'] },
        l2: 'explanation',
      }),
      { resolver: { read: async () => template } },
    )
    expect((result.issues ?? []).some((issue) => issue.message.includes('could not be checked'))).toBe(false)
  })

  it('reports repeated-widget continuation targets at the primary binding path', async () => {
    const template = pdf([
      '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R 5 0 R] /DA (/Helv 10 Tf 0 g) >> >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [4 0 R 6 0 R 7 0 R] >>',
      '<< /Type /Annot /Subtype /Widget /FT /Tx /T (l1) /Rect [50 700 250 716] /P 3 0 R >>',
      '<< /FT /Tx /T (l2) /Kids [6 0 R 7 0 R] >>',
      '<< /Type /Annot /Subtype /Widget /Rect [50 680 250 696] /Parent 5 0 R /P 3 0 R >>',
      '<< /Type /Annot /Subtype /Widget /Rect [50 660 250 676] /Parent 5 0 R /P 3 0 R >>',
    ])
    const result = await validateLayers(formWith({ l1: { path: 'explanation', continuesIn: ['l2'] } }), {
      resolver: { read: async () => template },
    })
    expect(result.issues?.some((issue) => issue.message.includes('2 widgets'))).toBe(true)
    expect(result.issues?.[0]?.path).toEqual(['layers', 'pdf', 'bindings', 'l1'])
  })

  it('allows template line breaks on a single-line primary box when continuesIn is declared', async () => {
    const template = makeTemplate([
      { name: 'l1', rect: [50, 700, 250, 716] },
      { name: 'l2', rect: [50, 680, 250, 696] },
    ])
    const result = await validateLayers(
      formWith(
        { l1: { template: '{{fields.explanation}}\n{{fields.note}}', continuesIn: ['l2'] } },
        { note: { type: 'text', label: 'Note' } },
      ),
      { resolver: { read: async () => template } },
    )
    expect(result.issues ?? []).toEqual([])
  })

  it('refuses continuesIn on scalar non-text field types and checks conflicts independently across layers', () => {
    const form: Form = {
      kind: 'form',
      name: 'typed-chains',
      version: '1.0.0',
      title: 'Typed Chains',
      fields: {
        amount: { type: 'number', label: 'Amount' },
        cost: { type: 'money', label: 'Cost', currency: 'USD' },
        rate: { type: 'percentage', label: 'Rate' },
        dob: { type: 'date', label: 'DOB' },
        startTime: { type: 'time', label: 'Start time' },
        createdAt: { type: 'datetime', label: 'Created at' },
        flag: { type: 'boolean', label: 'Flag' },
        kindChoice: { type: 'enum', label: 'Kind', enum: [{ value: 'a' }] },
        note: { type: 'text', label: 'Note' },
      },
      defs: {
        total: { type: 'number', value: 'fields.amount' },
      },
      layers: {
        pdfA: {
          kind: 'file',
          mimeType: 'application/pdf',
          path: 'a.pdf',
          bindings: {
            fNum: { path: 'amount', continuesIn: ['c1'] },
            fMoney: { path: 'cost', continuesIn: ['c2'] },
            fMoneyAmount: { path: 'cost.amount', continuesIn: ['c8'] },
            fPct: { path: 'rate', continuesIn: ['c3'] },
            fDate: { path: 'dob', continuesIn: ['c4'] },
            fTime: { path: 'startTime', continuesIn: ['c9'] },
            fDatetime: { path: 'createdAt', continuesIn: ['c10'] },
            fBool: { path: 'flag', continuesIn: ['c5'] },
            fEnum: { path: 'kindChoice', continuesIn: ['c6'] },
            fDef: { path: 'defs.total', continuesIn: ['c7'] },
          },
        },
        pdfB: {
          kind: 'file',
          mimeType: 'application/pdf',
          path: 'b.pdf',
          bindings: {
            b1: { path: 'note', continuesIn: ['b2'] },
            b2: 'note',
          },
        },
      },
      defaultLayer: 'pdfA',
    }
    const result = validate(form)
    const messages = (result.issues ?? []).map((issue) => ({ path: issue.path, message: issue.message }))
    for (const key of [
      'fNum',
      'fMoney',
      'fMoneyAmount',
      'fPct',
      'fDate',
      'fTime',
      'fDatetime',
      'fBool',
      'fEnum',
      'fDef',
    ]) {
      expect(
        messages.some((item) => item.message.includes(`binding "${key}"`) && item.message.includes('continuesIn')),
      ).toBe(true)
    }
    const conflict = messages.find((item) => item.message.includes('Layer "pdfB"') && item.message.includes('"b2"'))
    expect(conflict).toBeDefined()
    expect(conflict?.path).toEqual(['layers', 'pdfB', 'bindings', 'b1'])
  })
})
