import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SCHEMA_VERSION } from '@asterdoc/core'
import { runCli } from '../setup/spawn-cli'

const artifact = {
  $schema: `https://schema.asterdoc.com/${SCHEMA_VERSION}.json`,
  kind: 'form',
  name: 'uncoded-address-rule',
  version: '1.0.0',
  title: 'Uncoded Address Rule',
  fields: {
    addr: { type: 'address', label: 'Address' },
  },
  rules: {
    usOnly: {
      expr: "fields.addr.country == 'US'",
      message: 'Address must be in the US',
    },
  },
}

interface ValidateJson {
  ok: boolean
  warnings: Array<{ kind: string; code?: string; message: string; path?: string[] }>
  warningSummary?: Array<{ kind: string; count: number; folded?: true }>
}

describe('asterdoc validate on uncoded address country/region comparisons', () => {
  let dir: string
  let file: string

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'asterdoc-validate-address-code-'))
    file = path.join(dir, 'form.json')
    await writeFile(file, JSON.stringify(artifact))
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('stays valid and emits an address-code-comparison warning even with no layers', async () => {
    const json = await runCli(['validate', file, '--json'])
    expect(json.exitCode, json.stderr).toBe(0)
    const output = JSON.parse(json.stdout) as ValidateJson
    expect(output.ok).toBe(true)
    expect(output.warnings).toEqual([
      expect.objectContaining({
        kind: 'address-code-comparison',
        code: 'address-code-comparison',
        path: ['rules', 'usOnly', 'expr'],
        message: expect.stringContaining('fields.addr.country'),
      }),
    ])
    expect(output.warningSummary).toEqual([{ kind: 'address-code-comparison', count: 1 }])

    const text = await runCli(['validate', file])
    expect(text.exitCode).toBe(0)
    expect(text.stdout).toContain('address-code-comparison')
    expect(text.stdout).toContain('✓ Valid (1 warning)')
  })

  it('folds address-code-comparison warnings with --quiet-warning', async () => {
    const json = await runCli(['validate', file, '--json', '--quiet-warning', 'address-code-comparison'])
    expect(json.exitCode, json.stderr).toBe(0)
    const output = JSON.parse(json.stdout) as ValidateJson
    expect(output.ok).toBe(true)
    expect(output.warnings).toEqual([])
    expect(output.warningSummary).toEqual([{ kind: 'address-code-comparison', count: 1, folded: true }])
  })
})
