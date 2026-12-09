import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { SCHEMA_VERSION } from '@asterdoc/schemas'
import { runCli } from '../setup/spawn-cli'

const definition = {
  $schema: `https://schema.asterdoc.com/${SCHEMA_VERSION}.json`,
  kind: 'form',
  name: 'petition',
  version: '1.0.0',
  filledBy: 'petitioner',
  parties: {
    petitioner: { label: 'Petitioner', min: 0 },
    employer: { label: 'Employer', min: 0, filledBy: 'employer' },
  },
  defs: { isReligiousWorker: { type: 'boolean', value: "fields.classification == 'religious'" } },
  fields: {
    classification: { type: 'enum', label: 'Classification', enum: [{ value: 'religious' }, { value: 'investor' }] },
    employerName: { type: 'text', label: 'Employer name', filledBy: 'employer', visible: 'isReligiousWorker' },
    employerExempt: { type: 'boolean', label: 'Tax exempt', filledBy: 'employer', visible: 'isReligiousWorker' },
    exemptionBasis: {
      type: 'text',
      label: 'Basis of the exemption',
      filledBy: 'employer',
      visible: 'isReligiousWorker and fields.employerExempt == true',
    },
  },
}
const OUTSIDE =
  "classification is an answer of another person's part, which this fill does not complete: it does not hold these back:"

function run(args: string[], cwd: string) {
  return runCli(args, { cwd, env: { ASTERDOC_TELEMETRY_DISABLED: '1', NO_COLOR: '1' } })
}

describe('data next for one person, on a field held back by an answer of that person', () => {
  let dir: string
  let form: string
  let data: string

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'asterdoc-outside-answer-'))
    form = path.join(dir, 'form.json')
    data = path.join(dir, 'data.json')
    await writeFile(form, JSON.stringify(definition))
    await writeFile(data, JSON.stringify({ parties: { employer: { name: 'Grace Chapel' } } }))
  })

  it("says that another person's answer in the condition does not hold the field back", async () => {
    const result = await run(['data', 'next', form, '--as', 'employer', '--data', data, '--full'], dir)
    expect(result.exitCode, result.stderr).toBe(0)
    expect(result.stdout).toContain('employerName')
    expect(result.stdout).toContain(OUTSIDE)
  })

  it("names no such answer when the fill takes the other person's part as given", async () => {
    const given = path.join(dir, 'given.json')
    await writeFile(
      given,
      JSON.stringify({
        fields: { classification: 'religious' },
        parties: { employer: { name: 'Grace Chapel' }, petitioner: { name: 'Ana Ruiz' } },
      }),
    )
    const result = await run(
      ['data', 'next', form, '--as', 'employer', '--given', 'petitioner', '--data', given, '--full'],
      dir,
    )
    expect(result.exitCode, result.stderr).toBe(0)
    expect(result.stdout).toContain('Opens when isReligiousWorker and fields.employerExempt == true')
    expect(result.stdout).not.toContain("another person's part")
  })
})
