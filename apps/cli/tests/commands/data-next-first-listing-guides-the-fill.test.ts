import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ASTERDOC_SCHEMA_URL } from '@asterdoc/schemas'
import { runCli } from '../setup/spawn-cli'

const base = { $schema: ASTERDOC_SCHEMA_URL, kind: 'form', version: '1.0.0' }

const request = {
  ...base,
  name: 'request',
  filledBy: 'employee',
  parties: { employee: { label: 'Employee' }, manager: { label: 'Manager' } },
  fields: {
    start: { type: 'date', label: 'Start', required: true },
    reason: { type: 'text', label: 'Reason' },
    cover: { type: 'text', label: 'Cover' },
    approved: { type: 'boolean', label: 'Approved', filledBy: 'manager' },
  },
}

const petition = {
  ...base,
  name: 'petition',
  fields: {
    removed: { type: 'boolean', label: 'Ever removed' },
    removedWhy: { type: 'text', label: 'If "Yes," explain', required: 'fields.removed == true' },
    removedWhen: { type: 'date', label: 'When', visible: 'fields.removed == true' },
  },
}

const long = {
  ...base,
  name: 'long',
  fields: Object.fromEntries(
    Array.from({ length: 90 }, (_, index) => [
      `item${index}`,
      { type: 'text', label: `Item ${index}`, description: 'Say what the notice for this item states. '.repeat(20) },
    ]),
  ),
}

