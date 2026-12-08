import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SCHEMA_VERSION } from '@asterdoc/schemas'
import { inspectAcroFormFields, renderPdf } from '@asterdoc/render/pdf'
import { runCli } from '../setup/spawn-cli'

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

const formDefinition = {
  $schema: `https://schema.asterdoc.com/${SCHEMA_VERSION}.json`,
  kind: 'form',
  name: 'medical-exam',
  version: '1.0.0',
  filledBy: 'applicant',
  parties: {
    applicant: { label: 'Applicant', partyType: 'person', filledBy: 'applicant' },
    civilSurgeon: { label: 'Civil Surgeon', partyType: 'person', filledBy: 'civilSurgeon' },
  },
  fields: {
    applicantPhone: {
      type: 'phone',
      label: 'Applicant Phone',
      filledBy: 'applicant',
    },
    priorOptionalDate: {
      type: 'date',
      label: 'Prior Optional Date',
      filledBy: 'applicant',
    },
    examFinding: {
      type: 'text',
      label: 'Exam Finding',
      filledBy: 'civilSurgeon',
      required: true,
    },
  },
  defaultLayer: 'pdf',
  layers: {
    pdf: {
      kind: 'file',
      mimeType: 'application/pdf',
      path: 'blank.pdf',
      bindings: {
        applicant_first: 'parties.applicant.firstName',
        applicant_last: 'parties.applicant.lastName',
        applicant_phone: { path: 'fields.applicantPhone', format: { phone: { style: 'national' } } },
        prior_optional_date: 'fields.priorOptionalDate',
        surgeon_header_applicant_last: 'parties.applicant.lastName',
        surgeon_name: 'parties.civilSurgeon.name',
        exam_finding: 'fields.examFinding',
      },
    },
    markdown: {
      kind: 'inline',
      mimeType: 'text/markdown',
      text: 'Finding: {{fields.examFinding}}',
    },
  },
}

function run(args: string[], cwd: string) {
  return runCli(args, { cwd, env: { ASTERDOC_TELEMETRY_DISABLED: '1', NO_COLOR: '1' } })
}

async function fieldValues(pdf: Uint8Array): Promise<Record<string, unknown>> {
  const fields = await inspectAcroFormFields(pdf)
  return Object.fromEntries(fields.map((field) => [field.name, field.value]))
}

