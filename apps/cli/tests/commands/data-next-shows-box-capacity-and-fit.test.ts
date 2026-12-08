import { runCli } from '../setup/spawn-cli'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import path from 'node:path'
import fs from 'node:fs/promises'
import os from 'node:os'
import { ASTERDOC_SCHEMA_URL } from '@asterdoc/schemas'

const MULTILINE = 1 << 12

interface Box {
  name: string
  width: number
  height?: number
  flags?: number
  maxLen?: number
}

const boxesPdf = (boxes: Box[]) => {
  const ref = (index: number) => `${index + 4} 0 R`
  return [
    '%PDF-1.4',
    `1 0 obj << /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [${boxes.map((_, index) => ref(index)).join(' ')}] >> >> endobj`,
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    `3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [${boxes.map((_, index) => ref(index)).join(' ')}] >> endobj`,
    ...boxes.map((box, index) => {
      const top = 760 - index * 60
      const extra = `${box.flags === undefined ? '' : ` /Ff ${box.flags}`}${box.maxLen === undefined ? '' : ` /MaxLen ${box.maxLen}`}`
      return `${index + 4} 0 obj << /FT /Tx /T (${box.name}) /Subtype /Widget /Rect [20 ${top - (box.height ?? 14)} ${20 + box.width} ${top}] /P 3 0 R /DA (/Helv 10 Tf 0 g)${extra} >> endobj`
    }),
    'trailer << /Root 1 0 R >>',
    '%%EOF',
  ].join('\n')
}

const petition = {
  $schema: ASTERDOC_SCHEMA_URL,
  kind: 'form',
  name: 'petition',
  version: '1.0.0',
  title: 'Petition',
  fields: {
    relationship: { type: 'text', label: 'Relationship', required: true },
    duties: { type: 'text', label: 'Duties' },
    code: { type: 'text', label: 'Code' },
    status: { type: 'enum', label: 'Status', enum: [{ value: 'single' }, { value: 'married' }] },
    children: {
      type: 'list',
      label: 'Children',
      maxItems: 2,
      item: { type: 'fieldset', fields: { name: { type: 'text', label: 'Name' } } },
    },
  },
  layers: {
    pdf: {
      kind: 'file',
      mimeType: 'application/pdf',
      path: 'petition.pdf',
      bindings: {
        Relationship: 'relationship',
        Duties: 'duties',
        Code: 'code',
        Status: 'status',
        Child1: 'children[0].name',
        Child2: 'children[1].name',
      },
    },
  },
}

const pdf = boxesPdf([
  { name: 'Relationship', width: 240 },
  { name: 'Duties', width: 200, height: 50, flags: MULTILINE },
  { name: 'Code', width: 240, maxLen: 9 },
  { name: 'Status', width: 240 },
  { name: 'Child1', width: 240 },
  { name: 'Child2', width: 120 },
])

const typical = (length: number) =>
  'The quick brown fox jumps over the lazy dog '.repeat(Math.ceil(length / 44)).slice(0, length)

interface Capacity {
  size: number
  characters: number
  minimumSize: number
  charactersReadable: number
  charactersAtMinimum: number
  lines?: number
  maxLength?: number
}

interface NextJson {
  complete: boolean
  problems: Array<{ path: string; message: string }>
  open: Array<{ key: string; boxes?: Array<{ path: string; layer: string; field: string; capacity: Capacity }> }>
  fitWarnings: Array<{ path: string; message: string }>
}

