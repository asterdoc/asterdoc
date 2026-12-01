import { mkdtemp, writeFile } from 'node:fs/promises'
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
  defaultLayer: 'text',
  layers: { text: { kind: 'inline', mimeType: 'text/markdown', text: 'Born {{fields.dob}}' } },
}

function run(args: string[], cwd: string) {
  return runCli(args, { cwd, env: { ASTERDOC_TELEMETRY_DISABLED: '1', NO_COLOR: '1' } })
}

describe('a role list the form cannot take', () => {
  let dir: string
  let form: string
  let own: string
  let absent: string
  let commands: Array<[string, (data: string) => string[]]>

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'asterdoc-roles-'))
    form = path.join(dir, 'form.json')
    own = path.join(dir, 'own.json')
    absent = path.join(dir, 'absent.json')
    await writeFile(form, JSON.stringify(definition))
    await writeFile(
      own,
      JSON.stringify({ parties: { member: { id: 'member-0', name: 'Ana Lopez' } }, fields: { dob: '1999-04-02' } }),
    )
    commands = [
      ['data validate', (data) => ['data', 'validate', form, data]],
      ['data next', (data) => ['data', 'next', form, '--data', data]],
      ['data fill', (data) => ['data', 'fill', form, '--data', data, '--out', path.join(dir, 'out.json')]],
      ['render', (data) => ['render', form, '--data', data, '--out', path.join(dir, 'out.md')]],
    ]
  })

  it('each command takes the roles of the form', async () => {
    for (const [name, args] of commands) {
      const result = await run([...args(own), '--as', 'member'], dir)
      expect(result.exitCode, `${name}: ${result.stderr}`).toBe(0)
      expect(result.stderr, name).not.toContain('Error:')
    }
  })

  it('each command fails with the same error for a role the form does not have', async () => {
    for (const [name, args] of commands) {
      const result = await run([...args(own), '--as', 'clerk'], dir)
      expect(result.exitCode, name).toBe(1)
      expect(result.stderr, name).toContain(
        'Error: Unknown fill role "clerk": not a party role of this form. The party roles are: member, official.',
      )
      expect(result.stdout, name).not.toContain('Problems in the data')
      expect(result.stderr, name).not.toContain('Validation failed')
    }
  })

  it('each command fails with the same error for a given role the form does not have', async () => {
    for (const [name, args] of commands) {
      const result = await run([...args(own), '--as', 'member', '--given', 'clerk'], dir)
      expect(result.exitCode, name).toBe(1)
      expect(result.stderr, name).toContain('Error: Unknown given role "clerk": not a party role of this form.')
    }
  })

  it('each command fails with the same error for a role in --as and in --given', async () => {
    for (const [name, args] of commands) {
      const result = await run([...args(own), '--as', 'member,official', '--given', 'official'], dir)
      expect(result.exitCode, name).toBe(1)
      expect(result.stderr, name).toContain(
        'Error: --given names "official", and --as names it too. A role is filled for, or given, not both.',
      )
      expect(result.stdout, name).not.toContain('Problems in the data')
    }
  })

  it.each(['member,,official', ',member', 'member,'])(
    'each command refuses the malformed --as list %s',
    async (list) => {
      for (const [name, args] of commands) {
        const result = await run([...args(own), `--as=${list}`], dir)
        expect(result.exitCode, name).toBe(1)
        expect(result.stderr, name).toContain(
          `Error: --as "${list}" has an empty role. Put one comma between two party roles, and none before the first or after the last.`,
        )
        expect(result.stdout, name).not.toContain('Problems in the data')
      }
    },
  )

  it('each command refuses an empty role in --given', async () => {
    for (const [name, args] of commands) {
      const given = await run([...args(own), '--as', 'member', '--given=official,'], dir)
      expect(given.exitCode, name).toBe(1)
      expect(given.stderr, name).toContain('Error: --given "official," has an empty role.')
    }
  })

  it('each command takes spaces around the roles of a list', async () => {
    for (const [name, args] of commands) {
      const result = await run([...args(own), '--as', ' member , official '], dir)
      expect(result.stderr, name).not.toContain('has an empty role')
      expect(result.stderr, name).not.toContain('Unknown fill role')
    }
  })

  it('each command says that an empty list needs a role', async () => {
    for (const [name, args] of commands) {
      const result = await run([...args(own), '--as='], dir)
      expect(result.exitCode, name).toBe(1)
      expect(result.stderr, name).toContain('Error: --as needs one or more party roles, separated by commas.')
    }
  })

  it('each command reports the wrong role before it reads the data', async () => {
    for (const [name, args] of commands) {
      const wrong = await run([...args(absent), '--as', 'clerk'], dir)
      expect(wrong.stderr, name).toContain('Unknown fill role "clerk"')
      const right = await run([...args(absent), '--as', 'member'], dir)
      expect(right.exitCode, name).toBe(1)
      expect(right.stderr, name).not.toContain('Unknown fill role')
    }
  })

  it('data next without data fails for a wrong role and lists the targets for a right one', async () => {
    const wrong = await run(['data', 'next', form, '--as', 'clerk', '--json'], dir)
    expect(wrong.exitCode).toBe(1)
    expect(wrong.stdout).toBe('')
    const right = await run(['data', 'next', form, '--as', 'official', '--json'], dir)
    expect(right.exitCode, right.stderr).toBe(0)
    expect(JSON.parse(right.stdout).problems).toEqual([])
  })
})

describe('--as and --given on an artifact that is not a form', () => {
  let dir: string
  let checklist: string
  let form: string

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'asterdoc-roles-checklist-'))
    checklist = path.join(dir, 'checklist.json')
    form = path.join(dir, 'form.json')
    await writeFile(
      checklist,
      JSON.stringify({
        $schema: `https://schema.asterdoc.com/${SCHEMA_VERSION}.json`,
        kind: 'checklist',
        name: 'steps',
        version: '1.0.0',
        title: 'Steps',
        items: [],
        defaultLayer: 'text',
        layers: { text: { kind: 'inline', mimeType: 'text/markdown', text: 'Steps' } },
      }),
    )
    await writeFile(form, JSON.stringify(definition))
  })

  it('render refuses --as and --given on a checklist, with or without --dry-run', async () => {
    for (const extra of [[], ['--dry-run']]) {
      const as = await run(['render', checklist, '--as', 'member', ...extra], dir)
      expect(as.exitCode, extra.join(' ')).toBe(1)
      expect(as.stderr).toContain('Error: --as names party roles of a form: this artifact is not a form.')
      expect(as.stdout).not.toContain('Dry run summary')
      const given = await run(['render', checklist, '--given', 'member', ...extra], dir)
      expect(given.exitCode, extra.join(' ')).toBe(1)
      expect(given.stderr).toContain('Error: --given names party roles of a form: this artifact is not a form.')
      const both = await run(['render', checklist, '--as', 'member', '--given', 'official', ...extra], dir)
      expect(both.stderr).toContain('Error: --as and --given name party roles of a form: this artifact is not a form.')
    }
  })

  it('render of a checklist without the flags, and of a form with them, succeeds', async () => {
    const plain = await run(['render', checklist], dir)
    expect(plain.exitCode, plain.stderr).toBe(0)
    expect(plain.stdout).toContain('Steps')
    const asForm = await run(['render', form, '--as', 'member', '--dry-run'], dir)
    expect(asForm.exitCode, asForm.stderr).toBe(0)
    expect(asForm.stdout).toContain('Dry run summary')
  })
})
