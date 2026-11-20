import { runCli } from '../setup/spawn-cli'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import path from 'node:path'
import fs from 'node:fs/promises'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

const formFile = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../fixtures/optional-list-and-warning-rule.json',
)

describe('asterdoc data validate on a form with a warning rule', () => {
  let dir: string
  const write = async (data: unknown) => {
    const file = path.join(dir, 'data.json')
    await fs.writeFile(file, JSON.stringify(data))
    return file
  }

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'asterdoc-data-validate-warnings-'))
  })

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('lists a failed warning rule in the JSON output and keeps success true', async () => {
    const result = await runCli([
      'data',
      'validate',
      formFile,
      await write({ fields: { pick: 'a', rows: ['r'], note: 'hi' } }),
      '--json',
    ])
    expect(result.exitCode, result.stderr).toBe(0)
    const output = JSON.parse(result.stdout) as { success: boolean; warnings?: unknown }
    expect(output.success).toBe(true)
    expect(output.warnings).toEqual([{ ruleId: 'noteWarn', message: 'Note is set.' }])
  })

  it('prints a failed warning rule under Warnings in the text output', async () => {
    const result = await runCli([
      'data',
      'validate',
      formFile,
      await write({ fields: { pick: 'a', rows: ['r'], note: 'hi' } }),
    ])
    expect(result.exitCode, result.stderr).toBe(0)
    expect(result.stdout).toContain('✓ Instance data is valid')
    expect(result.stdout).toContain(
      'Warnings (the form accepts these values, but each is probably wrong: check it against the facts):\n  - rules.noteWarn: Note is set.',
    )
  })

  it('lists the failed warning rule beside the errors of data that is not valid', async () => {
    const artifact = JSON.parse(await fs.readFile(formFile, 'utf8')) as { fields: { pick: Record<string, unknown> } }
    artifact.fields.pick.required = true
    const strict = path.join(dir, 'strict.json')
    await fs.writeFile(strict, JSON.stringify(artifact))
    const data = await write({ fields: { rows: ['r'], note: 'hi' } })
    const json = await runCli(['data', 'validate', strict, data, '--json'])
    expect(json.exitCode).toBe(1)
    const output = JSON.parse(json.stdout) as { success: boolean; errors: Array<{ field: string }>; warnings?: unknown }
    expect(output.success).toBe(false)
    expect(output.errors.map((error) => error.field)).toEqual(['fields.pick'])
    expect(output.warnings).toEqual([{ ruleId: 'noteWarn', message: 'Note is set.' }])
    const text = await runCli(['data', 'validate', strict, data])
    expect(text.stderr).toContain('Validation failed:')
    expect(text.stderr).toContain('  - rules.noteWarn: Note is set.')
  })

  it('has no warnings key and no Warnings section when every warning rule passes', async () => {
    const data = await write({ fields: { pick: 'a', rows: ['r'] } })
    const json = await runCli(['data', 'validate', formFile, data, '--json'])
    expect(json.exitCode, json.stderr).toBe(0)
    expect(JSON.parse(json.stdout)).not.toHaveProperty('warnings')
    const text = await runCli(['data', 'validate', formFile, data])
    expect(text.stdout).not.toContain('Warnings')
  })
})
