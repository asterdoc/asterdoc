import type { Bindings, Form } from '@asterdoc/types'
import { describe, expect, it } from 'vitest'
import {
  pdfBoxCapacities,
  pdfPrintFailures,
  readPdfPrintProfile,
  renderPdf,
  TYPICAL_TEXT,
  type PdfBoxCapacity,
} from '../src/pdf'
import { acroFieldsPdf, type FixtureField } from './pdf-fixtures'

const MULTILINE = 1 << 12
const COMB = 1 << 24

const form = {
  kind: 'form',
  name: 'boxes',
  fields: {
    relationship: { type: 'text' },
    notes: { type: 'text' },
    code: { type: 'text' },
    digits: { type: 'text' },
    email: { type: 'email' },
    status: { type: 'enum', enum: [{ value: 'single' }, { value: 'married' }] },
    ssn: { type: 'text', mask: '###-##-####' },
    zip: { type: 'text', pattern: '^[0-9]{5}$' },
    born: { type: 'date' },
    city: { type: 'text' },
    state: { type: 'text' },
    home: { type: 'address' },
    agreed: { type: 'boolean' },
  },
} as unknown as Form

const boxes: FixtureField[] = [
  { name: 'Relationship', rect: [20, 700, 260, 714], da: '/Helv 10 Tf 0 g' },
  { name: 'Notes', rect: [20, 600, 220, 650], da: '/Helv 10 Tf 0 g', flags: MULTILINE },
  { name: 'Code', rect: [20, 560, 260, 574], da: '/Helv 10 Tf 0 g', maxLen: 9 },
  { name: 'Digits', rect: [20, 540, 140, 554], da: '/Helv 10 Tf 0 g', flags: COMB, maxLen: 6 },
  { name: 'Email', rect: [20, 520, 260, 534], da: '/Helv 10 Tf 0 g' },
  { name: 'Status', rect: [20, 500, 260, 514], da: '/Helv 10 Tf 0 g' },
  { name: 'Ssn', rect: [20, 480, 260, 494], da: '/Helv 10 Tf 0 g' },
  { name: 'Zip', rect: [20, 460, 260, 474], da: '/Helv 10 Tf 0 g' },
  { name: 'Born', rect: [20, 440, 260, 454], da: '/Helv 10 Tf 0 g' },
  { name: 'BornYear', rect: [20, 420, 260, 434], da: '/Helv 10 Tf 0 g' },
  { name: 'Place', rect: [20, 400, 260, 414], da: '/Helv 10 Tf 0 g' },
  { name: 'Street', rect: [20, 380, 260, 394], da: '/Helv 10 Tf 0 g' },
  { name: 'Country', rect: [20, 360, 260, 374], da: '/Helv 10 Tf 0 g' },
  { name: 'Agreed', rect: [20, 340, 34, 354], type: 'Btn' },
]

const bindings: Bindings = {
  Relationship: 'relationship',
  Notes: 'notes',
  Code: 'code',
  Digits: 'digits',
  Email: 'email',
  Status: 'status',
  Ssn: 'ssn',
  Zip: 'zip',
  Born: 'born',
  BornYear: { path: 'born', format: { date: { pattern: 'YYYY' } } },
  Place: { template: '{{fields.city}}, {{fields.state}}' },
  Street: 'home.line1',
  Country: 'home.country',
  Agreed: 'agreed',
}

const template = acroFieldsPdf(boxes)
const profile = () => readPdfPrintProfile({ template, form, bindings })
const typical = (length: number) => TYPICAL_TEXT.repeat(Math.ceil(length / TYPICAL_TEXT.length)).slice(0, length)

async function capacityOf(field: string): Promise<PdfBoxCapacity | undefined> {
  return pdfBoxCapacities(await profile()).find((capacity) => capacity.field === field)
}

async function refusals(fields: Record<string, unknown>): Promise<string[]> {
  return pdfPrintFailures(await profile(), { data: { fields } }).map((failure) => failure.message)
}

