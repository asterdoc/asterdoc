import { describe, expect, test } from 'vitest'
import { createMemoryResolver } from '@asterdoc/resolvers/memory'
import { validate, validateLayers } from '@/index'

type Artifact = Record<string, unknown> & { kind: string }

const bundleOf = (...parts: Artifact[]): Artifact => ({
  kind: 'bundle',
  name: 'packet',
  version: '1.0.0',
  contents: parts.map((artifact, index) => ({ type: 'inline', key: `part${index}`, artifact })),
})

const formWith = (more: Record<string, unknown>): Artifact => ({
  kind: 'form',
  name: 'part',
  version: '1.0.0',
  fields: { name: { type: 'text' } },
  ...more,
})

const text = (words: string) => ({ body: { kind: 'inline', mimeType: 'text/plain', text: words } })
const pdf = (more: Record<string, unknown>) => ({
  print: { kind: 'file', mimeType: 'application/pdf', path: 'form.pdf', ...more },
})

const wrong: Array<[string, Artifact]> = [
  ['a template that reads an undeclared field', formWith({ layers: text('{{fields.nope}}') })],
  ['a default its field refuses', formWith({ fields: { n: { type: 'number', max: 1, default: 2 } } })],
  ['a country no list has', formWith({ fields: { r: { type: 'region', country: 'ZZ' } } })],
  ['a binding to an undeclared field', formWith({ layers: pdf({ bindings: { box: 'nope' } }) })],
  ['a bindingsFrom that names no layer', formWith({ layers: pdf({ bindingsFrom: 'nope' }) })],
  ['a defaultLayer that names no layer', formWith({ layers: text('x'), defaultLayer: 'nope' })],
  ['a filledBy that names no party role', formWith({ filledBy: 'nope' })],
  [
    'a checklist template that reads an undeclared item',
    {
      kind: 'checklist',
      name: 'c',
      version: '1.0.0',
      items: [{ id: 'x', title: 'X' }],
      layers: text('{{items.nope}}'),
    },
  ],
  [
    'a document template that reads a field',
    { kind: 'document', name: 'd', version: '1.0.0', layers: text('{{fields.a}}') },
  ],
]

const prefixed = (found: ReturnType<typeof validate>, prefix: (string | number)[]) =>
  found.issues?.map((issue) => ({ message: issue.message, path: [...prefix, ...(issue.path ?? [])] }))

describe('validate() on a bundle', () => {
  test.each(wrong)('reports %s as it does for the part alone, with the path of the part', (_, part) => {
    const alone = validate(part)
    expect(alone.issues?.length).toBeGreaterThan(0)
    const strip = (found: ReturnType<typeof validate>) => found.issues?.map(({ message, path }) => ({ message, path }))
    expect(strip(validate(bundleOf(formWith({}), part)))).toEqual(prefixed(alone, ['contents', 1, 'artifact']))
    expect(strip(validate(bundleOf(bundleOf(part))))).toEqual(
      prefixed(alone, ['contents', 0, 'artifact', 'contents', 0, 'artifact']),
    )
  })

  test('accepts a bundle whose parts are right, and does not read a part in another file', () => {
    const bundle = bundleOf(formWith({ layers: text('{{fields.name}}') }))
    const contents = [...(bundle.contents as unknown[]), { type: 'path', key: 'other', path: './other.json' }]
    expect(validate({ ...bundle, contents }).issues).toBeUndefined()
  })

  test('stops at the first problem of any part when asked to', () => {
    const bundle = bundleOf(...wrong.map(([, part]) => part))
    expect(validate(bundle).issues!.length).toBeGreaterThanOrEqual(wrong.length)
    expect(validate(bundle, { collectAllErrors: false }).issues).toHaveLength(1)
  })

  test('runs only the checks the options ask for on a part', () => {
    const template = bundleOf(formWith({ layers: text('{{fields.nope}}') }))
    expect(validate(template, { logic: false }).issues).toBeUndefined()
    const value = bundleOf(formWith({ fields: { n: { type: 'number', max: 1, default: 2 } } }))
    expect(validate(value, { schema: false }).issues).toBeUndefined()
  })
})

describe('validateLayers() on a bundle', () => {
  const resolver = createMemoryResolver({ contents: { 'ok.md': 'Hello {{fields.name}}', 'bad.md': '{{fields.nope}}' } })
  const file = (path: string) => formWith({ layers: { body: { kind: 'file', mimeType: 'text/markdown', path } } })

  test.each([
    ['a file no resolver has', 'missing.md', 'could not be read'],
    ['a file template that reads an undeclared field', 'bad.md', 'Unknown reference: fields.nope'],
  ])('reports %s at the path of the part', async (_, path, words) => {
    const found = await validateLayers(bundleOf(file('ok.md'), bundleOf(file(path))), { resolver })
    expect(found.issues).toEqual([
      expect.objectContaining({
        message: expect.stringContaining(words),
        path: ['contents', 1, 'artifact', 'contents', 0, 'artifact', 'layers', 'body'],
      }),
    ])
  })

  test('accepts parts whose files are right, and gives the warnings of a part at its path', async () => {
    const list = formWith({ fields: { rows: { type: 'list', minItems: 1, item: { type: 'text' } } } })
    const found = await validateLayers(bundleOf(file('ok.md'), list), { resolver })
    expect(found.issues).toBeUndefined()
    expect(found.warnings?.map((warning) => warning.path?.slice(0, 5))).toEqual([
      ['contents', 1, 'artifact', 'fields', 'rows'],
    ])
  })
})
