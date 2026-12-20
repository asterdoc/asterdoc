import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ASTERDOC_SCHEMA_URL } from '@asterdoc/core'
import { runCli } from '../setup/spawn-cli'

function sampleForm() {
  return {
    $schema: ASTERDOC_SCHEMA_URL,
    kind: 'form',
    name: 'travel-log',
    version: '1.0.0',
    title: 'Travel Log',
    parties: {
      applicant: { label: 'Applicant', partyType: 'person', filledBy: 'applicant' },
      reviewer: { label: 'Reviewer', partyType: 'person', filledBy: 'reviewer' },
    },
    fields: {
      fullName: { type: 'text', label: 'Full Name', required: true, filledBy: 'applicant' },
      note: { type: 'text', label: 'Note', default: 'Default note', filledBy: 'applicant' },
      reviewerComment: { type: 'text', label: 'Reviewer Comment', filledBy: 'reviewer' },
      trips: {
        type: 'list',
        label: 'Trips',
        filledBy: 'applicant',
        item: {
          type: 'fieldset',
          label: 'Trip',
          fields: {
            country: { type: 'text', label: 'Country', required: true },
            days: { type: 'number', label: 'Days', min: 1 },
          },
        },
      },
    },
  }
}

describe('asterdoc data patch command', () => {
  let dir: string
  let formPath: string
  let dataPath: string

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'asterdoc-data-patch-'))
    formPath = path.join(dir, 'form.json')
    dataPath = path.join(dir, 'data.json')
    await writeFile(formPath, JSON.stringify(sampleForm(), null, 2), 'utf-8')
    await writeFile(
      dataPath,
      JSON.stringify(
        {
          fields: {
            fullName: 'Ada Lovelace',
            note: 'Custom note',
            trips: [
              { country: 'UK', days: 5 },
              { country: 'FR', days: 3 },
              { country: 'DE', days: 4 },
            ],
          },
          parties: {
            applicant: { id: 'applicant-0', name: 'Ada Lovelace' },
            reviewer: { id: 'reviewer-0', name: 'Grace Hopper' },
          },
        },
        null,
        2,
      ),
      'utf-8',
    )
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('merges a partial --patch, applies --clear and --reset, and writes atomically', async () => {
    const outPath = path.join(dir, 'patched.json')
    const result = await runCli(
      [
        'data',
        'patch',
        formPath,
        '--data',
        dataPath,
        '--patch',
        JSON.stringify({ fields: { fullName: 'Augusta Ada King' } }),
        '--clear',
        'fields.note',
        '--out',
        outPath,
        '--json',
      ],
      { cwd: dir },
    )
    expect(result.exitCode, result.stderr).toBe(0)
    const json = JSON.parse(result.stdout)
    expect(json.ok).toBe(true)
    expect(json.written).toBe(true)
    expect(json.data.fields.fullName).toBe('Augusta Ada King')
    expect(json.data.fields.note).toBeNull()
    expect(json.values.fields.note).toBeUndefined()

    const saved = JSON.parse(await readFile(outPath, 'utf-8'))
    expect(saved.fields.fullName).toBe('Augusta Ada King')
    expect(saved.fields.note).toBeNull()

    const resetResult = await runCli(
      ['data', 'patch', formPath, '--data', outPath, '--reset', 'fields.note', '--json'],
      { cwd: dir },
    )
    expect(resetResult.exitCode, resetResult.stderr).toBe(0)
    const resetJson = JSON.parse(resetResult.stdout)
    expect(Object.hasOwn(resetJson.data.fields, 'note')).toBe(false)
    expect(resetJson.values.fields.note).toBe('Default note')
  }, 60_000)

  it('patches a single list row via --ops without re-emitting the whole list', async () => {
    const result = await runCli(
      [
        'data',
        'patch',
        formPath,
        '--data',
        dataPath,
        '--ops',
        JSON.stringify([{ op: 'replace', path: '/fields/trips/1/country', value: 'ES' }]),
        '--json',
      ],
      { cwd: dir },
    )
    expect(result.exitCode, result.stderr).toBe(0)
    const saved = JSON.parse(await readFile(dataPath, 'utf-8'))
    expect(saved.fields.trips).toEqual([
      { country: 'UK', days: 5 },
      { country: 'ES', days: 3 },
      { country: 'DE', days: 4 },
    ])
  }, 60_000)

  it('enforces --as and --given ownership and leaves the file untouched on refusal', async () => {
    const before = await readFile(dataPath, 'utf-8')
    const refused = await runCli(
      [
        'data',
        'patch',
        formPath,
        '--data',
        dataPath,
        '--as',
        'applicant',
        '--patch',
        JSON.stringify({ fields: { reviewerComment: 'Not allowed' } }),
        '--json',
      ],
      { cwd: dir },
    )
    expect(refused.exitCode).toBe(1)
    const refusedJson = JSON.parse(refused.stdout)
    expect(refusedJson.ok).toBe(false)
    expect(refusedJson.written).toBe(false)
    expect(await readFile(dataPath, 'utf-8')).toBe(before)

    const allowed = await runCli(
      [
        'data',
        'patch',
        formPath,
        '--data',
        dataPath,
        '--as',
        'reviewer',
        '--given',
        'applicant',
        '--patch',
        JSON.stringify({ fields: { reviewerComment: 'Approved' } }),
        '--dry-run',
        '--json',
      ],
      { cwd: dir },
    )
    expect(allowed.exitCode, allowed.stderr).toBe(0)
    const allowedJson = JSON.parse(allowed.stdout)
    expect(allowedJson.ok).toBe(true)
    expect(allowedJson.written).toBe(false)
    expect(allowedJson.data.fields.reviewerComment).toBe('Approved')
    expect(await readFile(dataPath, 'utf-8')).toBe(before)
  }, 60_000)

  it('refuses invalid values atomically without corrupting data.json', async () => {
    const before = await readFile(dataPath, 'utf-8')
    const failed = await runCli(
      [
        'data',
        'patch',
        formPath,
        '--data',
        dataPath,
        '--ops',
        JSON.stringify([{ op: 'replace', path: '/fields/trips/0/days', value: -5 }]),
        '--json',
      ],
      { cwd: dir },
    )
    expect(failed.exitCode).toBe(1)
    expect(JSON.parse(failed.stdout).written).toBe(false)
    expect(await readFile(dataPath, 'utf-8')).toBe(before)
  }, 60_000)
})