describe('the capacity of a free-text box', () => {
  it('gives a one-line box its own size and the minimum size, with the characters of usual text at each', async () => {
    const capacity = await capacityOf('Relationship')
    expect(capacity).toEqual({
      field: 'Relationship',
      paths: ['relationship'],
      text: ['relationship'],
      template: false,
      size: 10,
      characters: expect.any(Number),
      readableSize: 8,
      charactersReadable: expect.any(Number),
      minimumSize: 6,
      charactersAtMinimum: expect.any(Number),
    })
    expect(capacity!.charactersReadable).toBeGreaterThan(capacity!.characters)
    expect(capacity!.charactersReadable).toBeLessThan(capacity!.charactersAtMinimum)
    expect(capacity!.characters).toBeGreaterThan(40)
    expect(capacity!.charactersAtMinimum).toBeGreaterThan(capacity!.characters)
  })

  it('reads a box whose own size is under 8 pt at that size', async () => {
    const small = acroFieldsPdf([{ name: 'Tiny', rect: [20, 700, 260, 714], da: '/Helv 7 Tf 0 g' }])
    const [capacity] = pdfBoxCapacities(
      await readPdfPrintProfile({ template: small, form, bindings: { Tiny: 'relationship' } }),
    )
    expect(capacity!.size).toBe(7)
    expect(capacity!.readableSize).toBe(7)
    expect(capacity!.charactersReadable).toBe(capacity!.characters)
  })

  it('gives a multi-line box its lines at its own size', async () => {
    const capacity = await capacityOf('Notes')
    expect(capacity).toMatchObject({ size: 10, minimumSize: 6, lines: 4 })
    expect(capacity!.characters).toBeGreaterThan(100)
    expect(capacity!.charactersAtMinimum).toBeGreaterThan(capacity!.characters)
  })

  it('caps both counts at the MaxLen of the box, and reports it', async () => {
    expect(await capacityOf('Code')).toMatchObject({ characters: 9, charactersAtMinimum: 9, maxLength: 9 })
  })

  it('gives a comb box its cells', async () => {
    expect(await capacityOf('Digits')).toMatchObject({ characters: 6, charactersAtMinimum: 6, comb: 6 })
  })

  it('measures an email and a text member of an address', async () => {
    expect(await capacityOf('Email')).toMatchObject({ paths: ['email'], size: 10 })
    expect(await capacityOf('Street')).toMatchObject({ paths: ['home.line1'], size: 10 })
  })

  it('gives a template box once, with every value it prints and that it is shared', async () => {
    expect(await capacityOf('Place')).toMatchObject({
      paths: ['city', 'state'],
      text: ['city', 'state'],
      template: true,
    })
  })

  it('gives no capacity to a box whose value the filler does not write as free text', async () => {
    const measured = pdfBoxCapacities(await profile()).map((capacity) => capacity.field)
    for (const field of ['Status', 'Ssn', 'Zip', 'Born', 'BornYear', 'Country', 'Agreed'])
      expect(measured).not.toContain(field)
  })
})

describe('the capacity agrees with what a render accepts', () => {
  it.each(['Relationship', 'Notes'])('%s: usual text of the minimum-size capacity prints', async (field) => {
    const capacity = (await capacityOf(field))!
    const path = capacity.paths[0]!
    expect(await refusals({ [path]: typical(capacity.charactersAtMinimum) })).toEqual([])
    await expect(
      renderPdf({ template, form, bindings, data: { fields: { [path]: typical(capacity.charactersAtMinimum) } } }),
    ).resolves.toBeInstanceOf(Uint8Array)
  })

  it.each(['Relationship', 'Notes'])('%s: clearly longer usual text is refused', async (field) => {
    const capacity = (await capacityOf(field))!
    const path = capacity.paths[0]!
    const longer = typical(capacity.charactersAtMinimum + 20)
    expect(await refusals({ [path]: longer })).toEqual([
      expect.stringContaining('the value does not fit at the minimum size of 6 pt'),
    ])
    await expect(renderPdf({ template, form, bindings, data: { fields: { [path]: longer } } })).rejects.toThrow(
      'does not fit at the minimum size',
    )
  })
})