describe('the first listing of data next', () => {
  let dir: string
  const file = async (name: string, value: unknown): Promise<string> => {
    await writeFile(path.join(dir, name), JSON.stringify(value))
    return name
  }
  const next = async (...args: string[]) => {
    const result = await runCli(['data', 'next', ...args], {
      cwd: dir,
      env: { ASTERDOC_TELEMETRY_DISABLED: '1', NO_COLOR: '1' },
    })
    expect(result.exitCode, result.stderr).toBe(0)
    return result
  }
  const listings = async () => (await readdir(dir)).filter((name) => name.includes('.fields-')).sort()

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'asterdoc-first-listing-'))
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  describe('on a form that several roles fill', () => {
    it('with no --as, names the roles, says to name the ones of this fill, and never says to fill every target', async () => {
      const { stdout } = await next(await file('request.json', request))
      expect(stdout).toContain('Different people complete parts of this form: employee, manager.')
      expect(stdout).toContain('run this again: asterdoc data next request.json --as <role>,<role>\n')
      expect(stdout).not.toContain('fill every one')
      expect(stdout).toContain('      filled by: employee\n')
      expect(stdout).toContain('      filled by: manager\n')
    })

    it('with no --as, distinguishes named-role fills from whole-form fills with absent optional roles', async () => {
      const { stdout } = await next(await file('request.json', request))
      expect(stdout).toContain('Decide who this fill is for from your task, never from the documents.')
      expect(stdout).toContain(
        'When your task names no specific person, stay with no --as and fill each role the facts have, leaving out optional roles the facts do not have.',
      )
      expect(stdout).toContain('Never fill a part just because the listing shows it.')
      expect(stdout).not.toContain('fill the whole form only when your task is to fill it for all of them')
    })

    it('with no --as, the ready line asks only for the targets of the people of this fill', async () => {
      const data = await file('data.json', {
        fields: { start: '2026-05-01' },
        parties: { employee: { name: 'Ana Lopez' }, manager: { name: 'Jo Smith' } },
      })
      const { stdout } = await next(await file('request.json', request), '--data', data)
      expect(stdout).toContain(
        'Ready to render, with 3 optional targets still open: first fill each one that belongs to a person you fill for and that you have a fact for.',
      )
      expect(stdout).toContain('--as <role>,<role> --data data.json')
    })

    it('with --as, says to fill every target and names the common owner once', async () => {
      const { stdout } = await next(await file('request.json', request), '--as', 'employee')
      expect(stdout).not.toContain('Different people')
      expect(stdout).toContain('fill every one you have a fact for, in one batch.')
      expect(stdout).toContain('A target with no "filled by:" line is filled by employee.')
      expect(stdout).not.toContain('Approved')
    })

    it('names the owner of a short-form target that another named role gives', async () => {
      const form = await file('request.json', {
        ...request,
        fields: {
          ...request.fields,
          first: { type: 'text', label: 'First', required: true },
          second: { type: 'text', label: 'Second', required: true },
        },
      })
      const data = await file('data.json', { fields: {} })
      const { stdout } = await next(form, '--as', 'employee,manager', '--data', data)
      expect(stdout).toContain('A target with no "filled by:" line is filled by employee.')
      expect(stdout).toContain('  approved (boolean): Approved (filled by: manager)\n')
      expect(stdout).toContain('  reason (text): Reason\n')
    })

    it('says nothing of roles on a form with one', async () => {
      const { approved, ...fields } = request.fields
      expect(approved).toBeDefined()
      const { stdout } = await next(
        await file('one.json', { ...request, fields, parties: { employee: request.parties.employee } }),
      )
      expect(stdout).not.toContain('Different people')
      expect(stdout).toContain('fill every one you have a fact for')
    })
  })

  describe('with targets that an answer opens', () => {
    it('describes each one and what opens it, and not again on the next pass', async () => {
      const form = await file('petition.json', petition)
      const first = await next(form)
      expect(first.stdout).toMatch(/Opens when fields\.removed == true:\n {2}removedWhen \(date[^\n]*: When\n/)
      const data = await file('data.json', { fields: { removedWhy: 'x' } })
      expect((await next(form, '--data', data)).stdout).not.toContain('Not open yet')
      expect((await next(form, '--data', data, '--full')).stdout).toContain('Not open yet')
    })

    it('needs one pass to check a batch that gives the answer and the value it opens', async () => {
      const data = await file('data.json', {
        fields: { removed: true, removedWhy: 'Overstay', removedWhen: '2019-04-02' },
      })
      const { stdout } = await next(await file('petition.json', petition), '--data', data)
      expect(stdout).toContain('Complete: no target is open')
    })

    it('has no such section when an answer closed the branch', async () => {
      const data = await file('data.json', { fields: { removed: false } })
      const { stdout } = await next(await file('petition.json', petition), '--data', data, '--full')
      expect(stdout).not.toContain('Not open yet')
    })
  })

  describe('with a value under a "no"', () => {
    it('gives what the form says about the field, and does not call the value wrong', async () => {
      const form = await file('waiver.json', {
        ...base,
        name: 'waiver',
        fields: {
          filed: { type: 'boolean', label: 'Filed a return' },
          years: {
            type: 'text',
            label: 'Years',
            description: 'After Yes: the years. After No: why no return was filed.',
            required: 'fields.filed == true',
          },
        },
      })
      const data = await file('data.json', { fields: { filed: false, years: 'No income' } })
      const { stdout } = await next(form, '--data', data)
      expect(stdout).toContain('      The form says: Years — After Yes: the years. After No: why no return was filed.')
      expect(stdout).not.toContain('probably wrong')
      expect(stdout).not.toContain('Take out each')
    })

    it('warns and stays ready to render', async () => {
      const data = await file('data.json', { fields: { removed: false, removedWhy: 'Overstay' } })
      const { stdout } = await next(await file('petition.json', petition), '--data', data)
      expect(stdout).toContain('Values under a "no"')
      expect(stdout).toContain('  - fields.removedWhy: A value is given, but removed is answered no.')
      expect(stdout).toContain('Render: asterdoc render')
    })

    it('does not warn about "N/A"', async () => {
      const data = await file('data.json', { fields: { removed: false, removedWhy: 'N/A' } })
      const { stdout } = await next(await file('petition.json', petition), '--data', data)
      expect(stdout).not.toContain('Values under a "no"')
      expect(stdout).not.toContain('Problems in the data')
    })

    it('names a value it could not check to the end, in the text and in the JSON', async () => {
      const options = Array.from({ length: 40 }, (_, index) => ({ value: `v${index}` }))
      const asked = (visible: string) => ({ type: 'enum', enum: options, visible })
      const form = await file('chain.json', {
        ...base,
        name: 'chain',
        fields: {
          start: { type: 'boolean' },
          a: asked('fields.start == true'),
          b: asked('isNotEmpty(fields.a)'),
          c: asked('isNotEmpty(fields.b)'),
          d: asked('isNotEmpty(fields.c)'),
          last: { type: 'text', label: 'Last', required: "fields.d == 'v0' and fields.d == 'v1'" },
        },
      })
      const data = await file('data.json', { fields: { start: false, last: 'x' } })
      const { stdout } = await next(form, '--data', data)
      expect(stdout).toMatch(/Not checked for a "no" that leaves them out[^\n]*\n {2}- fields\.last\n/)
      expect(JSON.parse((await next(form, '--data', data, '--json')).stdout).underNoNotChecked).toEqual(['fields.last'])
    })

    it('does not warn under a "yes"', async () => {
      const data = await file('data.json', { fields: { removed: true, removedWhy: 'Overstay' } })
      const { stdout } = await next(await file('petition.json', petition), '--data', data)
      expect(stdout).not.toContain('Values under a "no"')
    })
  })

  describe('that is longer than one call shows', () => {
    it('is in files, each under 30 KB, that together hold every target, and the output names them', async () => {
      const { stdout } = await next(await file('long.json', long))
      const names = await listings()
      expect(names.length).toBeGreaterThan(1)
      expect(Buffer.byteLength(stdout)).toBeLessThan(3000)
      const texts = await Promise.all(names.map((name) => readFile(path.join(dir, name), 'utf8')))
      for (const [index, text] of texts.entries()) {
        expect(stdout).toContain(`  ${names[index]} (`)
        expect(Buffer.byteLength(text)).toBeLessThan(30_000)
      }
      for (let index = 0; index < 90; index += 1)
        expect(texts.join('')).toContain(`  item${index} (text): Item ${index}`)
      expect(stdout).not.toContain('Item 3')
    })

    it('repeats what opens a group at the top of a file that continues it', async () => {
      const fields = {
        more: { type: 'boolean', label: 'More' },
        ...Object.fromEntries(
          Object.entries(long.fields).map(([key, field]) => [key, { ...field, visible: 'fields.more == true' }]),
        ),
      }
      await next(await file('long.json', { ...long, fields }))
      const names = await listings()
      expect(names.length).toBeGreaterThan(1)
      for (const name of names) {
        const text = await readFile(path.join(dir, name), 'utf8')
        const first = text.search(/^ {2}item\d+ /m)
        expect(text.slice(0, first)).toContain('Opens when fields.more == true:')
        expect(text.match(/Opens when/g)).toHaveLength(1)
        expect(Buffer.byteLength(text)).toBeLessThanOrEqual(28_000)
      }
    })

    it('keeps the files of two fills with different data files, and of the first listing', async () => {
      const form = await file('long.json', long)
      await next(form)
      const first = await listings()
      await next(form, '--full', '--data', await file('ana.json', { fields: {} }))
      await next(form, '--full', '--data', await file('jo.json', { fields: {} }))
      const names = await listings()
      for (const name of first) expect(names).toContain(name)
      const groups = new Set(names.map((name) => name.replace(/\.fields-.*$/, '')))
      expect([...groups].map((name) => name.replace(/[0-9a-f]{8}$/, '#')).sort()).toEqual([
        'long',
        'long.ana.#',
        'long.jo.#',
      ])
    })

    it('keeps apart data files whose names look alike', async () => {
      const form = await file('long.json', long)
      await mkdir(path.join(dir, 'sub'))
      for (const name of ['data-ana.json', 'data.ana.json', 'sub/data-ana.json', 'full.json']) {
        await file(name, { fields: {} })
        await next(form, '--full', '--data', name)
      }
      await next(form, '--full')
      const groups = new Set((await listings()).map((name) => name.replace(/\.fields-.*$/, '')))
      expect(groups.size).toBe(5)
    })

    it('replaces the files of an earlier listing and leaves other files alone', async () => {
      await writeFile(path.join(dir, 'long.fields-9.txt'), 'A part of the listing of asterdoc data next.\nold')
      await writeFile(path.join(dir, 'long.fields-8.txt'), 'mine')
      await writeFile(path.join(dir, 'long.fields-notes.txt'), 'mine')
      await next(await file('long.json', long))
      const names = await listings()
      expect(names).not.toContain('long.fields-9.txt')
      expect(names).toContain('long.fields-8.txt')
      expect(names).toContain('long.fields-notes.txt')
    })

    it('leaves no file of a long listing when the next one is short', async () => {
      await next(await file('long.json', long))
      await next(await file('long.json', { ...petition, name: 'long' }))
      expect(await listings()).toEqual([])
    })

    it('never writes through a link with the name of a listing file', async () => {
      await writeFile(path.join(dir, 'mine.txt'), 'mine')
      await symlink('mine.txt', path.join(dir, 'long.fields-1.txt'))
      const result = await next(await file('long.json', long))
      expect(await readFile(path.join(dir, 'mine.txt'), 'utf8')).toBe('mine')
      expect(result.stdout).toContain('item89 (text): Item 89')
    })

    it('is printed with --print, and with --json, and no file is written', async () => {
      const form = await file('long.json', long)
      expect((await next(form, '--print')).stdout).toContain('item89 (text): Item 89')
      expect((await next(form, '--json')).stdout).toContain('"item89"')
      expect(await listings()).toEqual([])
    })

    it('is printed when the files cannot be written, and says so', async () => {
      const form = await file('long.json', long)
      await mkdir(path.join(dir, 'long.fields-1.txt'))
      const result = await next(form)
      expect(result.stderr).toContain('The listing could not be written to a file here')
      expect(result.stdout).toContain('item89 (text): Item 89')
    })

    it('is not used for a short listing', async () => {
      await next(await file('petition.json', petition))
      expect(await listings()).toEqual([])
    })
  })
})
