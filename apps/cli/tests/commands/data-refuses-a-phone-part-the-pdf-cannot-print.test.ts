import { runCli } from '../setup/spawn-cli'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import path from 'node:path'
import fs from 'node:fs/promises'
import os from 'node:os'
import { ASTERDOC_SCHEMA_URL } from '@asterdoc/schemas'

const telephonePdf = [
  '%PDF-1.4',
  '1 0 obj << /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R] >> >> endobj',
  '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
  '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [4 0 R] >> endobj',
  '4 0 obj << /FT /Tx /T (telephone) /Subtype /Widget /Rect [20 700 300 714] /P 3 0 R /DA (/Helv 10 Tf 0 g) >> endobj',
  'trailer << /Root 1 0 R >>',
  '%%EOF',
].join('\n')

const contact = (binding: unknown) => ({
  $schema: ASTERDOC_SCHEMA_URL,
  kind: 'form',
  name: 'contact',
  version: '1.0.0',
  title: 'Contact sheet',
  fields: { phone: { type: 'phone', label: 'Daytime telephone', required: true } },
  layers: { pdf: { kind: 'file', mimeType: 'application/pdf', path: 'contact.pdf', bindings: { telephone: binding } } },
  defaultLayer: 'pdf',
})

const NATIONAL = { path: 'fields.phone', part: 'nationalNumber' }
const NO_PLAN = { fields: { phone: { number: '+447700900123' } } }
const PLAN = { fields: { phone: { number: '+12125551234' } } }
const PROBLEM = {
  path: 'fields.phone',
  message:
    'The "pdf" layer prints the part "nationalNumber" of this value in PDF field "telephone". +447700900123 is not a valid phone number in any numbering plan, so its part "nationalNumber" cannot be printed. Give a number that is valid in the numbering plan of its country, with the country calling code.',
}

describe('asterdoc data validate and data next, on a PDF layer that prints a part of a phone', () => {
  let dir: string

  const write = async (name: string, data: unknown) => {
    const file = path.join(dir, name)
    await fs.writeFile(file, JSON.stringify(data))
    return file
  }
  const validate = async (binding: unknown, data: unknown) =>
    runCli([
      'data',
      'validate',
      await write('contact.json', contact(binding)),
      await write('data.json', data),
      '--json',
    ])
  const next = async (binding: unknown, data: unknown) => {
    const result = await runCli([
      'data',
      'next',
      await write('contact.json', contact(binding)),
      '--data',
      await write('data.json', data),
      '--json',
    ])
    expect(result.exitCode, result.stderr).toBe(0)
    return JSON.parse(result.stdout) as { complete: boolean; problems: Array<{ path: string; message: string }> }
  }

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'asterdoc-phone-part-'))
    await fs.writeFile(path.join(dir, 'contact.pdf'), telephonePdf)
  })

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('data validate refuses a number in no numbering plan, and names the field, the value and what to give', async () => {
    const result = await validate(NATIONAL, NO_PLAN)
    expect(result.exitCode).toBe(1)
    expect(JSON.parse(result.stdout).errors).toEqual([{ field: PROBLEM.path, message: PROBLEM.message }])
    const text = await runCli(['data', 'validate', path.join(dir, 'contact.json'), path.join(dir, 'data.json')])
    expect(text.stderr).toContain(`${PROBLEM.path}: ${PROBLEM.message}`)
  })

  it('data next names a number in no numbering plan as a problem, and is not complete', async () => {
    const output = await next(NATIONAL, NO_PLAN)
    expect(output.complete).toBe(false)
    expect(output.problems).toEqual([PROBLEM])
  })

  it('accepts a number in no numbering plan when the layer prints the whole number', async () => {
    expect((await validate('fields.phone', NO_PLAN)).exitCode).toBe(0)
    const output = await next('fields.phone', NO_PLAN)
    expect(output.problems).toEqual([])
    expect(output.complete).toBe(true)
  })

  it('accepts a valid +1 number when the layer prints its national number', async () => {
    expect((await validate(NATIONAL, PLAN)).exitCode).toBe(0)
    const output = await next(NATIONAL, PLAN)
    expect(output.problems).toEqual([])
    expect(output.complete).toBe(true)
  })
})
