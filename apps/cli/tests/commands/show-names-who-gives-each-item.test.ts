import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { SCHEMA_VERSION } from '@asterdoc/schemas'
import { runCli } from '../setup/spawn-cli'

const plain = {
  $schema: `https://schema.asterdoc.com/${SCHEMA_VERSION}.json`,
  kind: 'form',
  name: 'certification',
  version: '1.0.0',
  parties: { member: { label: 'Member' }, official: { label: 'Official' } },
  fields: {
    dob: { type: 'date', required: true, label: 'Date of birth' },
    title: { type: 'text', label: 'Title' },
    service: {
      type: 'fieldset',
      label: 'Service',
      fields: { branch: { type: 'text', label: 'Branch' }, verified: { type: 'boolean', label: 'Verified' } },
    },
  },
  annexes: { orders: { title: 'Orders' }, receipt: { title: 'Receipt' } },
}

const owned = {
  ...plain,
  filledBy: 'member',
  parties: { member: { label: 'Member' }, official: { label: 'Official', filledBy: 'official' } },
  fields: {
    dob: plain.fields.dob,
    title: { ...plain.fields.title, filledBy: ['member', 'official'] },
    caseNumber: { type: 'text', label: 'Case number', filledBy: null },
    service: {
      ...plain.fields.service,
      fields: {
        branch: plain.fields.service.fields.branch,
        verified: { ...plain.fields.service.fields.verified, filledBy: 'official' },
      },
    },
  },
  annexes: { orders: { title: 'Orders' }, receipt: { title: 'Receipt', filledBy: null } },
}

function run(args: string[], cwd: string) {
  return runCli(args, { cwd, env: { ASTERDOC_TELEMETRY_DISABLED: '1', NO_COLOR: '1' } })
}

describe('show on a form that states filledBy', () => {
  let dir: string
  let ownedFile: string
  let plainFile: string

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'asterdoc-show-owners-'))
    ownedFile = path.join(dir, 'owned.json')
    plainFile = path.join(dir, 'plain.json')
    await writeFile(ownedFile, JSON.stringify(owned))
    await writeFile(plainFile, JSON.stringify(plain))
  })

  it('names the role that gives each field, each role of a list, and a field no party gives', async () => {
    const result = await run(['show', ownedFile], dir)
    expect(result.exitCode, result.stderr).toBe(0)
    expect(result.stdout).toContain('  * dob (date), filled by member\n')
    expect(result.stdout).toContain('    title (text), filled by member or official\n')
    expect(result.stdout).toContain('    caseNumber (text), no party gives it\n')
  })

  it('names a field inside a fieldset only when its role is not the role of the fieldset', async () => {
    const result = await run(['show', ownedFile], dir)
    expect(result.stdout).toContain(
      '    service (fieldset), filled by member\n      service.verified (boolean), filled by official\n',
    )
    expect(result.stdout).not.toContain('service.branch')
  })

  it('names who gives each party role and each annex', async () => {
    const result = await run(['show', ownedFile], dir)
    expect(result.stdout).toContain('Parties:\n  - member: filled by member\n  - official: filled by official\n')
    expect(result.stdout).toContain('Annexes:\n  - orders: filled by member\n  - receipt: no party gives it\n')
  })

  it('prints a form with no filledBy as before: no owner, no party list, no annex list', async () => {
    const result = await run(['show', plainFile], dir)
    expect(result.exitCode, result.stderr).toBe(0)
    expect(result.stdout).toContain('Fields:\n  * dob (date)\n    title (text)\n    service (fieldset)\n\nFile: ')
    expect(result.stdout).not.toContain('filled by')
    expect(result.stdout).not.toContain('no party gives it')
    expect(result.stdout).not.toContain('Parties:')
    expect(result.stdout).not.toContain('Annexes:')
  })
})
