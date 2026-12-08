import { describe, expect, it } from 'vitest'
import { a } from '@/artifacts'
import { buildRendererLayer } from '@/artifacts/shared/render-layer'
import { createMemoryResolver } from '@asterdoc/resolvers/memory'
import { inspectAcroFormFields, renderPdf } from '@asterdoc/render/pdf'

function buildAcroPdf(fieldNames: string[]): Uint8Array {
  const encoder = new TextEncoder()
  const fieldObjects = fieldNames.map((name, index) => {
    const id = index + 4
    const y = 700 - index * 30
    return {
      id,
      body: `<< /FT /Tx /T (${name}) /Subtype /Widget /Rect [20 ${y} 280 ${y + 18}] /P 3 0 R /V () >>`,
    }
  })
  const fields = fieldObjects.map(({ id }) => `${id} 0 R`).join(' ')
  const acroFormId = fieldObjects.length + 4
  const objects = [
    { id: 1, body: `<< /Type /Catalog /Pages 2 0 R /AcroForm ${acroFormId} 0 R >>` },
    { id: 2, body: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
    { id: 3, body: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << >> /Annots [${fields}] >>` },
    ...fieldObjects,
    { id: acroFormId, body: `<< /Fields [${fields}] >>` },
  ]
  const chunks: Uint8Array[] = [encoder.encode('%PDF-1.5\n')]
  const offsets = new Map<number, number>()
  let offset = chunks[0]!.length
  for (const obj of objects) {
    offsets.set(obj.id, offset)
    const entry = encoder.encode(`${obj.id} 0 obj\n${obj.body}\nendobj\n`)
    chunks.push(entry)
    offset += entry.length
  }
  const size = acroFormId + 1
  let xref = `xref\n0 ${size}\n0000000000 65535 f \n`
  for (let id = 1; id < size; id += 1) {
    xref += `${String(offsets.get(id)!).padStart(10, '0')} 00000 n \n`
  }
  xref += `trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`
  chunks.push(encoder.encode(xref))
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
  const output = new Uint8Array(total)
  let cursor = 0
  for (const chunk of chunks) {
    output.set(chunk, cursor)
    cursor += chunk.length
  }
  return output
}

const blankPdf = buildAcroPdf([
  'applicant_first_name',
  'applicant_phone',
  'applicant_city',
  'surgeon_header_applicant',
  'shared_note',
  'surgeon_finding',
])

const definition = {
  kind: 'form' as const,
  name: 'two-party-exam',
  version: '1.0.0',
  filledBy: 'applicant',
  parties: {
    applicant: { label: 'Applicant', partyType: 'person' as const, filledBy: 'applicant' },
    civilSurgeon: { label: 'Civil Surgeon', partyType: 'person' as const, filledBy: 'civilSurgeon' },
  },
  fields: {
    applicantPhone: { type: 'phone' as const, label: 'Applicant Phone', filledBy: 'applicant' },
    contact: {
      type: 'fieldset' as const,
      label: 'Contact',
      filledBy: 'applicant',
      fields: {
        city: { type: 'text' as const, label: 'City' },
      },
    },
    sharedNote: {
      type: 'text' as const,
      label: 'Shared Note',
      filledBy: ['applicant', 'civilSurgeon'],
    },
    surgeonFinding: {
      type: 'text' as const,
      label: 'Surgeon Finding',
      filledBy: 'civilSurgeon',
      required: true,
    },
  },
  defaultLayer: 'pdf',
  layers: {
    pdf: {
      kind: 'file' as const,
      mimeType: 'application/pdf',
      path: 'blank.pdf',
      bindings: {
        applicant_first_name: 'parties.applicant.firstName',
        applicant_phone: { path: 'fields.applicantPhone', format: { phone: { style: 'national' as const } } },
        applicant_city: 'fields.contact.city',
        surgeon_header_applicant: 'parties.applicant.firstName',
        shared_note: 'fields.sharedNote',
        surgeon_finding: 'fields.surgeonFinding',
      },
    },
    summary: {
      kind: 'inline' as const,
      mimeType: 'text/markdown',
      text: 'Finding: {{fields.surgeonFinding}}',
    },
  },
}

async function fieldValues(pdf: Uint8Array): Promise<Record<string, unknown>> {
  const fields = await inspectAcroFormFields(pdf)
  return Object.fromEntries(fields.map((field) => [field.name, field.value]))
}

describe('incremental PDF continuation with basePdf and preserveRoles', () => {
  it('preserves filled prior-role boxes, fills empty cross-role boxes, and fills active-role and shared boxes on RuntimeForm and FormInstance', async () => {
    const basePdf = await renderPdf({
      template: blankPdf,
      data: {
        applicantFirstName: 'Elena',
        applicantPhone: '(555) 234-5678',
        applicantCity: 'Portland',
        sharedNote: 'Initial note',
      },
      bindings: {
        applicant_first_name: 'applicantFirstName',
        applicant_phone: 'applicantPhone',
        applicant_city: 'applicantCity',
        shared_note: 'sharedNote',
      },
    })

    const resolver = createMemoryResolver({ contents: { 'blank.pdf': blankPdf } })
    const form = await a.form.load(definition, { resolver })

    const secondPartyPayload = {
      parties: {
        applicant: { id: 'applicant-0', name: 'Elena Changed', firstName: 'Elena Changed' },
        civilSurgeon: { id: 'civilSurgeon-0', name: 'Dr. Sam Okafor', firstName: 'Sam', lastName: 'Okafor' },
      },
      fields: {
        contact: { city: 'Seattle' },
        sharedNote: 'Updated by surgeon',
        surgeonFinding: 'Cleared',
      },
    }

    const fromInstance = (await form.render({
      data: secondPartyPayload,
      basePdf,
      preserveRoles: ['applicant'],
    })) as Uint8Array

    const instanceValues = await fieldValues(fromInstance)
    expect(instanceValues.applicant_first_name).toBe('Elena')
    expect(instanceValues.applicant_phone).toBe('(555) 234-5678')
    expect(instanceValues.applicant_city).toBe('Portland')
    expect(instanceValues.surgeon_header_applicant).toBe('Elena Changed')
    expect(instanceValues.shared_note).toBe('Updated by surgeon')
    expect(instanceValues.surgeon_finding).toBe('Cleared')

    const draft = form.fill(secondPartyPayload, {
      context: { as: ['civilSurgeon'], given: ['applicant'] },
    })
    const fromRuntime = (await draft.render({
      basePdf,
      preserveRoles: ['applicant'],
    })) as Uint8Array

    const runtimeValues = await fieldValues(fromRuntime)
    expect(runtimeValues).toEqual(instanceValues)
  })

  it('rejects basePdf on a non-PDF layer and rejects preserveRoles without basePdf', async () => {
    const resolver = createMemoryResolver({ contents: { 'blank.pdf': blankPdf } })
    const form = await a.form.load(definition, { resolver })
    const draft = form.fill({
      parties: {
        civilSurgeon: { name: 'Dr. Sam Okafor' },
      },
      fields: { surgeonFinding: 'Cleared' },
    })

    await expect(form.render({ layer: 'summary', basePdf: blankPdf })).rejects.toThrow(/basePdf.*PDF layer/i)
    await expect(draft.render({ layer: 'summary', basePdf: blankPdf })).rejects.toThrow(/basePdf.*PDF layer/i)
    await expect(form.render({ preserveRoles: ['applicant'] })).rejects.toThrow(/preserveRoles.*basePdf/i)
    await expect(draft.render({ preserveRoles: ['applicant'] })).rejects.toThrow(/preserveRoles.*basePdf/i)
  })

  it('skips blank layer read and checksum when basePdf is provided while still loading declared layer font', async () => {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(blankPdf)))
    const blankChecksum = `sha256:${Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')}`
    const withChecksum = {
      ...definition,
      layers: {
        ...definition.layers,
        pdf: {
          ...definition.layers.pdf,
          checksum: blankChecksum,
        },
      },
    }

    const filledBase = await renderPdf({
      template: blankPdf,
      data: { applicantFirstName: 'Elena' },
      bindings: { applicant_first_name: 'applicantFirstName' },
    })

    const readPaths: string[] = []
    const trackingResolver = {
      read: async (filePath: string): Promise<Uint8Array> => {
        readPaths.push(filePath)
        if (filePath === 'blank.pdf') return blankPdf
        throw new Error(`missing file: ${filePath}`)
      },
    }

    const form = await a.form.load(withChecksum, { resolver: trackingResolver })
    readPaths.length = 0

    const rendered = (await form.render({
      basePdf: filledBase,
      preserveRoles: ['applicant'],
      data: {
        fields: { surgeonFinding: 'Cleared' },
      },
    })) as Uint8Array

    expect(readPaths).toEqual([])
    const values = await fieldValues(rendered)
    expect(values.applicant_first_name).toBe('Elena')
    expect(values.surgeon_finding).toBe('Cleared')

    const withFileFont = {
      ...definition.layers.pdf,
      font: { path: 'fonts/custom.ttf' },
    }
    await expect(
      buildRendererLayer('pdf', withFileFont, undefined, trackingResolver, 'artifact', filledBase),
    ).rejects.toThrow(/fonts\/custom\.ttf/)
    expect(readPaths).toEqual(['fonts/custom.ttf'])
  })

  it('preserves single-role defs boxes, fills cross-role defs boxes, and tolerates unused missing fields in basePdf', async () => {
    const fullBlank = buildAcroPdf([
      'applicant_first_name',
      'applicant_middle_initial',
      'surgeon_header_middle_initial',
      'surgeon_finding',
      'unused_repaired_field',
    ])
    const officialPartial = buildAcroPdf([
      'applicant_first_name',
      'applicant_middle_initial',
      'surgeon_header_middle_initial',
      'surgeon_finding',
    ])

    const defForm = {
      kind: 'form' as const,
      name: 'defs-and-partial-base',
      version: '1.0.0',
      filledBy: 'applicant',
      parties: {
        applicant: { label: 'Applicant', partyType: 'person' as const, filledBy: 'applicant' },
        civilSurgeon: { label: 'Civil Surgeon', partyType: 'person' as const, filledBy: 'civilSurgeon' },
      },
      fields: {
        surgeonFinding: { type: 'text' as const, label: 'Finding', filledBy: 'civilSurgeon', required: true },
        optionalExtra: { type: 'text' as const, label: 'Optional Extra', filledBy: 'civilSurgeon' },
      },
      defs: {
        applicantMiddleInitial: {
          type: 'string' as const,
          value: 'isEmpty(parties.applicant.middleName) ? null : charAt(parties.applicant.middleName, 0)',
        },
        surgeonHeaderMiddleInitial: {
          type: 'string' as const,
          value:
            'isNotEmpty(fields.surgeonFinding) ? (isEmpty(parties.applicant.middleName) ? null : charAt(parties.applicant.middleName, 0)) : null',
        },
      },
      defaultLayer: 'pdf',
      layers: {
        pdf: {
          kind: 'file' as const,
          mimeType: 'application/pdf',
          path: 'full.pdf',
          bindings: {
            applicant_first_name: 'parties.applicant.firstName',
            applicant_middle_initial: 'defs.applicantMiddleInitial',
            surgeon_header_middle_initial: 'defs.surgeonHeaderMiddleInitial',
            surgeon_finding: 'fields.surgeonFinding',
            unused_repaired_field: 'fields.optionalExtra',
          },
        },
      },
    }

    const basePdf = await renderPdf({
      template: officialPartial,
      data: { firstName: 'Daria', middleInitial: 'Z' },
      bindings: {
        applicant_first_name: 'firstName',
        applicant_middle_initial: 'middleInitial',
      },
    })

    const resolver = createMemoryResolver({ contents: { 'full.pdf': fullBlank } })
    const loaded = await a.form.load(defForm, { resolver })

    const extracted = await loaded.extract(basePdf, { allowMissingFields: true })
    expect(extracted.data.parties).toMatchObject({ applicant: { firstName: 'Daria' } })
    expect(extracted.report.missingFields).toEqual(['unused_repaired_field'])

    const rendered = (await loaded.render({
      basePdf,
      preserveRoles: ['applicant'],
      data: {
        parties: {
          applicant: { id: 'applicant-0', name: 'Daria Elena', firstName: 'Daria', middleName: 'Elena' },
          civilSurgeon: { id: 'civilSurgeon-0', name: 'Dr. Costin' },
        },
        fields: { surgeonFinding: 'Cleared' },
      },
    })) as Uint8Array

    const values = await fieldValues(rendered)
    expect(values.applicant_first_name).toBe('Daria')
    expect(values.applicant_middle_initial).toBe('Z')
    expect(values.surgeon_header_middle_initial).toBe('E')
    expect(values.surgeon_finding).toBe('Cleared')

    await expect(
      loaded.render({
        basePdf,
        preserveRoles: ['applicant'],
        data: {
          fields: { surgeonFinding: 'Cleared', optionalExtra: 'Needs Missing Field' },
        },
      }),
    ).rejects.toThrow(/unused_repaired_field/)
  })
})
