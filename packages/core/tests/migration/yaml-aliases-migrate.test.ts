import { describe, expect, test } from 'vitest'
import { parse as parseYaml } from 'yaml'
import { SCHEMA_VERSION, SCHEMA_VERSIONS } from '@asterdoc/schemas'
import { migrateArtifactSource, SchemaMigrationError, validate } from '@/index'

const source = (layers: string[]) =>
  [
    '$schema: https://schema.asterdoc.com/2026-11-10.json',
    'kind: form',
    'name: copies',
    'version: 1.0.0',
    'fields:',
    '  first: &text { type: text }',
    '  last: *text # the same',
    'layers:',
    ...layers.map((line) => `  ${line}`),
    '',
  ].join('\n')

const migrated = (layers: string[]) => {
  const result = migrateArtifactSource(source(layers))
  if (result.status !== 'migrated') throw new Error('expected a migration')
  const artifact = parseYaml(result.content)
  expect(validate(artifact).issues).toBeUndefined()
  return { content: result.content, artifact }
}

const joined = 'box: fields.first, fields.last'
const template = { template: expect.stringContaining('{{fields.first}}') }

describe('migrating a YAML file with aliases', () => {
  test('changes the value an alias names, and keeps the alias', () => {
    const { content, artifact } = migrated([
      'print: &print',
      '  kind: file',
      '  mimeType: application/pdf',
      '  path: a.pdf',
      '  bindings: &boxes',
      `    ${joined}`,
      'copy: *print',
      'other:',
      '  kind: file',
      '  mimeType: application/pdf',
      '  path: b.pdf',
      '  bindings: *boxes',
    ])
    expect(content).toContain('copy: *print')
    expect(content).toContain('bindings: *boxes')
    expect(content).toContain('last: *text # the same')
    for (const layer of ['print', 'copy', 'other']) expect(artifact.layers[layer].bindings.box).toEqual(template)
  })

  test('writes the value out where the anchor is gone', () => {
    const { artifact } = migrated([
      'print:',
      '  kind: file',
      '  mimeType: application/pdf',
      '  path: a.pdf',
      '  bindings:',
      '    box: &both fields.first, fields.last',
      '    again: *both',
    ])
    expect(artifact.layers.print.bindings).toEqual({ box: template, again: template })
  })

  test('writes the value out where only the anchored value changes', () => {
    const earlier = SCHEMA_VERSIONS.at(-2)
    const steps = [
      {
        from: earlier,
        to: SCHEMA_VERSION,
        summary: 'Renames the first title.',
        apply: (artifact: Record<string, unknown>) => ({ ...artifact, title: 'New' }),
      },
    ] as never
    const result = migrateArtifactSource(
      `$schema: https://schema.asterdoc.com/${earlier}.json\nkind: document\nname: notice\ntitle: &t Old\ndescription: *t\n`,
      { steps },
    )
    expect(parseYaml(result.content)).toMatchObject({ title: 'New', description: 'Old' })
  })

  test('refuses a merge key, and says where it is and what to write', () => {
    const merge = () => migrated(['print: &print', '  kind: file', 'copy:', '  <<: *print', '  path: b.pdf'])
    expect(merge).toThrow(SchemaMigrationError)
    expect(merge).toThrow(/merge key "<<" on line 12, which Asterdoc does not read\. Write the merged keys out/)
  })

  test('refuses a file with more alias work than the reader takes, or an alias inside its own value', () => {
    const uses = (count: number) => () =>
      migrated(
        ['print: &print', '  kind: file', '  mimeType: application/pdf', '  path: a.pdf'].concat(
          Array.from({ length: count }, (_, index) => `copy${index}: *print`),
        ),
      )
    expect(Object.keys(uses(50)().artifact.layers)).toHaveLength(51)
    const inside = () => migrated(['print: &print', '  bindings: *print'])
    const unknown = () => migrated(['print: *nothing'])
    for (const refused of [uses(101), inside, unknown]) {
      expect(refused).toThrow(SchemaMigrationError)
      try {
        refused()
      } catch (error) {
        expect((error as SchemaMigrationError).code).toBe('unparseable')
      }
    }
    expect(uses(101)).toThrow(/uses its aliases too many times/)
    expect(inside).toThrow('The YAML alias "*print" on line 10 is inside the value it names')
  })
})