describe('CLI incremental PDF continuation (extract --data-only + render --base)', () => {
  let dir: string
  let formFile: string
  let startPdfFile: string

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'asterdoc-base-pdf-'))
    const blankPdf = buildAcroPdf([
      'applicant_first',
      'applicant_last',
      'applicant_phone',
      'prior_optional_date',
      'surgeon_header_applicant_last',
      'surgeon_name',
      'exam_finding',
    ])
    await writeFile(path.join(dir, 'blank.pdf'), blankPdf)
    formFile = path.join(dir, 'medical-exam.json')
    await writeFile(formFile, JSON.stringify(formDefinition, null, 2))

    const startPdf = await renderPdf({
      template: blankPdf,
      data: {
        applicantFirst: 'Elena',
        applicantLast: 'Quintero',
        applicantPhone: '(614) 555-0142',
        priorOptionalDate: 'Spring 2024',
      },
      bindings: {
        applicant_first: 'applicantFirst',
        applicant_last: 'applicantLast',
        applicant_phone: 'applicantPhone',
        prior_optional_date: 'priorOptionalDate',
      },
    })
    startPdfFile = path.join(dir, 'start.pdf')
    await writeFile(startPdfFile, startPdf)
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('extracts with --data-only, drives data next, and renders with --base --check while preserving unrecoverable boxes', async () => {
    const dataFile = path.join(dir, 'data.json')
    const outPdfFile = path.join(dir, 'filled.pdf')

    const extracted = await run(['data', 'extract', formFile, startPdfFile, '--data-only', '--out', dataFile], dir)
    expect(extracted.exitCode, extracted.stderr).toBe(0)
    expect(extracted.stderr).toContain('Recovered')
    expect(extracted.stderr).toContain('applicantPhone')
    expect(extracted.stderr).toContain('--base')

    const extractedPayload = JSON.parse(await readFile(dataFile, 'utf8')) as {
      fields: Record<string, unknown>
      parties?: Record<string, unknown>
    }
    expect(extractedPayload).not.toHaveProperty('report')
    expect(extractedPayload).not.toHaveProperty('file')
    expect(extractedPayload.parties?.applicant).toMatchObject({
      firstName: 'Elena',
      lastName: 'Quintero',
    })
    expect(extractedPayload.fields.applicantPhone).toBeUndefined()

    const next = await run(
      ['data', 'next', formFile, '--as', 'civilSurgeon', '--given', 'applicant', '--data', dataFile, '--json'],
      dir,
    )
    expect(next.exitCode, next.stderr).toBe(0)
    const nextJson = JSON.parse(next.stdout) as { open: Array<{ key: string }> }
    expect(nextJson.open.map((target) => target.key).sort()).toEqual(['civilSurgeon', 'examFinding'])

    const updatedPayload = {
      ...extractedPayload,
      parties: {
        ...extractedPayload.parties,
        civilSurgeon: { name: 'Dr. Sam Okafor' },
      },
      fields: {
        ...extractedPayload.fields,
        examFinding: 'Class A/B none',
      },
    }
    await writeFile(dataFile, JSON.stringify(updatedPayload, null, 2))

    const rendered = await run(
      [
        'render',
        formFile,
        '--as',
        'civilSurgeon',
        '--given',
        'applicant',
        '--base',
        startPdfFile,
        '--data',
        dataFile,
        '--out',
        outPdfFile,
        '--check',
      ],
      dir,
    )
    expect(rendered.exitCode, `${rendered.stdout}\n${rendered.stderr}`).toBe(0)

    const outputValues = await fieldValues(new Uint8Array(await readFile(outPdfFile)))
    expect(outputValues.applicant_first).toBe('Elena')
    expect(outputValues.applicant_last).toBe('Quintero')
    expect(outputValues.applicant_phone).toBe('(614) 555-0142')
    expect(outputValues.prior_optional_date).toBe('Spring 2024')
    expect(outputValues.surgeon_header_applicant_last).toBe('Quintero')
    expect(outputValues.surgeon_name).toBe('Dr. Sam Okafor')
    expect(outputValues.exam_finding).toBe('Class A/B none')
  })

  it('keeps default data extract output unchanged without --data-only', async () => {
    const result = await run(['data', 'extract', formFile, startPdfFile], dir)
    expect(result.exitCode, result.stderr).toBe(0)
    const parsed = JSON.parse(result.stdout) as Record<string, unknown>
    expect(parsed).toHaveProperty('file')
    expect(parsed).toHaveProperty('layer', 'pdf')
    expect(parsed).toHaveProperty('data')
    expect(parsed).toHaveProperty('report')
  })

  it('rejects --data-only when target is a directory', async () => {
    const result = await run(['data', 'extract', formFile, dir, '--data-only'], dir)
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain('--data-only requires a single PDF file, not a directory')
  })

  it('rejects --base with a non-existent file or non-PDF layer', async () => {
    const dataJson = JSON.stringify({
      parties: { civilSurgeon: { name: 'Dr. Sam Okafor' } },
      fields: { examFinding: 'Cleared' },
    })

    const missing = await run(
      [
        'render',
        formFile,
        '--as',
        'civilSurgeon',
        '--base',
        path.join(dir, 'does-not-exist.pdf'),
        '--data',
        dataJson,
        '--out',
        path.join(dir, 'out.pdf'),
      ],
      dir,
    )
    expect(missing.exitCode).toBe(1)
    expect(missing.stderr).toContain('Base PDF not found')

    const nonPdf = await run(
      [
        'render',
        formFile,
        '--as',
        'civilSurgeon',
        '--layer',
        'markdown',
        '--base',
        startPdfFile,
        '--data',
        dataJson,
        '--out',
        path.join(dir, 'out.md'),
      ],
      dir,
    )
    expect(nonPdf.exitCode).toBe(1)
    expect(nonPdf.stderr).toContain('--base')
    expect(nonPdf.stderr).toContain('PDF layer')
  })

  it('extracts and renders partial official PDFs, shows raw values and def sources in --data-only, and warns when --given data is omitted', async () => {
    const partialFormFile = path.join(dir, 'partial-form.json')
    const fullBlankFile = path.join(dir, 'full-blank.pdf')
    const officialStartFile = path.join(dir, 'official-start.pdf')
    const dataFile = path.join(dir, 'partial-data.json')
    const outPdfFile = path.join(dir, 'partial-filled.pdf')

    const fullBlank = buildAcroPdf([
      'applicant_first',
      'applicant_middle_initial',
      'surgeon_header_middle_initial',
      'exam_finding',
      'repaired_extra',
    ])
    const officialBlank = buildAcroPdf([
      'applicant_first',
      'applicant_middle_initial',
      'surgeon_header_middle_initial',
      'exam_finding',
    ])
    await writeFile(fullBlankFile, fullBlank)

    const officialStart = await renderPdf({
      template: officialBlank,
      data: { first: 'Daria', mi: 'E' },
      bindings: { applicant_first: 'first', applicant_middle_initial: 'mi' },
    })
    await writeFile(officialStartFile, officialStart)

    const partialForm = {
      $schema: `https://schema.asterdoc.com/${SCHEMA_VERSION}.json`,
      kind: 'form',
      name: 'partial-official-continuation',
      version: '1.0.0',
      filledBy: 'applicant',
      parties: {
        applicant: { label: 'Applicant', partyType: 'person', filledBy: 'applicant' },
        civilSurgeon: { label: 'Civil Surgeon', partyType: 'person', filledBy: 'civilSurgeon' },
      },
      fields: {
        examFinding: { type: 'text', label: 'Exam Finding', filledBy: 'civilSurgeon', required: true },
        repairedExtra: { type: 'text', label: 'Extra', filledBy: 'civilSurgeon' },
      },
      defs: {
        applicantMiddleInitial: {
          type: 'string',
          value: 'isEmpty(parties.applicant.middleName) ? null : charAt(parties.applicant.middleName, 0)',
        },
        surgeonHeaderMiddleInitial: {
          type: 'string',
          value:
            'isNotEmpty(fields.examFinding) ? (isEmpty(parties.applicant.middleName) ? null : charAt(parties.applicant.middleName, 0)) : null',
        },
      },
      defaultLayer: 'pdf',
      layers: {
        pdf: {
          kind: 'file',
          mimeType: 'application/pdf',
          path: 'full-blank.pdf',
          bindings: {
            applicant_first: 'parties.applicant.firstName',
            applicant_middle_initial: 'defs.applicantMiddleInitial',
            surgeon_header_middle_initial: 'defs.surgeonHeaderMiddleInitial',
            exam_finding: 'fields.examFinding',
            repaired_extra: 'fields.repairedExtra',
          },
        },
      },
    }
    await writeFile(partialFormFile, JSON.stringify(partialForm, null, 2))

    const extracted = await run(
      ['data', 'extract', partialFormFile, officialStartFile, '--data-only', '--out', dataFile],
      dir,
    )
    expect(extracted.exitCode, extracted.stderr).toBe(0)
    expect(extracted.stderr).toContain('repaired_extra')
    expect(extracted.stderr).toContain('defs.applicantMiddleInitial')
    expect(extracted.stderr).toContain('"applicant_middle_initial" = "E"')
    expect(extracted.stderr).toContain('initial recovered into parties.applicant.middleName')

    const warnOnlySurgeon = await run(
      [
        'render',
        partialFormFile,
        '--as',
        'civilSurgeon',
        '--given',
        'applicant',
        '--base',
        officialStartFile,
        '--data',
        JSON.stringify({
          parties: { civilSurgeon: { name: 'Dr. Sam' } },
          fields: { examFinding: 'Cleared' },
        }),
        '--out',
        outPdfFile,
      ],
      dir,
    )
    expect(warnOnlySurgeon.exitCode, warnOnlySurgeon.stderr).toBe(0)
    expect(warnOnlySurgeon.stderr).toContain('contains no values for applicant')

    const extractedPayload = JSON.parse(await readFile(dataFile, 'utf8')) as {
      fields: Record<string, unknown>
      parties?: { applicant?: Record<string, unknown> }
    }
    expect(extractedPayload.parties?.applicant).toMatchObject({
      firstName: 'Daria',
      middleName: 'E',
    })
    await writeFile(
      dataFile,
      JSON.stringify(
        {
          ...extractedPayload,
          parties: {
            ...extractedPayload.parties,
            civilSurgeon: { name: 'Dr. Sam' },
          },
          fields: { ...extractedPayload.fields, examFinding: 'Cleared' },
        },
        null,
        2,
      ),
    )

    const rendered = await run(
      [
        'render',
        partialFormFile,
        '--as',
        'civilSurgeon',
        '--given',
        'applicant',
        '--base',
        officialStartFile,
        '--data',
        dataFile,
        '--out',
        outPdfFile,
        '--check',
      ],
      dir,
    )
    expect(rendered.exitCode, `${rendered.stdout}\n${rendered.stderr}`).toBe(0)
    expect(rendered.stderr).not.toContain('contains no values for applicant')

    const values = await fieldValues(new Uint8Array(await readFile(outPdfFile)))
    expect(values.applicant_first).toBe('Daria')
    expect(values.applicant_middle_initial).toBe('E')
    expect(values.surgeon_header_middle_initial).toBe('E')
    expect(values.exam_finding).toBe('Cleared')

    const fullMiddleRender = await run(
      [
        'render',
        partialFormFile,
        '--as',
        'applicant',
        '--data',
        JSON.stringify({
          parties: { applicant: { name: 'Daria Elena', firstName: 'Daria', middleName: 'Elena' } },
          fields: {},
        }),
        '--out',
        path.join(dir, 'applicant-only.pdf'),
        '--check',
      ],
      dir,
    )
    expect(fullMiddleRender.exitCode, `${fullMiddleRender.stdout}\n${fullMiddleRender.stderr}`).toBe(0)
  })
})
