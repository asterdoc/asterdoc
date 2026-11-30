import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { SCHEMA_VERSION } from '@asterdoc/schemas'
import { runCli } from '../setup/spawn-cli'

const definition = {
  $schema: `https://schema.asterdoc.com/${SCHEMA_VERSION}.json`,
  kind: 'form',
  name: 'certification',
  version: '1.0.0',
  filledBy: 'member',
  parties: { member: { label: 'Member' }, official: { label: 'Official', filledBy: 'official' } },
  fields: {
    dob: { type: 'date', required: true, label: 'Date of birth' },
    title: { type: 'text', required: true, label: 'Title', filledBy: 'official' },
  },
  rules: {
    titleIsNotX: {
      expr: 'isEmpty(fields.title) or isEmpty(fields.dob) or fields.title != "x"',
      message: 'The title is not x.',
    },
  },
  defaultLayer: 'text',
  layers: { text: { kind: 'inline', mimeType: 'text/markdown', text: 'Born {{fields.dob}}' } },
}
const member = { id: 'member-0', name: 'Ana Lopez' }
const official = { id: 'official-0', name: 'Jo Smith' }
const NOT_CHECKED = 'rules.titleIsNotX: reads the part of official. Name it with --as or --given to check the rule'

function run(args: string[], cwd: string) {
  return runCli(args, { cwd, env: { ASTERDOC_TELEMETRY_DISABLED: '1', NO_COLOR: '1' } })
}

describe('the rules a fill for named roles did not check', () => {
  let dir: string
  let form: string
  let own: string
  let whole: string
  let empty: string
  const file = (name: string) => path.join(dir, name)

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'asterdoc-not-checked-'))
    form = file('form.json')
    own = file('own.json')
    whole = file('whole.json')
    empty = file('empty.json')
    await writeFile(form, JSON.stringify(definition))
    await writeFile(own, JSON.stringify({ parties: { member }, fields: { dob: '1999-04-02' } }))
    await writeFile(
      whole,
      JSON.stringify({ parties: { member, official }, fields: { dob: '1999-04-02', title: 'Chief' } }),
    )
    await writeFile(empty, JSON.stringify({ parties: { member } }))
  })

  it('data next names them when the fill for one role is ready', async () => {
    const result = await run(['data', 'next', form, '--data', own, '--as', 'member'], dir)
    expect(result.exitCode, result.stderr).toBe(0)
    expect(result.stdout).toContain('Complete: no target is open')
    expect(result.stdout).toContain('Not checked in this fill (1 rule reads')
    expect(result.stdout).toContain(NOT_CHECKED)
  })

  it('data next leaves them out while the fill is not ready, and gives them in JSON', async () => {
    const text = await run(['data', 'next', form, '--data', empty, '--as', 'member'], dir)
    expect(text.stdout).toContain('Not ready to render')
    expect(text.stdout).not.toContain('Not checked in this fill')
    const json = await run(['data', 'next', form, '--data', empty, '--as', 'member', '--json'], dir)
    expect(JSON.parse(json.stdout).rulesNotChecked).toEqual([
      { ruleId: 'titleIsNotX', reason: 'outside', roles: ['official'] },
    ])
  })

  it('data next names none when the fill is for every role', async () => {
    const text = await run(['data', 'next', form, '--data', whole], dir)
    expect(text.exitCode, text.stderr).toBe(0)
    expect(text.stdout).toContain('Complete: no target is open')
    expect(text.stdout).not.toContain('Not checked in this fill')
    const json = await run(['data', 'next', form, '--data', whole, '--json'], dir)
    expect(JSON.parse(json.stdout)).not.toHaveProperty('rulesNotChecked')
  })

  it('data fill names them after it saves the data of one role', async () => {
    const out = file('filled.json')
    const result = await run(['data', 'fill', form, '--data', own, '--as', 'member', '--out', out], dir)
    expect(result.exitCode, result.stderr).toBe(0)
    expect(JSON.parse(await readFile(out, 'utf8')).fields).toEqual({ dob: '1999-04-02' })
    expect(result.stdout).toContain(NOT_CHECKED)
  })

  it('data fill names none when the fill is for every role', async () => {
    const result = await run(['data', 'fill', form, '--data', whole, '--out', file('filled-whole.json')], dir)
    expect(result.exitCode, result.stderr).toBe(0)
    expect(result.stdout).not.toContain('Not checked in this fill')
  })

  it('render names them on stderr and keeps the document clean', async () => {
    const result = await run(['render', form, '--data', own, '--as', 'member'], dir)
    expect(result.exitCode, result.stderr).toBe(0)
    expect(result.stdout).toBe('Born Apr 2, 1999')
    expect(result.stderr).toContain(NOT_CHECKED)
  })

  it('render of a draft names them too', async () => {
    const result = await run(['render', form, '--data', empty, '--as', 'member', '--draft'], dir)
    expect(result.exitCode, result.stderr).toBe(0)
    expect(result.stderr).toContain('Draft: the data is not complete')
    expect(result.stderr).toContain(NOT_CHECKED)
  })

  it('render gives them in the JSON summary and not on stderr', async () => {
    const out = file('out.md')
    const result = await run(['render', form, '--data', own, '--as', 'member', '--out', out, '--format', 'json'], dir)
    expect(result.exitCode, result.stderr).toBe(0)
    expect(JSON.parse(result.stdout).rulesNotChecked).toEqual([
      { ruleId: 'titleIsNotX', reason: 'outside', roles: ['official'] },
    ])
    expect(result.stderr).not.toContain('Not checked in this fill')
  })

  it('render names none when the fill is for every role', async () => {
    const out = file('whole.md')
    const result = await run(['render', form, '--data', whole, '--out', out, '--format', 'json'], dir)
    expect(result.exitCode, result.stderr).toBe(0)
    expect(JSON.parse(result.stdout)).not.toHaveProperty('rulesNotChecked')
    expect(result.stderr).not.toContain('Not checked in this fill')
  })
})
