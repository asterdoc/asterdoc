import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { SCHEMA_VERSION } from '@asterdoc/schemas'
import { runCli } from '../setup/spawn-cli'

const definition = {
  $schema: `https://schema.asterdoc.com/${SCHEMA_VERSION}.json`,
  kind: 'form',
  name: 'application',
  version: '1.0.0',
  filledBy: 'applicant',
  parties: {
    applicant: { label: 'Applicant' },
    preparer: { label: 'Preparer', min: 0, filledBy: 'preparer' },
  },
  fields: {
    dob: { type: 'date', required: true, label: 'Date of birth' },
    firm: { type: 'text', required: true, label: 'Firm', filledBy: 'preparer' },
    firmNote: { type: 'text', label: 'Firm note', filledBy: 'preparer' },
    officeNumber: { type: 'text', label: 'Office number', filledBy: null },
  },
}
const applicant = { id: 'applicant-0', name: 'Ana Lopez' }
const preparer = { id: 'preparer-0', name: 'Jo Smith' }
const PARTY_WAIT =
  'Waiting: 2 more belong to a party that is not in the data: preparer. Add the party to open its items.'

interface Listing {
  open: Array<{ key: string; kind: string; required: boolean; filledBy?: string[] | null }>
  waiting: { count: number; on: string[] }
  complete: boolean
}

function run(args: string[], cwd: string) {
  return runCli(args, { cwd, env: { ASTERDOC_TELEMETRY_DISABLED: '1', NO_COLOR: '1' } })
}

