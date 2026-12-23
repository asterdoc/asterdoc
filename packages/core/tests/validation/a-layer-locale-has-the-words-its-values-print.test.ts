import { describe, expect, it } from 'vitest'
import type { FileLayer, Form } from '@asterdoc/types'
import { pdfLocaleWordIssues, validateLayerLocaleWords } from '@/validation/locale-words'

const form = (locale: string, extra: Record<string, unknown> = {}, text = 'Pets: {{fields.pets}}') =>
  ({
    kind: 'form',
    name: 'lease',
    version: '1.0.0',
    title: 'Lease',
    fields: {
      pets: { type: 'boolean', label: 'Pets' },
      term: { type: 'duration', label: 'Term' },
      name: { type: 'text', label: 'Name' },
      rows: { type: 'list', label: 'Rows', item: { type: 'fieldset', fields: { paid: { type: 'boolean' } } } },
    },
    defs: { large: { type: 'boolean', value: 'true' } },
    layers: { doc: { kind: 'inline', mimeType: 'text/markdown', text, format: { locale, ...extra } } },
  }) as unknown as Form

describe('a text layer in a locale', () => {
  it('that has built-in words has no issue', () => {
    for (const locale of ['en-US', 'es-ES', 'es-MX', 'de-AT', 'ar-SA'])
      expect(validateLayerLocaleWords(form(locale))).toEqual([])
  })

  it('that lacks the words of a value its text prints is reported with the value and the message keys', () => {
    expect(validateLayerLocaleWords(form('pt-BR'))).toEqual([
      {
        message: expect.stringMatching(
          /^Layer "doc" prints in locale "pt-BR".*fields\.pets \(boolean\).*boolean\.true/,
        ),
        path: ['layers', 'doc', 'format', 'locale'],
      },
    ])
    expect(validateLayerLocaleWords(form('pt-BR', {}, '{{large}}'))[0]?.message).toContain('defs.large')
    expect(validateLayerLocaleWords(form('pt-BR', {}, '{{#each fields.rows}}{{paid}}{{/each}}'))[0]?.message).toContain(
      'fields.rows.paid',
    )
  })

  it('is not reported for a value its text leaves out, or for text the locale owns', () => {
    expect(validateLayerLocaleWords(form('pt-BR', {}, 'Name: {{fields.name}}'))).toEqual([])
  })

  it('is not reported for a boolean whose labels the format states', () => {
    expect(validateLayerLocaleWords(form('pt-BR', { boolean: { trueLabel: 'Sim', falseLabel: 'Não' } }))).toEqual([])
    expect(validateLayerLocaleWords(form('pt-BR', { boolean: { trueLabel: 'Sim' } }))).toHaveLength(1)
  })
})

describe('a PDF binding under a locale', () => {
  const layer = { kind: 'file', mimeType: 'application/pdf', path: 'a.pdf', format: { locale: 'ja-JP' } } as FileLayer
  const issues = (bindings: Record<string, unknown>, textFields: string[]) =>
    pdfLocaleWordIssues(
      form('en-US'),
      'pdf',
      { ...layer, bindings } as FileLayer,
      bindings as never,
      new Set(textFields),
    )

  it('is reported only where the value prints into a text field', () => {
    const bindings = { petsText: 'pets', petsBox: 'pets', name: 'name', yes: 'pets:true' }
    expect(issues(bindings, ['petsText', 'name', 'yes'])).toEqual([
      { message: expect.stringContaining('binding "petsText"'), path: ['layers', 'pdf', 'bindings', 'petsText'] },
    ])
  })

  it('uses its own locale over the layer locale', () => {
    expect(issues({ a: { path: 'pets', format: { locale: 'es-ES' } } }, ['a'])).toEqual([])
    expect(issues({ a: { template: '{{fields.term}} {{large}}' } }, ['a'])[0]?.message).toMatch(
      /fields\.term \(duration\), defs\.large \(boolean\)/,
    )
  })
})
