import { runCli } from '../setup/spawn-cli'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import path from 'node:path'
import fs from 'node:fs/promises'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

const fixture = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../fixtures/optional-list-and-warning-rule.json',
)

interface ValidateJson {
  ok: boolean
  warnings: Array<{ message: string; path?: string[] }>
}

describe('asterdoc validate on a list with minItems and no required', () => {
  let dir: string

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'asterdoc-validate-least-count-'))
  })

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('stays valid and warns that an absent list passes, in the JSON and the text output', async () => {
    const json = await runCli(['validate', fixture, '--json'])
    expect(json.exitCode, json.stderr).toBe(0)
    const output = JSON.parse(json.stdout) as ValidateJson
    expect(output.ok).toBe(true)
    expect(output.warnings).toEqual([
      expect.objectContaining({
        path: ['fields', 'rows', 'required'],
        message: expect.stringContaining('an absent list passes'),
      }),
    ])

    const text = await runCli(['validate', fixture])
    expect(text.exitCode).toBe(0)
    expect(text.stdout).toContain(
      'Fields:\n  ⚠ Field "fields.rows" has minItems: 1 and no required: an absent list passes',
    )
    expect(text.stdout).toContain('✓ Valid (1 warning)')
  })

  it('gives no warning for the list once it is required', async () => {
    const artifact = JSON.parse(await fs.readFile(fixture, 'utf8')) as { fields: { rows: Record<string, unknown> } }
    artifact.fields.rows.required = true
    const file = path.join(dir, 'required.json')
    await fs.writeFile(file, JSON.stringify(artifact))
    const json = await runCli(['validate', file, '--json'])
    expect(json.exitCode, json.stderr).toBe(0)
    expect((JSON.parse(json.stdout) as ValidateJson).warnings).toEqual([])
    const text = await runCli(['validate', file])
    expect(text.stdout).not.toContain('Fields:')
  })
})
