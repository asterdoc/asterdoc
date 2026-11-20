import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SCHEMA_VERSION } from '@asterdoc/core'
import { runCli } from '../setup/spawn-cli'

const form = {
  $schema: `https://schema.asterdoc.com/${SCHEMA_VERSION}.json`,
  kind: 'form',
  name: 'kinds',
  version: '1.0.0',
  title: 'Kinds',
  fields: {
    ssn: { type: 'text', label: 'SSN', sensitive: true, maxLength: 9 },
    rows: { type: 'list', label: 'Rows', minItems: 1, item: { type: 'text', label: 'Row', maxLength: 10 } },
  },
  layers: { note: { kind: 'file', mimeType: 'text/markdown', path: 'note.md' } },
  defaultLayer: 'note',
  tests: [
    { name: 'one', input: { fields: { ssn: '123456789' } }, expect: { valid: true } },
    { name: 'two', input: { fields: { ssn: '987654321' } }, expect: { valid: true } },
  ],
}

interface ValidateJson {
  ok: boolean
  warnings: Array<{ kind: string; message: string }>
  warningSummary?: Array<{ kind: string; count: number; folded?: true }>
}

const SENSITIVE = 'sets the sensitive field fields.ssn'

describe('asterdoc validate counts warnings by kind', () => {
  let dir: string
  let file: string

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'asterdoc-validate-kinds-'))
    file = path.join(dir, 'kinds.json')
    await writeFile(file, JSON.stringify(form))
    await writeFile(path.join(dir, 'note.md'), '# Note\n')
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('lists every warning and ends the text output with a count per kind', async () => {
    const text = await runCli(['validate', file], { cwd: dir })
    expect(text.exitCode, text.stderr).toBe(0)
    expect(text.stdout.match(new RegExp(SENSITIVE, 'g'))).toHaveLength(2)
    expect(text.stdout).toContain(
      'Warnings by kind:\n  sensitive-test-input      2\n  checksum-missing          1\n  list-presence             1\n\n✓ Valid (4 warnings)',
    )
  }, 60_000)

  it('gives each JSON warning its kind and adds the summary', async () => {
    const json = await runCli(['validate', file, '--json'], { cwd: dir })
    expect(json.exitCode, json.stderr).toBe(0)
    const output = JSON.parse(json.stdout) as ValidateJson
    expect(output.warnings.map((warning) => warning.kind)).toEqual([
      'checksum-missing',
      'list-presence',
      'sensitive-test-input',
      'sensitive-test-input',
    ])
    expect(output.warningSummary).toEqual([
      { kind: 'sensitive-test-input', count: 2 },
      { kind: 'checksum-missing', count: 1 },
      { kind: 'list-presence', count: 1 },
    ])
  }, 60_000)

  it('folds each kind given to --quiet-warning: counted in the summary, not listed', async () => {
    const text = await runCli(
      ['validate', file, '--quiet-warning', 'sensitive-test-input', '--quiet-warning', 'checksum-missing'],
      { cwd: dir },
    )
    expect(text.exitCode, text.stderr).toBe(0)
    expect(text.stdout).not.toContain(SENSITIVE)
    expect(text.stdout).not.toContain('No checksum set')
    expect(text.stdout).toContain('an absent list passes')
    expect(text.stdout).toContain('  sensitive-test-input      2  (folded)')
    expect(text.stdout).toContain('✓ Valid (4 warnings)')

    const json = await runCli(['validate', file, '--json', '--quiet-warning', 'sensitive-test-input'], { cwd: dir })
    const output = JSON.parse(json.stdout) as ValidateJson
    expect(output.warnings.map((warning) => warning.kind)).toEqual(['checksum-missing', 'list-presence'])
    expect(output.warningSummary?.[0]).toEqual({ kind: 'sensitive-test-input', count: 2, folded: true })
  }, 60_000)

  it('refuses a kind it does not know and names the kinds it does', async () => {
    const result = await runCli(['validate', file, '--quiet-warning', 'sensitive'], { cwd: dir })
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain('unknown warning kind "sensitive" for --quiet-warning')
    expect(result.stderr).toContain('sensitive-test-input')
  }, 60_000)
})