describe('data next on a form with a role that may not exist', () => {
  let dir: string
  let form: string
  const file = async (name: string, value: unknown): Promise<string> => {
    const target = path.join(dir, name)
    await writeFile(target, JSON.stringify(value))
    return target
  }
  const listing = async (args: string[]): Promise<Listing> => {
    const result = await run(['data', 'next', form, ...args, '--json'], dir)
    expect(result.exitCode, result.stderr).toBe(0)
    return JSON.parse(result.stdout) as Listing
  }
  const keys = (output: Listing) => output.open.map((target) => target.key).sort()

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'asterdoc-absent-party-'))
    form = await file('form.json', definition)
  })

  describe('with no party of the role and no roles named', () => {
    it('offers the party as optional and not its fields, which wait on the party', async () => {
      const output = await listing([])
      expect(keys(output)).toEqual(['applicant', 'dob', 'officeNumber', 'preparer'])
      expect(output.open.find((target) => target.key === 'preparer')).toMatchObject({ kind: 'party', required: false })
      expect(output.waiting).toMatchObject({
        count: 2,
        on: ['preparer'],
        targets: [
          { key: 'firm', opens: { parties: ['preparer'] } },
          { key: 'firmNote', opens: { parties: ['preparer'] } },
        ],
      })
    })

    it('tells the filler to add the party to open its items', async () => {
      const result = await run(['data', 'next', form], dir)
      expect(result.exitCode, result.stderr).toBe(0)
      expect(result.stdout).toContain(PARTY_WAIT)
      expect(result.stdout).not.toContain('after answers to')
      expect(result.stdout).toContain('Opens when the data has the party preparer:\n  [required] firm (text): Firm\n')
    })
  })

  describe('with no party of the role and a fill for that role', () => {
    it('offers the party and holds its fields until the party is in the data', async () => {
      const output = await listing(['--as', 'preparer'])
      expect(keys(output)).toEqual(['officeNumber', 'preparer'])
      expect(output.waiting).toMatchObject({
        count: 2,
        on: ['preparer'],
        targets: [
          { key: 'firm', opens: { parties: ['preparer'] } },
          { key: 'firmNote', opens: { parties: ['preparer'] } },
        ],
      })
      expect(output.complete).toBe(true)
    })

    it('tells the filler to add the party to open its items', async () => {
      const result = await run(['data', 'next', form, '--as', 'preparer'], dir)
      expect(result.stdout).toContain(PARTY_WAIT)
      expect(result.stdout).toContain('Opens when the data has the party preparer:\n  [required] firm (text): Firm\n')
    })
  })

  describe('with no party of the role and a fill for another role', () => {
    it('does not offer the party or its fields and counts none as waiting', async () => {
      const output = await listing(['--as', 'applicant'])
      expect(keys(output)).toEqual(['applicant', 'dob', 'officeNumber'])
      expect(output.waiting).toEqual({ count: 0, on: [], targets: [] })
    })

    it('prints no waiting line', async () => {
      const result = await run(['data', 'next', form, '--as', 'applicant'], dir)
      expect(result.exitCode, result.stderr).toBe(0)
      expect(result.stdout).not.toContain('Waiting:')
      expect(result.stdout).not.toContain('preparer')
    })
  })

  it('opens the fields of the role when the data has its party', async () => {
    const data = await file('with-preparer.json', { parties: { preparer } })
    for (const roles of [[], ['--as', 'preparer']]) {
      const output = await listing([...roles, '--data', data])
      expect(output.open.find((target) => target.key === 'firm')).toMatchObject({ required: true })
      expect(keys(output)).toContain('firmNote')
      expect(output.waiting).toEqual({ count: 0, on: [], targets: [] })
      expect(output.complete).toBe(false)
    }
    const text = await run(['data', 'next', form, '--data', data], dir)
    expect(text.stdout).not.toContain('Waiting:')
  })

  it('refuses a value in a field of the role while the data has no such party', async () => {
    const data = await file('firm-only.json', {
      parties: { applicant },
      fields: { dob: '1999-04-02', firm: 'Smith LLP' },
    })
    const result = await run(['data', 'next', form, '--data', data], dir)
    expect(result.stdout).toContain(
      'fields.firm: This field belongs to Preparer (preparer), and the data has no such party.',
    )
  })

  it('keeps the words for an answer when a target waits on a field, and joins both causes', async () => {
    const mixed = await file('mixed.json', {
      ...definition,
      fields: {
        ...definition.fields,
        dobNote: { type: 'text', label: 'Birth note', visible: 'isNotEmpty(fields.dob)' },
      },
    })
    const both = await run(['data', 'next', mixed], dir)
    expect(both.stdout).toContain(
      'Waiting: 3 more can open after answers to: dob, or belong to a party that is not in the data: preparer. Add the party to open its items.',
    )
    const answers = await run(['data', 'next', mixed, '--as', 'applicant'], dir)
    expect(answers.stdout).toContain('Waiting: 1 more can open after answers to: dob.')
    expect(answers.stdout).not.toContain('Add the party')
  })

  it('names each absent party when several roles may not exist', async () => {
    const two = await file('two.json', {
      ...definition,
      parties: { ...definition.parties, interpreter: { label: 'Interpreter', min: 0, filledBy: 'interpreter' } },
      fields: {
        ...definition.fields,
        language: { type: 'text', label: 'Language', filledBy: 'interpreter' },
      },
    })
    const result = await run(['data', 'next', two], dir)
    expect(result.stdout).toContain(
      'Waiting: 3 more belong to parties that are not in the data: preparer, interpreter. Add a party to open its items.',
    )
  })
})

describe('data next --json on a target that no party gives', () => {
  let dir: string
  const file = async (name: string, value: unknown): Promise<string> => {
    const target = path.join(dir, name)
    await writeFile(target, JSON.stringify(value))
    return target
  }

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'asterdoc-null-owner-'))
  })

  it('prints filledBy null for it and the roles for a target that a party gives', async () => {
    const form = await file('form.json', definition)
    const result = await run(['data', 'next', form, '--json'], dir)
    const open = (JSON.parse(result.stdout) as Listing).open
    const office = open.find((target) => target.key === 'officeNumber')!
    expect('filledBy' in office).toBe(true)
    expect(office.filledBy).toBeNull()
    expect(open.find((target) => target.key === 'dob')!.filledBy).toEqual(['applicant'])
  })

  it('prints no filledBy on a form that states none', async () => {
    const plain = await file('plain.json', {
      $schema: definition.$schema,
      kind: 'form',
      name: 'plain',
      version: '1.0.0',
      parties: { applicant: { label: 'Applicant' } },
      fields: { dob: { type: 'date', label: 'Date of birth' } },
    })
    const result = await run(['data', 'next', plain, '--json'], dir)
    const open = (JSON.parse(result.stdout) as Listing).open
    expect(open.length).toBeGreaterThan(0)
    expect(open.every((target) => !('filledBy' in target))).toBe(true)
  })
})
