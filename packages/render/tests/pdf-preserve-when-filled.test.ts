import { describe, expect, it } from 'vitest'
import { PdfBindingKeyError } from '../src/layer-bindings'
import { inspectAcroFormFields, pdfRenderer, renderPdf } from '../src/pdf'
import { assemblePdf, pagePdf, textFieldsPdf } from './pdf-fixtures'

function mixedFieldsPdf(options: {
  textValue?: string
  inheritedTextValue?: string
  checkboxV?: string
  checkboxAS?: string
  radioV?: string
  radioAS?: string
  dropdownV?: string
  signed?: boolean
}): Uint8Array {
  const textV = options.textValue !== undefined ? ` /V (${options.textValue})` : ''
  const parentV = options.inheritedTextValue !== undefined ? ` /V (${options.inheritedTextValue})` : ''
  const cbV = options.checkboxV !== undefined ? ` /V /${options.checkboxV}` : ''
  const cbAS = options.checkboxAS !== undefined ? ` /AS /${options.checkboxAS}` : ''
  const radioV = options.radioV !== undefined ? ` /V /${options.radioV}` : ''
  const radioA1AS = options.radioAS === 'OptionA' ? ' /AS /OptionA' : ' /AS /Off'
  const radioA2AS = options.radioAS === 'OptionB' ? ' /AS /OptionB' : ' /AS /Off'
  const ddV = options.dropdownV !== undefined ? ` /V (${options.dropdownV})` : ''
  const sigV = options.signed ? ' /V << /Type /Sig /Filter /Adobe.PPKLite >>' : ''

  return assemblePdf([
    { id: 1, body: '<< /Type /Catalog /Pages 2 0 R /AcroForm 14 0 R >>' },
    { id: 2, body: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
    {
      id: 3,
      body: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << >> /Annots [4 0 R 6 0 R 7 0 R 9 0 R 10 0 R 11 0 R 12 0 R 13 0 R] >>',
    },
    {
      id: 4,
      body: `<< /FT /Tx /T (applicant_name) /Subtype /Widget /Rect [20 700 220 718] /P 3 0 R${textV} >>`,
    },
    {
      id: 5,
      body: `<< /FT /Tx /T (parent)${parentV} /Kids [6 0 R] >>`,
    },
    {
      id: 6,
      body: '<< /T (child) /Parent 5 0 R /Subtype /Widget /Rect [20 670 220 688] /P 3 0 R >>',
    },
    {
      id: 7,
      body: `<< /FT /Btn /T (agree) /Subtype /Widget /Rect [20 640 34 654] /P 3 0 R${cbV}${cbAS} /AP << /N << /Off null /Yes null >> >> >>`,
    },
    {
      id: 8,
      body: `<< /FT /Btn /Ff 32768 /T (choice)${radioV} /Kids [9 0 R 10 0 R] >>`,
    },
    {
      id: 9,
      body: `<< /Parent 8 0 R /Subtype /Widget /Rect [20 600 34 614] /P 3 0 R${radioA1AS} /AP << /N << /Off null /OptionA null >> >> >>`,
    },
    {
      id: 10,
      body: `<< /Parent 8 0 R /Subtype /Widget /Rect [50 600 64 614] /P 3 0 R${radioA2AS} /AP << /N << /Off null /OptionB null >> >> >>`,
    },
    {
      id: 11,
      body: `<< /FT /Ch /Ff 131072 /T (state) /Subtype /Widget /Rect [20 560 120 578] /P 3 0 R /Opt [(CA) (NY)]${ddV} >>`,
    },
    {
      id: 12,
      body: '<< /FT /Tx /T (reviewer_note) /Subtype /Widget /Rect [20 520 220 538] /P 3 0 R /V () >>',
    },
    {
      id: 13,
      body: `<< /FT /Sig /T (sig) /Subtype /Widget /Rect [20 480 220 500] /P 3 0 R${sigV} >>`,
    },
    {
      id: 14,
      body: '<< /Fields [4 0 R 5 0 R 7 0 R 8 0 R 11 0 R 12 0 R 13 0 R] >>',
    },
  ])
}

async function fieldMap(pdf: Uint8Array): Promise<Map<string, unknown>> {
  const fields = await inspectAcroFormFields(pdf, { includeSignature: true })
  return new Map(fields.map((field) => [field.name, field.value]))
}

describe('renderPdf preserveWhenFilled and incremental rendering', () => {
  it('preserves untouched boxes and non-empty preserveWhenFilled boxes across field types', async () => {
    const base = mixedFieldsPdf({
      textValue: 'Original Applicant',
      inheritedTextValue: 'Inherited Value',
      checkboxV: 'Yes',
      checkboxAS: 'Yes',
      radioV: 'OptionA',
      radioAS: 'OptionA',
      dropdownV: 'CA',
      signed: true,
    })

    const output = await renderPdf({
      template: base,
      data: {
        applicantName: 'Attempted Overwrite',
        inheritedText: 'Attempted Inherited Overwrite',
        agree: false,
        choice: 'OptionB',
        state: 'NY',
        reviewerNote: 'Approved by reviewer',
      },
      bindings: {
        applicant_name: 'applicantName',
        'parent.child': 'inheritedText',
        agree: 'agree',
        choice: 'choice',
        state: 'state',
        reviewer_note: 'reviewerNote',
      },
      preserveWhenFilled: new Set(['applicant_name', 'parent.child', 'agree', 'choice', 'state']),
    })

    const values = await fieldMap(output)
    expect(values.get('applicant_name')).toBe('Original Applicant')
    expect(values.get('parent.child')).toBe('Inherited Value')
    const rawOutput = new TextDecoder('latin1').decode(output)
    expect(rawOutput).toContain('/V (Inherited Value)')
    expect(rawOutput).not.toContain('Attempted Inherited Overwrite')
    expect(values.get('agree')).toBe(true)
    expect(values.get('choice')).toBe('OptionA')
    expect(values.get('state')).toEqual(['CA'])
    expect(values.get('reviewer_note')).toBe('Approved by reviewer')
  })

  it('preserves checkbox and radio filled only via widget /AS state', async () => {
    const base = mixedFieldsPdf({
      checkboxAS: 'Yes',
      radioAS: 'OptionA',
    })

    const output = await renderPdf({
      template: base,
      data: {
        agree: false,
        choice: 'OptionB',
        reviewerNote: 'Checked',
      },
      bindings: {
        agree: 'agree',
        choice: 'choice',
        reviewer_note: 'reviewerNote',
      },
      preserveWhenFilled: new Set(['agree', 'choice']),
    })

    const values = await fieldMap(output)
    expect(values.get('agree')).toBe(true)
    expect(values.get('choice')).toBe('OptionA')
    expect(values.get('reviewer_note')).toBe('Checked')
    const rawText = new TextDecoder('latin1').decode(output)
    expect(rawText).not.toContain('/V /OptionB')
  })

  it('fills empty boxes even when listed in preserveWhenFilled', async () => {
    const base = mixedFieldsPdf({
      textValue: '',
      checkboxV: 'Off',
      checkboxAS: 'Off',
      radioV: 'Off',
      radioAS: 'Off',
      dropdownV: '',
    })

    const output = await renderPdf({
      template: base,
      data: {
        applicantName: 'Filled Into Empty Box',
        agree: true,
        choice: 'OptionB',
        state: 'NY',
        reviewerNote: 'Done',
      },
      bindings: {
        applicant_name: 'applicantName',
        agree: 'agree',
        choice: 'choice',
        state: 'state',
        reviewer_note: 'reviewerNote',
      },
      preserveWhenFilled: new Set(['applicant_name', 'agree', 'choice', 'state']),
    })

    const values = await fieldMap(output)
    expect(values.get('applicant_name')).toBe('Filled Into Empty Box')
    expect(values.get('agree')).toBe(true)
    expect(values.get('choice')).toBe('OptionB')
    expect(values.get('state')).toEqual(['NY'])
    expect(values.get('reviewer_note')).toBe('Done')
  })

  it('preserves untouched pre-filled boxes when data omits those paths', async () => {
    const base = mixedFieldsPdf({ textValue: '(555) 234-5678' })

    const output = await renderPdf({
      template: base,
      data: { reviewerNote: 'Verified' },
      bindings: {
        applicant_name: 'applicantPhone',
        reviewer_note: 'reviewerNote',
      },
    })

    const values = await fieldMap(output)
    expect(values.get('applicant_name')).toBe('(555) 234-5678')
    expect(values.get('reviewer_note')).toBe('Verified')
  })

  it('forwards ctx.preserveWhenFilled through pdfRenderer', async () => {
    const base = textFieldsPdf(['a', 'b'])
    const firstPass = await renderPdf({
      template: base,
      data: { a: 'Keep Me' },
      bindings: { a: 'a', b: 'b' },
    })

    const renderer = pdfRenderer()
    const secondPass = await renderer.render({
      kind: 'form',
      template: {
        type: 'pdf',
        mimeType: 'application/pdf',
        content: firstPass,
        bindings: { a: 'fields.a', b: 'fields.b' },
      },
      artifact: {
        kind: 'form',
        name: 'test',
        version: '1.0.0',
        fields: {
          a: { type: 'text', label: 'A' },
          b: { type: 'text', label: 'B' },
        },
      },
      data: { fields: { a: 'Overwrite Attempt', b: 'New Value' } },
      ctx: { preserveWhenFilled: new Set(['a']) },
    })

    const values = await fieldMap(secondPass)
    expect(values.get('a')).toBe('Keep Me')
    expect(values.get('b')).toBe('New Value')
  })

  it('throws PdfBindingKeyError when base PDF lacks bound AcroForm fields', async () => {
    await expect(
      renderPdf({
        template: pagePdf([[612, 792]]),
        data: { a: 'value' },
        bindings: { missing_box: 'a' },
      }),
    ).rejects.toThrow(PdfBindingKeyError)
  })

  it('skips unused missing fields with allowUnusedMissingFields while refusing needed missing fields or zero matches', async () => {
    const partial = textFieldsPdf(['a'])
    const ok = await renderPdf({
      template: partial,
      data: { a: 'Filled' },
      bindings: { a: 'a', missing_unused: 'b' },
      allowUnusedMissingFields: true,
    })
    expect((await fieldMap(ok)).get('a')).toBe('Filled')

    await expect(
      renderPdf({
        template: partial,
        data: { a: 'Filled', b: 'Needs Missing Field' },
        bindings: { a: 'a', missing_unused: 'b' },
        allowUnusedMissingFields: true,
      }),
    ).rejects.toThrow(PdfBindingKeyError)

    await expect(
      renderPdf({
        template: textFieldsPdf(['unrelated']),
        data: { a: 'Filled' },
        bindings: { a: 'a', missing_unused: 'b' },
        allowUnusedMissingFields: true,
      }),
    ).rejects.toThrow(PdfBindingKeyError)
  })
})
