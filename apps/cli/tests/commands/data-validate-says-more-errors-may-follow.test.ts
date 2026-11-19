import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SCHEMA_VERSION } from '@asterdoc/core'
import { runCli } from '../setup/spawn-cli'

const form = {
  $schema: `https://schema.asterdoc.com/${SCHEMA_VERSION}.json`,
  kind: 'form',
  name: 'steps',
  version: '1.0.0',
  title: 'Steps',
  fields: {
    count: { type: 'number', label: 'Count', min: 0, max: 9 },
    ssn: { type: 'text', label: 'SSN', mask: '###-##-####' },
    name: { type: 'text', label: 'Name', required: true, maxLength: 5 },
  },
}

const NOTE = 'More errors may follow: the check stops at the first step that fails'

describe('asterdoc data validate when a step stops the check', () => {
  let dir: string
  let file: string

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'asterdoc-data-validate-steps-'))
    file = path.join(dir, 'steps.json')
    await writeFile(file, JSON.stringify(form))
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('says more errors may follow when a type error hides the mask and required errors', async () => {
    const data = JSON.stringify({ fields: { count: 'x', ssn: '12' } })
    const text = await runCli(['data', 'validate', file, data], { cwd: dir })
    expect(text.exitCode).toBe(1)
    expect(text.stderr).toContain('fields.count: Invalid input: expected number')
    expect(text.stderr).not.toContain('fields.ssn')
    expect(text.stderr).toContain(NOTE)

    const json = await runCli(['data', 'validate', file, data, '--json'], { cwd: dir })
    expect(json.exitCode).toBe(1)
    expect(JSON.parse(json.stdout)).toMatchObject({ success: false, moreErrorsMayFollow: true })
  }, 60_000)

  it('does not say so when every step ran', async () => {
    const data = JSON.stringify({ fields: { count: 3, ssn: '123-45-6789' } })
    const text = await runCli(['data', 'validate', file, data], { cwd: dir })
    expect(text.exitCode).toBe(1)
    expect(text.stderr).toContain('fields.name: Missing required field')
    expect(text.stderr).not.toContain(NOTE)

    const json = await runCli(['data', 'validate', file, data, '--json'], { cwd: dir })
    expect(JSON.parse(json.stdout)).not.toHaveProperty('moreErrorsMayFollow')
  }, 60_000)

  it('says the render check did not run when the data is not valid', async () => {
    const data = JSON.stringify({ fields: { count: 3, ssn: '123-45-6789' } })
    const result = await runCli(['data', 'validate', file, data, '--render-check', 'pdf'], { cwd: dir })
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain('Layer "pdf" was not checked: the render check runs once the data is valid.')
    const json = await runCli(['data', 'validate', file, data, '--render-check', 'pdf', '--json'], { cwd: dir })
    expect(JSON.parse(json.stdout)).toMatchObject({ moreErrorsMayFollow: true })
  }, 60_000)
})
