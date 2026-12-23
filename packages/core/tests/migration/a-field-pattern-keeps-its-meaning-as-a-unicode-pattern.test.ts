import { describe, expect, test } from 'vitest'
import { schemaVersionUrl } from '@asterdoc/schemas'
import { SchemaMigrationError, migrateArtifact, migrateArtifactSource } from '@/migration'
import { load } from '@/serialization'

const formWith = (fields: Record<string, unknown>) => ({
  $schema: schemaVersionUrl('2026-12-04'),
  kind: 'form',
  name: 'contact',
  version: '1.0.0',
  title: 'Contact',
  fields,
})

const textWith = (pattern: string) => ({ type: 'text', label: 'Value', pattern })

const migrated = (pattern: string): string => {
  const result = migrateArtifact(formWith({ value: textWith(pattern) }))
  if (result.status !== 'migrated') throw new Error(`Expected a migration, got ${result.status}`)
  return (result.artifact.fields as { value: { pattern: string } }).value.pattern
}

const refusal = (pattern: string): string => {
  try {
    migrateArtifact(formWith({ value: textWith(pattern) }))
  } catch (error) {
    if (!(error instanceof SchemaMigrationError)) throw error
    expect(error.code).toBe('unconvertible-value')
    return error.message
  }
  throw new Error('Expected the migration to refuse the pattern')
}

const REWRITTEN: [string, string][] = [
  ['^\\d{3}\\-\\d{4}$', '^\\d{3}-\\d{4}$'],
  ['^\\#\\d+\\@\\w\\_\\ x\\:$', '^#\\d+@\\w_ x:$'],
  ['^\\a\\k\\p\\u12\\x4$', '^akpu12x4$'],
  ['^[\\w\\_\\#\\-\\ ]{2,4}$', '^[\\w_#\\- ]{2,4}$'],
  ['^[\\w-.]+$', '^[\\w\\-.]+$'],
  ['^[\\w-a-z]+$', '^[\\w\\-a\\-z]+$'],
  ['^[a-\\d]+$', '^[a\\-\\d]+$'],
  ['^[\\#-\\&]+$', '^[#-&]+$'],
  ['^[a\\@-]+$', '^[a@-]+$'],
  ['^{a}]$', '^\\{a\\}\\]$'],
  ['^a{,3}$', '^a\\{,3\\}$'],
  ['^a\\{2}$', '^a\\{2\\}$'],
  ['^\\c$', '^\\\\c$'],
  ['^[\\B]$', '^[B]$'],
]

const TEXTS = [
  '',
  ...'ab z29-_#@{}[],.:/&~!%$\\BkpuxcA'.split(''),
  '555-1234',
  '5551234',
  '#12@a_ x:',
  'akpu12x4',
  'w_#-',
  'a-z',
  'a.b-c',
  '#$%&',
  '{a}]',
  'a{,3}',
  'aaa',
  'a{2}',
  'aa',
  '\\c',
  '\\-',
  'a@-',
]

describe('the pattern of a form of 2026-12-04', () => {
  test.each(REWRITTEN)('%s is written %s', (before, after) => {
    expect(() => new RegExp(before, 'u')).toThrow()
    expect(migrated(before)).toBe(after)
  })

  test.each(REWRITTEN)('%s takes the same texts when it is written %s', (before, after) => {
    const old = new RegExp(before)
    const current = new RegExp(after, 'u')
    const taken = TEXTS.filter((text) => current.test(text))
    expect(taken).toEqual(TEXTS.filter((text) => old.test(text)))
    expect(taken.length).toBeGreaterThan(0)
    expect(taken.length).toBeLessThan(TEXTS.length)
  })

  test.each(['^[a-z\\-]+$', '^\\d{5}(-\\d{4})?$', '^\\p{L}+$', '^\\/\\.\\x41\\u0041$'])(
    '%s compiles as a Unicode pattern and stays as it is',
    (pattern) => {
      expect(migrated(pattern)).toBe(pattern)
    },
  )

  test('is rewritten in a field of a fieldset and of a list row', () => {
    const phone = textWith('^\\d{3}\\-\\d{4}$')
    const fieldset = { type: 'fieldset', label: 'Row', fields: { phone } }
    const result = migrateArtifact(
      formWith({
        home: fieldset,
        rows: { type: 'list', label: 'Rows', item: fieldset },
        phones: { type: 'list', label: 'Phones', item: phone },
      }),
    )
    if (result.status !== 'migrated') throw new Error(`Expected a migration, got ${result.status}`)
    const written = JSON.stringify(result.artifact.fields)
    expect(written.split(JSON.stringify('^\\d{3}-\\d{4}$'))).toHaveLength(4)
    expect(written).not.toContain(JSON.stringify('^\\d{3}\\-\\d{4}$'))
  })

  test('is rewritten when the form loads', () => {
    expect(() => load(JSON.stringify(formWith({ value: textWith('^\\d{3}\\-\\d{4}$') })))).not.toThrow()
  })

  test('is rewritten in a YAML file that keeps its comments', () => {
    const source = [
      `$schema: ${schemaVersionUrl('2026-12-04')}`,
      'kind: form',
      'name: contact',
      'version: 1.0.0',
      'title: Contact',
      'fields:',
      '  phone:',
      '    type: text',
      '    label: Phone',
      "    pattern: '^\\d{3}\\-\\d{4}$' # local numbers",
      '',
    ].join('\n')
    const result = migrateArtifactSource(source)
    expect(result.content).toContain("    pattern: '^\\d{3}-\\d{4}$' # local numbers")
  })

  test.each([
    ['a backreference', '^(a|b)\\1$', 'uses a backreference, a lookbehind or an inline modifier'],
    ['a lookbehind', '^a(?<=a)b$', 'uses a backreference, a lookbehind or an inline modifier'],
    ['a pattern that can run for seconds', '^.*a.*b.*c.*$', 'is unsafe: some text makes it try too many ways'],
    ['a pattern too large to check', '^(?:[a-z]?){1600}$', 'is too complex to check for unsafe matching'],
    ['an octal escape', '^\\07$', 'has no equal there, such as an octal escape'],
    ['a repeated lookahead', '^(?=a)*b$', 'has no equal there'],
  ])('does not convert with %s, and the message names the field and the cause', (_what, pattern, cause) => {
    expect(() => new RegExp(pattern)).not.toThrow()
    const message = refusal(pattern)
    expect(message).toContain(`Cannot convert fields.value.pattern = ${JSON.stringify(pattern)}: `)
    expect(message).toContain(cause)
  })

  test('names the rewritten pattern when only that one is refused', () => {
    expect(refusal('^\\#(a)\\1$')).toContain('the pattern, now written "^#(a)\\\\1$", uses a backreference')
    expect(refusal(`^${'{'.repeat(300)}$`)).toContain('exceeds the maximum length of 500 characters')
  })
})
