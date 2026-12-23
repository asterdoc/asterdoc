import { zipSync } from 'fflate'
import { describe, expect, test } from 'vitest'
import { createMemoryResolver } from '@asterdoc/resolvers/memory'
import { TemplateError } from '@asterdoc/render/text'
import type { Resolver } from '@asterdoc/types'
import { checklist, document, form, validateLayers } from '@/index'

const encoder = new TextEncoder()
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

function docx(paragraphs: string[]): Uint8Array {
  const body = paragraphs.map((text) => `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`).join('')
  return zipSync({
    '[Content_Types].xml': encoder.encode(
      '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    ),
    '_rels/.rels': encoder.encode(
      '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    ),
    'word/document.xml': encoder.encode(
      `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`,
    ),
  })
}

const templates = {
  form: ['Hello {{fields.name}}', 'Hello {{fields.nope}}', 'Unknown reference: fields.nope'],
  checklist: ['Done {{items.first}}', 'Done {{items.nope}}', 'Unknown reference: items.nope'],
  document: ['Hello', 'Hello {{fields.nope}}', 'Unknown reference: fields.nope'],
} as const

const files = Object.fromEntries(
  Object.entries(templates).flatMap(([kind, [right, wrong]]) => [
    [`${kind}-right.md`, right],
    [`${kind}-wrong.md`, wrong],
    [`${kind}-right.docx`, docx([right])],
    [`${kind}-wrong.docx`, docx([wrong])],
  ]),
)
const memory = createMemoryResolver({ contents: files })

const layers = (path: string) => ({
  body: { kind: 'file' as const, mimeType: path.endsWith('.docx') ? DOCX : 'text/markdown', path },
})

const definitions = {
  form: (path: string) => ({
    kind: 'form' as const,
    name: 'f',
    version: '1.0.0',
    fields: { name: { type: 'text' as const } },
    layers: layers(path),
  }),
  checklist: (path: string) => ({
    kind: 'checklist' as const,
    name: 'c',
    version: '1.0.0',
    items: [{ id: 'first', title: 'First' }],
    layers: layers(path),
  }),
  document: (path: string) => ({ kind: 'document' as const, name: 'd', version: '1.0.0', layers: layers(path) }),
}

type Kind = keyof typeof definitions
type Rendering = () => Promise<unknown>

async function renderings(kind: Kind, path: string, resolver: Resolver = memory): Promise<Rendering[]> {
  if (kind === 'form') {
    const loaded = await form.load(definitions.form(path), { resolver })
    const draft = loaded.fill({ fields: { name: 'Ada' } })
    return [() => loaded.render(), () => draft.render()]
  }
  if (kind === 'checklist') {
    const loaded = checklist(definitions.checklist(path), { resolver })
    const draft = loaded.fill({ first: true })
    return [() => loaded.render(), () => draft.render()]
  }
  const loaded = document(definitions.document(path), { resolver })
  const draft = loaded.prepare()
  return [() => loaded.render(), () => draft.render()]
}

const cases = (['form', 'checklist', 'document'] as const).flatMap((kind) =>
  (['md', 'docx'] as const).map((extension) => [kind, extension] as const),
)

describe('a file layer whose template reads what the artifact does not declare', () => {
  test.each(cases)('is refused by every render of a %s, in a %s file', async (kind, extension) => {
    for (const render of await renderings(kind, `${kind}-wrong.${extension}`)) {
      const error = await render().then(
        () => undefined,
        (thrown: unknown) => thrown,
      )
      expect(error).toBeInstanceOf(TemplateError)
      expect((error as TemplateError).message).toContain(templates[kind][2])
      expect((error as TemplateError).layer).toBe('body')
    }
  })

  test.each(cases)('renders when the template of a %s, in a %s file, is right', async (kind, extension) => {
    for (const render of await renderings(kind, `${kind}-right.${extension}`)) expect(await render()).toBeDefined()
  })

  test('is refused with the count of the problems left, which validateLayers() lists', async () => {
    const resolver = createMemoryResolver({ contents: { 'many.md': '{{fields.a}} {{fields.b}} {{fields.c}}' } })
    const [render] = await renderings('form', 'many.md', resolver)
    await expect(render!()).rejects.toThrow(
      'Unknown reference: fields.a. The template has 2 more problems; validateLayers() lists every one.',
    )
    expect((await validateLayers(definitions.form('many.md'), { resolver })).issues).toHaveLength(3)
  })

  test('is refused when the file changes to it after a render', async () => {
    let words = 'Hello {{fields.name}}'
    const resolver: Resolver = { read: async () => encoder.encode(words) }
    const [, render] = await renderings('form', 'any.md', resolver)
    expect(await render!()).toBe('Hello Ada')
    words = 'Hello {{fields.nope}}'
    await expect(render!()).rejects.toThrow('Unknown reference: fields.nope')
  })
})
