import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ASTERDOC_SCHEMA_URL } from '@asterdoc/core'
import { PdfModel } from '@asterdoc/render/pdf'
import { validateParsedArtifact } from '../../src/commands/validate'
import { runCli } from '../setup/spawn-cli'

const fixturesDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures')

describe('asterdoc validate pointers, non-short-circuiting, side bugs, and single PDF load', () => {
  let dir: string

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'asterdoc-validate-pointers-'))
    await copyFile(path.join(fixturesDir, 'pet-addendum.pdf'), path.join(dir, 'pet.pdf'))
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('reports def error, broken binding path, and unknown AcroForm key in one validate --json run with RFC 6901 pointers', async () => {
    const formPath = path.join(dir, 'multi.json')
    await writeFile(
      formPath,
      JSON.stringify({
        $schema: ASTERDOC_SCHEMA_URL,
        kind: 'form',
        name: 'multi',
        version: '1.0.0',
        title: 'Multi',
        defs: {
          badDef: { type: 'boolean', value: 'fields.doesNotExist' },
        },
        fields: {
          petName: { type: 'text', label: 'Pet Name', maxLength: 10 },
        },
        layers: {
          pdf: {
            kind: 'file',
            mimeType: 'application/pdf',
            path: 'pet.pdf',
            bindings: {
              name: 'fields.missingField',
              'noSuch/Box[0]': 'petName',
            },
          },
        },
      }),
      'utf-8',
    )

    const result = await runCli(['validate', formPath, '--json'], { cwd: dir })
    expect(result.exitCode).toBe(1)
    const json = JSON.parse(result.stdout) as {
      ok: boolean
      errors: Array<{ message: string; path?: string[]; pointer: string; details?: Record<string, unknown> }>
    }

    expect(json.ok).toBe(false)
    const pointers = json.errors.map((error) => error.pointer)
    expect(pointers).toContain('/defs/badDef/value')
    expect(pointers).toContain('/layers/pdf/bindings/name')
    expect(pointers).toContain('/layers/pdf/bindings/noSuch~1Box[0]')

    const defError = json.errors.find((error) => error.pointer === '/defs/badDef/value')
    expect(defError?.details).toMatchObject({
      expression: 'fields.doesNotExist',
      variable: 'fields.doesNotExist',
    })
  }, 60_000)

  it('splits sensitiveInputPaths into real pointer segments and pinpoints failing test sub-paths', async () => {
    const formPath = path.join(dir, 'sensitive-tests.json')
    await writeFile(
      formPath,
      JSON.stringify({
        $schema: ASTERDOC_SCHEMA_URL,
        kind: 'form',
        name: 'sensitive-tests',
        version: '1.0.0',
        title: 'Sensitive Tests',
        fields: {
          owners: {
            type: 'list',
            label: 'Owners',
            item: {
              type: 'fieldset',
              label: 'Owner',
              fields: {
                ssn: { type: 'text', label: 'SSN', sensitive: true },
              },
            },
          },
        },
        tests: [
          {
            name: 'two owners',
            input: { fields: { owners: [{ ssn: '000-00-0001' }, { ssn: '000-00-0002' }] } },
            expect: { valid: false },
          },
        ],
      }),
      'utf-8',
    )

    const result = await runCli(['validate', formPath, '--json'], { cwd: dir })
    expect(result.exitCode).toBe(1)
    const json = JSON.parse(result.stdout) as {
      errors: Array<{ pointer: string; code?: string; path?: string[] }>
      warnings: Array<{ kind: string; pointer: string; path?: string[] }>
    }

    expect(json.errors).toContainEqual(
      expect.objectContaining({
        code: 'test_failed',
        path: ['tests', '0', 'expect', 'valid'],
        pointer: '/tests/0/expect/valid',
      }),
    )
    expect(json.warnings).toContainEqual(
      expect.objectContaining({
        kind: 'sensitive-test-input',
        path: ['tests', '0', 'input', 'fields', 'owners', '1', 'ssn'],
        pointer: '/tests/0/input/fields/owners/1/ssn',
      }),
    )
  }, 60_000)

  it('surfaces inline-layer warnings in human output and does not drop non-fields/layers validateLayers errors', async () => {
    const formPath = path.join(dir, 'inline-and-defs.json')
    await writeFile(
      formPath,
      JSON.stringify({
        $schema: ASTERDOC_SCHEMA_URL,
        kind: 'form',
        name: 'inline-and-defs',
        version: '1.0.0',
        title: 'Inline and Defs',
        defs: {
          badDefault: { type: 'string', value: "'Zażółć'" },
        },
        fields: {
          personName: { type: 'person', label: 'Person' },
        },
        layers: {
          md: {
            kind: 'inline',
            mimeType: 'text/markdown',
            text: '{{fields.personName}}',
            format: { person: { order: 'family-first' } },
          },
          pdf: {
            kind: 'file',
            mimeType: 'application/pdf',
            path: 'pet.pdf',
            bindings: { name: 'defs.badDefault' },
          },
        },
      }),
      'utf-8',
    )

    const jsonRes = await runCli(['validate', formPath, '--json'], { cwd: dir })
    expect(jsonRes.exitCode).toBe(1)
    const json = JSON.parse(jsonRes.stdout) as {
      errors: Array<{ pointer: string; path?: string[] }>
      warnings: Array<{ kind: string; pointer: string }>
    }
    expect(json.errors).toContainEqual(
      expect.objectContaining({
        path: ['defs', 'badDefault', 'value'],
        pointer: '/defs/badDefault/value',
      }),
    )
    expect(json.warnings).toContainEqual(
      expect.objectContaining({
        kind: 'person-family-first',
        pointer: '/layers/md/format/person/order',
      }),
    )

    const humanRes = await runCli(['validate', formPath], { cwd: dir })
    expect(humanRes.exitCode).toBe(1)
    expect(humanRes.stdout).toContain('prints person names family-first')
    expect(humanRes.stdout).toContain('no available font can draw')
  }, 60_000)

  it('invokes PdfModel.load only once per PDF during full asterdoc validate with form tests', async () => {
    const artifact = {
      $schema: ASTERDOC_SCHEMA_URL,
      kind: 'form',
      name: 'pet-single-load',
      version: '1.0.0',
      title: 'Pet Single Load',
      fields: {
        petName: { type: 'text', label: 'Pet Name', required: true, maxLength: 10 },
      },
      layers: {
        pdf: {
          kind: 'file',
          mimeType: 'application/pdf',
          path: 'pet.pdf',
          bindings: { name: 'petName' },
        },
      },
      defaultLayer: 'pdf',
      tests: [{ name: 'valid pet', input: { fields: { petName: 'Milo' } }, expect: { valid: true } }],
    }

    const spy = vi.spyOn(PdfModel, 'load')
    try {
      const result = await validateParsedArtifact(artifact, {
        baseDir: dir,
        fromStdin: false,
        sourceLabel: path.join(dir, 'pet.json'),
      })
      expect(result.ok).toBe(true)
      expect(result.testChecks).toHaveLength(1)
      expect(result.testChecks[0]?.passed).toBe(true)
      expect(spy).toHaveBeenCalledTimes(1)
    } finally {
      spy.mockRestore()
    }
  })
})
