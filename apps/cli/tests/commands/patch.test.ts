import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ASTERDOC_SCHEMA_URL, parse } from '@asterdoc/core'
import { runCli } from '../setup/spawn-cli'

const fixturesDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures')

function sampleForm(extra: Record<string, unknown> = {}) {
  return {
    $schema: ASTERDOC_SCHEMA_URL,
    kind: 'form',
    name: 'standalone-form',
    version: '1.0.0',
    title: 'Standalone Form',
    fields: {
      petName: { type: 'text', label: 'Pet Name', required: true, maxLength: 20 },
      note: { type: 'text', label: 'Note', default: 'None', maxLength: 20 },
    },
    layers: {
      pdf: {
        kind: 'file',
        mimeType: 'application/pdf',
        path: 'pet.pdf',
        bindings: {
          name: 'petName',
        },
      },
    },
    defaultLayer: 'pdf',
    tests: [
      {
        name: 'valid pet',
        input: { fields: { petName: 'Milo' } },
        expect: { valid: true },
      },
    ],
    ...extra,
  }
}

describe('asterdoc patch command', () => {
  let dir: string

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'asterdoc-patch-cli-'))
    await copyFile(path.join(fixturesDir, 'pet-addendum.pdf'), path.join(dir, 'pet.pdf'))
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('patches a standalone JSON artifact without .asterdoc repo root using --ops, file, and stdin', async () => {
    const formPath = path.join(dir, 'form.json')
    await writeFile(formPath, `${JSON.stringify(sampleForm(), null, 2)}\n`, 'utf-8')

    const inlineResult = await runCli(
      [
        'patch',
        formPath,
        '--ops',
        JSON.stringify([
          { op: 'replace', path: '/title', value: 'Inline Updated' },
          { op: 'add', path: '/fields/species', value: { type: 'text', label: 'Species', maxLength: 20 } },
        ]),
        '--json',
      ],
      { cwd: dir },
    )
    expect(inlineResult.exitCode, inlineResult.stderr).toBe(0)
    const inlineJson = JSON.parse(inlineResult.stdout)
    expect(inlineJson.ok).toBe(true)
    expect(inlineJson.written).toBe(true)
    expect(inlineJson.operationsApplied).toBe(2)

    const afterInline = JSON.parse(await readFile(formPath, 'utf-8'))
    expect(afterInline.title).toBe('Inline Updated')
    expect(afterInline.fields.species.label).toBe('Species')

    const patchFile = path.join(dir, 'fix.patch.json')
    await writeFile(
      patchFile,
      JSON.stringify([{ op: 'replace', path: '/fields/species/label', value: 'Animal Species' }]),
      'utf-8',
    )
    const fileResult = await runCli(['patch', formPath, patchFile], { cwd: dir })
    expect(fileResult.exitCode, fileResult.stderr).toBe(0)
    expect(JSON.parse(await readFile(formPath, 'utf-8')).fields.species.label).toBe('Animal Species')

    const stdinResult = await runCli(['patch', formPath, '-', '--json'], {
      cwd: dir,
      input: JSON.stringify([{ op: 'add', path: '/layers/pdf/bindings/species', value: 'species' }]),
    })
    expect(stdinResult.exitCode, stdinResult.stderr).toBe(0)
    expect(JSON.parse(await readFile(formPath, 'utf-8')).layers.pdf.bindings.species).toBe('species')
  }, 60_000)

  it('preserves YAML comments and formatting when patching a YAML artifact', async () => {
    const yamlPath = path.join(dir, 'form.yaml')
    const initialYaml = [
      '# Top-level comment about this form',
      `$schema: ${ASTERDOC_SCHEMA_URL}`,
      'kind: form',
      'name: yaml-form',
      'version: 1.0.0',
      'title: Original Title # inline title comment',
      'fields:',
      '  # Pet name comment',
      '  petName:',
      '    type: text',
      '    label: Pet Name',
      '    required: true',
      '',
    ].join('\n')
    await writeFile(yamlPath, initialYaml, 'utf-8')

    const result = await runCli(
      ['patch', yamlPath, '--ops', JSON.stringify([{ op: 'replace', path: '/title', value: 'Patched Title' }])],
      { cwd: dir },
    )
    expect(result.exitCode, result.stderr).toBe(0)

    const updated = await readFile(yamlPath, 'utf-8')
    expect(updated).toContain('# Top-level comment about this form')
    expect(updated).toContain('# Pet name comment')
    expect(updated).toContain('# inline title comment')
    expect((parse(updated) as { title: string }).title).toBe('Patched Title')
  }, 60_000)

  it('supports --dry-run without modifying the file', async () => {
    const formPath = path.join(dir, 'dry.json')
    const original = `${JSON.stringify(sampleForm(), null, 2)}\n`
    await writeFile(formPath, original, 'utf-8')

    const result = await runCli(
      [
        'patch',
        formPath,
        '--ops',
        JSON.stringify([{ op: 'replace', path: '/title', value: 'Preview Only' }]),
        '--dry-run',
        '--json',
      ],
      { cwd: dir },
    )
    expect(result.exitCode, result.stderr).toBe(0)
    const parsed = JSON.parse(result.stdout)
    expect(parsed.ok).toBe(true)
    expect(parsed.dryRun).toBe(true)
    expect(parsed.written).toBe(false)
    expect(await readFile(formPath, 'utf-8')).toBe(original)
  }, 60_000)

  it('refuses to write and exits non-zero on invalid patch ops, invalid PDF bindings, or failing tests', async () => {
    const formPath = path.join(dir, 'atomic.json')
    const original = `${JSON.stringify(sampleForm(), null, 2)}\n`
    await writeFile(formPath, original, 'utf-8')

    const badOp = await runCli(
      ['patch', formPath, '--ops', JSON.stringify([{ op: 'test', path: '/title', value: 'Mismatch' }]), '--json'],
      { cwd: dir },
    )
    expect(badOp.exitCode).toBe(1)
    const badOpJson = JSON.parse(badOp.stdout)
    expect(badOpJson.ok).toBe(false)
    expect(badOpJson.written).toBe(false)
    expect(badOpJson.stage).toBe('patch')
    expect(badOpJson.error.code).toBe('test_failed')
    expect(await readFile(formPath, 'utf-8')).toBe(original)

    const badBinding = await runCli(
      [
        'patch',
        formPath,
        '--ops',
        JSON.stringify([{ op: 'add', path: '/layers/pdf/bindings/noSuchAcroField', value: 'petName' }]),
        '--json',
      ],
      { cwd: dir },
    )
    expect(badBinding.exitCode).toBe(1)
    const badBindingJson = JSON.parse(badBinding.stdout)
    expect(badBindingJson.ok).toBe(false)
    expect(badBindingJson.written).toBe(false)
    expect(badBindingJson.stage).toBe('validate')
    expect(badBindingJson.errors[0].pointer).toBe('/layers/pdf/bindings/noSuchAcroField')
    expect(await readFile(formPath, 'utf-8')).toBe(original)

    const schemaOnlyPass = await runCli(
      [
        'patch',
        formPath,
        '--ops',
        JSON.stringify([{ op: 'add', path: '/layers/pdf/bindings/noSuchAcroField', value: 'petName' }]),
        '--schema-only',
        '--dry-run',
        '--json',
      ],
      { cwd: dir },
    )
    expect(schemaOnlyPass.exitCode).toBe(0)

    const badTest = await runCli(
      [
        'patch',
        formPath,
        '--ops',
        JSON.stringify([{ op: 'replace', path: '/tests/0/expect/valid', value: false }]),
        '--json',
      ],
      { cwd: dir },
    )
    expect(badTest.exitCode).toBe(1)
    const badTestJson = JSON.parse(badTest.stdout)
    expect(badTestJson.ok).toBe(false)
    expect(badTestJson.written).toBe(false)
    expect(badTestJson.errors[0].pointer).toBe('/tests/0/expect/valid')
    expect(await readFile(formPath, 'utf-8')).toBe(original)
  }, 60_000)
})