describe('asterdoc data next, with a PDF layer whose boxes hold different amounts of text', () => {
  let dir: string
  let formFile: string

  const dataFile = async (fields: Record<string, unknown>) => {
    const file = path.join(dir, 'data.json')
    await fs.writeFile(file, JSON.stringify({ fields }))
    return file
  }
  const json = async (fields?: Record<string, unknown>) => {
    const args = ['data', 'next', formFile, '--json']
    if (fields) args.push('--data', await dataFile(fields))
    const result = await runCli(args)
    expect(result.exitCode, result.stderr).toBe(0)
    return JSON.parse(result.stdout) as NextJson
  }
  const text = async (fields?: Record<string, unknown>) => {
    const args = ['data', 'next', formFile, '--full']
    if (fields) args.push('--data', await dataFile(fields))
    const result = await runCli(args)
    expect(result.exitCode, result.stderr).toBe(0)
    return result.stdout
  }
  const linesOf = (output: string, key: string) => {
    const lines = output.split('\n')
    const start = lines.findIndex((line) => new RegExp(`^ {2}(\\[required\\] )?${key} \\(`).test(line))
    const end = lines.findIndex((line, index) => index > start && /^ {2}\S/.test(line))
    return lines.slice(start, end === -1 ? undefined : end)
  }
  const capacity = async () => (await json()).open.find((target) => target.key === 'relationship')!.boxes![0]!.capacity

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'asterdoc-data-next-boxes-'))
    await fs.writeFile(path.join(dir, 'petition.pdf'), pdf)
    formFile = path.join(dir, 'petition.json')
    await fs.writeFile(formFile, JSON.stringify(petition))
  })

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('prints the capacity of a one-line box at its own size and at the minimum size', async () => {
    const { characters, charactersReadable, charactersAtMinimum } = await capacity()
    expect(charactersReadable).toBeGreaterThan(characters)
    expect(charactersAtMinimum).toBeGreaterThan(charactersReadable)
    expect(linesOf(await text(), 'relationship')).toContain(
      `      box: room for about ${charactersReadable} characters, at most ${charactersAtMinimum} in very small type (6 pt)`,
    )
  })

  it('prints the lines of a multi-line box, and the count of a box with a MaxLen', async () => {
    const output = await text()
    expect(linesOf(output, 'duties').find((line) => line.includes('box:'))).toMatch(
      /^ {6}box: room for about \d+ characters, at most \d+ in very small type \(6 pt\)$/,
    )
    expect(linesOf(output, 'code')).toContain("      box: at most 9 characters (the box's MaxLen)")
  })

  it('prints no box line for an enum', async () => {
    const lines = linesOf(await text(), 'status')
    expect(lines.length).toBeGreaterThan(0)
    expect(lines.some((line) => line.includes('box:'))).toBe(false)
  })

  it('prints the capacity of each row of a list where the rows differ', async () => {
    const output = await json()
    const boxes = output.open.find((target) => target.key === 'children')!.boxes!
    const [first, second] = boxes.map((box) => box.capacity)
    expect(second!.characters).toBeLessThan(first!.characters)
    expect(linesOf(await text(), 'children')).toContain(
      `            box: [0]: room for about ${first!.charactersReadable} characters, at most ${first!.charactersAtMinimum} in very small type (6 pt); [1]: room for about ${second!.charactersReadable} characters, at most ${second!.charactersAtMinimum} in very small type (6 pt)`,
    )
  })

  it('gives each box in the JSON output, with the layer and the PDF field', async () => {
    const output = await json()
    expect(output.open.find((target) => target.key === 'relationship')!.boxes).toEqual([
      { path: 'relationship', layer: 'pdf', field: 'Relationship', capacity: expect.objectContaining({ size: 10 }) },
    ])
    expect(output.open.find((target) => target.key === 'status')!.boxes).toBeUndefined()
    expect(output.fitWarnings).toEqual([])
  })

  it('lists a value too long for its box as a fit warning, and the data stays valid', async () => {
    const value = typical((await capacity()).charactersAtMinimum + 40)
    const message =
      'Cannot fill PDF field "Relationship" with fields.relationship: the value does not fit at the minimum size of 6 pt'
    const output = await json({ relationship: value })
    expect(output.problems).toEqual([])
    expect(output.fitWarnings).toEqual([{ path: 'fields.relationship', message: `Layer "pdf": ${message}` }])
    expect(output.complete).toBe(false)

    const printed = await text({ relationship: value })
    expect(printed.split('\n')[1]).toBe('Not ready to render: 1 value does not fit its box.')
    expect(printed).toContain(`\n  - fields.relationship: ${message}\n`)
    expect(printed).not.toContain('where the field description says')
    expect(printed).toContain('Shorten each value to fit without changing its meaning')
    expect(printed).toContain('never invent an acronym for a proper name')
    expect(printed).toContain('note the full value in your report')
    expect(printed).not.toContain('The form says:')

    const data = path.join(dir, 'data.json')
    const validated = await runCli(['data', 'validate', formFile, data])
    expect(validated.exitCode, validated.stderr).toBe(0)
    const checked = await runCli(['data', 'validate', formFile, data, '--render-check', 'pdf'])
    expect(checked.exitCode).toBe(1)
    expect(checked.stderr).toContain(`  - fields.relationship: ${message}`)
  })

  it('prints what the form says under a fit warning when the field has a description', async () => {
    const described = {
      ...petition,
      fields: {
        ...petition.fields,
        relationship: {
          ...petition.fields.relationship,
          description: 'If the name does not fit, put the rest in Part 14.',
        },
      },
    }
    await fs.writeFile(formFile, JSON.stringify(described))
    const value = typical((await capacity()).charactersAtMinimum + 40)
    const printed = await text({ relationship: value })
    expect(printed).toContain(
      '      The form says: Relationship — If the name does not fit, put the rest in Part 14.\n',
    )
    expect(printed).not.toContain('where the field description says')
  })

  it('gives no fit warning for a value that fits its box at the minimum size', async () => {
    const value = typical((await capacity()).charactersAtMinimum)
    const output = await json({ relationship: value })
    expect(output.fitWarnings).toEqual([])
    expect(output.complete).toBe(true)
    expect(await text({ relationship: value })).not.toContain('Fit warnings')
  })
})
