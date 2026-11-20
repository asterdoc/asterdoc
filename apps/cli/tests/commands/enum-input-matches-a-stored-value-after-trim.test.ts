import { runCli } from '../setup/spawn-cli'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import path from 'node:path'
import fs from 'node:fs/promises'
import os from 'node:os'
import { ASTERDOC_SCHEMA_URL } from '@asterdoc/schemas'

const states = (values: string[]) => ({
  $schema: ASTERDOC_SCHEMA_URL,
  kind: 'form',
  name: 'states',
  version: '1.0.0',
  title: 'States',
  fields: { state: { type: 'enum', label: 'State', enum: values.map((value) => ({ value })) } },
})

describe('an enum whose stored values have a space', () => {
  let dir: string
  const write = async (name: string, data: unknown) => {
    const file = path.join(dir, name)
    await fs.writeFile(file, JSON.stringify(data))
    return file
  }

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'asterdoc-enum-trim-'))
  })

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('takes the value without the space in data validate, data next and data fill, and stores the stored value', async () => {
    const form = await write('states.json', states([' TX', ' NY']))
    const data = await write('data.json', { fields: { state: 'TX' } })

    const validated = await runCli(['data', 'validate', form, data, '--json'])
    expect(validated.exitCode, validated.stdout).toBe(0)
    expect((JSON.parse(validated.stdout) as { data: unknown }).data).toEqual({ fields: { state: ' TX' } })

    const next = await runCli(['data', 'next', form, '--data', data, '--json'])
    expect(next.exitCode, next.stderr).toBe(0)
    expect(JSON.parse(next.stdout) as { problems: unknown[]; complete: boolean }).toMatchObject({
      problems: [],
      complete: true,
    })

    const out = path.join(dir, 'filled.json')
    const filled = await runCli(['data', 'fill', form, '--data', data, '--out', out])
    expect(filled.exitCode, filled.stderr).toBe(0)
    expect(await fs.readFile(out, 'utf8')).toContain('" TX"')
  })

  it('refuses a value that matches two stored values after trimming, and quotes each value in the message', async () => {
    const form = await write('states.json', states([' TX', 'TX ', ' NY']))
    const data = await write('data.json', { fields: { state: 'TX' } })
    const result = await runCli(['data', 'validate', form, data])
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain('fields.state: Must be one of: " TX", "TX ", " NY"')
  })
})
