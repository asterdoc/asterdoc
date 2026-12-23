import { runCli } from '../setup/spawn-cli'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import path from 'node:path'
import fs from 'node:fs/promises'
import os from 'node:os'
import { ASTERDOC_SCHEMA_URL } from '@asterdoc/schemas'

const OPTIONAL = 150
const WARNING =
  '  - rules.employerReviewed: Items 51–52. Enter the current employer when the facts give one. Leave it blank when they do not'

const petition = {
  $schema: ASTERDOC_SCHEMA_URL,
  kind: 'form',
  name: 'petition',
  version: '1.0.0',
  title: 'Petition',
  filledBy: 'petitioner',
  parties: {
    petitioner: { label: 'Petitioner', partyType: 'person' },
    preparer: { label: 'Preparer', partyType: 'person', min: 0, filledBy: 'preparer' },
  },
  fields: {
    name: { type: 'text', label: 'Name', required: true },
    employer: { type: 'text', label: 'Current employer' },
    preparerNote: { type: 'text', label: 'Preparer note', filledBy: 'preparer' },
    hasSpouse: { type: 'boolean', label: 'Has a spouse' },
    spouse: { type: 'text', label: 'Spouse', required: 'fields.hasSpouse == true' },
    ...Object.fromEntries(
      Array.from({ length: OPTIONAL }, (_, index) => [
        `detail${index}`,
        { type: 'text', label: `Detail ${index}`, description: `Part 4, Item ${index}. Any other detail of this kind` },
      ]),
    ),
  },
  rules: {
    named: { expr: "fields.name != 'Nobody'", message: 'Give a real name' },
    employerReviewed: {
      expr: 'fields.employer != null',
      severity: 'warning',
      message: 'Items 51–52. Enter the current employer when the facts give one. Leave it blank when they do not',
    },
  },
}

describe('asterdoc data next on a form with a long optional list', () => {
  const parties = { petitioner: { name: 'Mary Person' } }
  let dir: string

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'asterdoc-next-'))
    await fs.writeFile(path.join(dir, 'petition.json'), JSON.stringify(petition))
  })
  afterEach(() => fs.rm(dir, { recursive: true, force: true }))

  const next = async (fields: object, ...flags: string[]) => {
    await fs.writeFile(path.join(dir, 'data.json'), JSON.stringify({ fields, parties }))
    const result = await runCli(
      ['data', 'next', path.join(dir, 'petition.json'), '--data', path.join(dir, 'data.json'), ...flags],
      { cwd: dir },
    )
    expect(result.exitCode, result.stderr).toBe(0)
    return result.stdout
  }
  const beforeTheListing = (text: string) => text.slice(0, text.indexOf('Open now ('))

  it('counts a warning in the state of the data and prints it before the first field', async () => {
    const text = await next({ name: 'Mary Person' }, '--as', 'petitioner')

    expect(text.split('\n')[1]).toBe(
      `Ready to render, but first check 1 warning, with ${OPTIONAL + 3} optional targets still open: fill each one you have a fact for first.`,
    )
    expect(beforeTheListing(text)).toContain(WARNING)
    expect(text.split(WARNING)).toHaveLength(2)
    expect(text).toContain(`detail${OPTIONAL - 1} (text)`)
    expect(text).not.toContain('preparerNote')
    expect(text.trimEnd().split('\n').at(-2)).toBe(
      'Correct each value under Warnings, or keep it and name it in your report.',
    )
  })

  it('prints the warning, the rule not met and the value under a "no" before the first field of a form not ready to render', async () => {
    const text = await next({ name: 'Nobody', hasSpouse: false, spouse: 'John Person' }, '--as', 'petitioner')

    expect(text.split('\n')[1]).toMatch(
      /^Not ready to render: 1 rule is not met\. Also check 1 warning and 1 value under a "no"\.$/,
    )
    const top = beforeTheListing(text)
    expect(top).toContain(WARNING)
    expect(top).toContain('Give a real name')
    expect(top).toContain('  - fields.spouse: ')
  })

  it('names nothing to check when no warning fails', async () => {
    const text = await next({ name: 'Mary Person', employer: 'Acme Inc' }, '--as', 'petitioner')

    expect(text.split('\n')[1]).toMatch(/^Ready to render, with /)
    expect(text).not.toContain('Warnings')
  })

  it('gives the same fields and warnings in --json, and stays complete', async () => {
    const output = JSON.parse(await next({ name: 'Mary Person' }, '--as', 'petitioner', '--json'))

    expect(output.complete).toBe(true)
    expect(output.warnings.map(({ ruleId }: { ruleId: string }) => ruleId)).toEqual(['employerReviewed'])
    expect(output.open).toHaveLength(OPTIONAL + 3)
  })
})

describe('asterdoc data next with no target open', () => {
  let dir: string

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'asterdoc-next-'))
  })
  afterEach(() => fs.rm(dir, { recursive: true, force: true }))

  const state = async (note: string, rules: object, ...flags: string[]) => {
    const form = {
      ...petition,
      fields: {
        note: { type: 'text', label: 'Note', required: true },
        preparerNote: { type: 'text', label: 'Preparer note', filledBy: 'preparer' },
      },
      rules,
    }
    await fs.writeFile(path.join(dir, 'petition.json'), JSON.stringify(form))
    const data = JSON.stringify({ fields: { note }, parties: { petitioner: { name: 'Mary Person' } } })
    const result = await runCli(
      ['data', 'next', path.join(dir, 'petition.json'), '--data', data, '--as', 'petitioner', ...flags],
      { cwd: dir },
    )
    expect(result.exitCode, result.stderr).toBe(0)
    return result.stdout.split('\n')[1]
  }
  const noteWarn = { expr: "fields.note != 'hi'", severity: 'warning', message: 'Note is set' }
  const outside = { expr: 'fields.preparerNote != null', message: 'Give the preparer note' }

  it('says every rule passes only when every rule was checked and passes', async () => {
    expect(await state('ok', { noteWarn })).toBe('Complete: no target is open and every rule passes.')
    expect(await state('hi', { noteWarn })).toBe('Complete: no target is open, but first check 1 warning.')
    expect(await state('ok', { noteWarn, outside })).toBe(
      'Complete: no target is open and every rule checked passes. 1 rule was not checked.',
    )
  })
})
