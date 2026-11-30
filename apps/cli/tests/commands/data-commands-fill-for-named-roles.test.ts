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
    titleNote: { type: 'text', label: 'Note', filledBy: 'official', visible: 'isNotEmpty(fields.title)' },
  },
  rules: {
    titleNotBirthDate: {
      expr: 'isEmpty(fields.title) or isEmpty(fields.dob) or fields.title != "x"',
      message: 'The title is not x.',
    },
  },
}
const member = { id: 'member-0', name: 'Ana Lopez' }

function run(args: string[], cwd: string) {
  return runCli(args, { cwd, env: { ASTERDOC_TELEMETRY_DISABLED: '1', NO_COLOR: '1' } })
}

describe('--as on the data commands', () => {
  let dir: string
  let form: string
  const data = async (name: string, value: unknown): Promise<string> => {
    const file = path.join(dir, name)
    await writeFile(file, JSON.stringify(value))
    return file
  }

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'asterdoc-as-'))
    form = await data('form.json', definition)
  })

  it('validate accepts the part of the named role alone', async () => {
    const own = await data('own.json', { parties: { member }, fields: { dob: '1999-04-02' } })
    const result = await run(['data', 'validate', form, own, '--as', 'member'], dir)
    expect(result.exitCode, result.stderr).toBe(0)
  })

  it('validate without --as demands the part of the other role', async () => {
    const own = await data('own.json', { parties: { member }, fields: { dob: '1999-04-02' } })
    const result = await run(['data', 'validate', form, own], dir)
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain('fields.title: Missing required field')
  })

  it('validate refuses a value in the part of a role that is not named', async () => {
    const both = await data('both.json', { parties: { member }, fields: { dob: '1999-04-02', title: 'Chief' } })
    const result = await run(['data', 'validate', form, both, '--as', 'member'], dir)
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain(
      'fields.title: This field belongs to Official (official), and this fill is for Member (member).',
    )
  })

  it('validate refuses a role the form does not have', async () => {
    const own = await data('own.json', { parties: { member }, fields: { dob: '1999-04-02' } })
    const result = await run(['data', 'validate', form, own, '--as', 'clerk'], dir)
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain('Unknown fill role "clerk": not a party role of this form')
  })

  it('next lists only the targets of the named role, each with its owner', async () => {
    const result = await run(['data', 'next', form, '--as', 'member', '--json'], dir)
    expect(result.exitCode, result.stderr).toBe(0)
    const open = JSON.parse(result.stdout).open as Array<{ key: string; filledBy?: string[] }>
    expect(open.map((target) => target.key).sort()).toEqual(['dob', 'member'])
    expect(open.every((target) => target.filledBy?.join() === 'member')).toBe(true)
  })

  it('takes one role for each --as as it takes roles with commas', async () => {
    const both = await data('both.json', { parties: { member }, fields: { dob: '1999-04-02', title: 'Chief' } })
    const repeated = await run(
      ['data', 'next', form, '--as', 'member', '--as', 'official', '--data', both, '--json'],
      dir,
    )
    const commas = await run(['data', 'next', form, '--as', 'member,official', '--data', both, '--json'], dir)
    expect(JSON.parse(repeated.stdout).open).toEqual(JSON.parse(commas.stdout).open)
    expect(JSON.parse(repeated.stdout).problems).toEqual([])
  })

  it('next names the same roles in the command it tells the filler to run', async () => {
    const own = await data('own.json', { parties: { member }, fields: { dob: '1999-04-02' } })
    const result = await run(['data', 'next', form, '--as', 'member', '--data', own], dir)
    expect(result.stdout).toContain(`asterdoc render ${form} --as member --data ${own} --out filled.pdf`)
  })

  it('says that --as changes nothing on a form that states no filledBy', async () => {
    const plain = await data('plain.json', {
      $schema: definition.$schema,
      kind: 'form',
      name: 'plain',
      version: '1.0.0',
      parties: { member: { label: 'Member' } },
      fields: { dob: { type: 'date' } },
    })
    const own = await data('own.json', { parties: { member }, fields: { dob: '1999-04-02' } })
    const result = await run(['data', 'validate', plain, own, '--as', 'member'], dir)
    expect(result.exitCode, result.stderr).toBe(0)
    expect(result.stderr).toContain('--as and --given change nothing')
    const owned = await run(['data', 'validate', form, own, '--as', 'member'], dir)
    expect(owned.stderr).not.toContain('--as and --given change nothing')
  })

  it('next does not count the items of another role as waiting', async () => {
    const result = await run(['data', 'next', form, '--as', 'member', '--json'], dir)
    expect(JSON.parse(result.stdout).waiting.count).toBe(0)
  })

  it('next without --as lists the targets of every role', async () => {
    const result = await run(['data', 'next', form, '--json'], dir)
    const open = JSON.parse(result.stdout).open as Array<{ key: string }>
    expect(open.map((target) => target.key).sort()).toEqual(['dob', 'member', 'official', 'title'])
  })
})

describe('--given on the data commands', () => {
  let dir: string
  let form: string
  const data = async (name: string, value: unknown): Promise<string> => {
    const file = path.join(dir, name)
    await writeFile(file, JSON.stringify(value))
    return file
  }
  const official = { id: 'official-0', name: 'Jo Smith' }

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'asterdoc-given-'))
    form = await data('form.json', definition)
  })

  it('validate accepts the part of a given role beside the part of the named role', async () => {
    const both = await data('both.json', {
      parties: { member, official },
      fields: { dob: '1999-04-02', title: 'Chief' },
    })
    const refused = await run(['data', 'validate', form, both, '--as', 'official'], dir)
    expect(refused.exitCode).toBe(1)
    expect(refused.stderr).toContain('fields.dob: This field belongs to Member (member)')
    const result = await run(['data', 'validate', form, both, '--as', 'official', '--given', 'member'], dir)
    expect(result.exitCode, result.stderr).toBe(0)
  })

  it('validate does not demand the part of a given role', async () => {
    const own = await data('own.json', { parties: { official }, fields: { title: 'Chief' } })
    const result = await run(['data', 'validate', form, own, '--as', 'official', '--given', 'member'], dir)
    expect(result.exitCode, result.stderr).toBe(0)
  })

  it('refuses --given with no --as', async () => {
    const own = await data('own.json', { parties: { member }, fields: { dob: '1999-04-02' } })
    const result = await run(['data', 'validate', form, own, '--given', 'official'], dir)
    expect(result.exitCode).not.toBe(0)
    expect(result.stderr).toContain('--given needs --as')
  })

  it('validate names the rules that a fill for one role does not check', async () => {
    const own = await data('own.json', { parties: { member }, fields: { dob: '1999-04-02' } })
    const one = await run(['data', 'validate', form, own, '--as', 'member'], dir)
    expect(one.exitCode, one.stderr).toBe(0)
    expect(one.stdout).toContain('rules.titleNotBirthDate: reads the part of official.')
    const whole = await data('whole.json', {
      parties: { member, official },
      fields: { dob: '1999-04-02', title: 'Chief' },
    })
    const all = await run(['data', 'validate', form, whole], dir)
    expect(all.exitCode, all.stderr).toBe(0)
    expect(all.stdout).not.toContain('Not checked in this fill')
  })

  it('refuses a role that follows a space and not a comma', async () => {
    const own = await data('own.json', { parties: { member }, fields: { dob: '1999-04-02' } })
    const result = await run(['data', 'validate', form, own, '--as', 'member', 'official'], dir)
    expect(result.exitCode).not.toBe(0)
    expect(result.stderr).toContain('too many arguments')
  })

  it('next carries --given in the commands it suggests', async () => {
    const own = await data('next.json', { parties: { member } })
    const result = await run(['data', 'next', form, '--data', own, '--as', 'official', '--given', 'member'], dir)
    expect(result.exitCode, result.stderr).toBe(0)
    expect(result.stdout).toContain('--as official --given member')
    expect(result.stdout).not.toContain('Date of birth')
  })
})
