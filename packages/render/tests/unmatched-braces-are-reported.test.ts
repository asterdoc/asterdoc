import { createTypeEnv, T } from '@asterdoc/expr'
import type { Form } from '@asterdoc/types'
import { describe, expect, it } from 'vitest'
import { checkDocxTemplate, renderDocx } from '../src/docx'
import { parseBindingTemplate } from '../src/template/binding'
import { checkTextTemplate, formValueResolver, renderText } from '../src/text'
import { docx, paragraph } from './docx-fixtures'

const env = createTypeEnv({ 'fields.name': T.string, 'fields.qty': T.number })
const data = { name: 'Ada', qty: 3 }

describe('braces that do not pair', () => {
  it.each([
    ['Dear {{fields.name},', 'This {{ has no closing }}.', 6],
    ['{{fields.name} and {{fields.qty}}', 'This {{ has no closing }}.', 1],
    ['Dear {fields.name}},', 'This }} has no opening {{.', 18],
    ['{{fields.name}}}}', 'This }} has no opening {{.', 16],
    ['{{{fields.name}}', 'This {{{ has no closing }}}.', 1],
    ['{{{fields.name}} and {{{fields.qty}}}', 'This {{{ has no closing }}}.', 1],
  ])('are reported in %s by check and refused by render', async (template, message, column) => {
    const problem = { code: 'markers', message: expect.stringContaining(message), position: { line: 1, column } }
    expect(checkTextTemplate(template, env)).toEqual([problem])
    expect(() => renderText({ template, data })).toThrow(message)
    expect(parseBindingTemplate(template)).toEqual({ problem: expect.stringContaining(message.slice(0, -1)) })
    const word = docx(paragraph(template))
    expect(checkDocxTemplate(word, env)).toEqual([{ ...problem, location: 'word/document.xml paragraph 1' }])
    await expect(renderDocx({ template: word, data })).rejects.toThrow(message)
  })
})

describe('braces that belong to the text', () => {
  it.each([
    [
      'nested CSS rules',
      '<style>@media print{h1{margin:0}}</style>{{fields.name}}',
      '<style>@media print{h1{margin:0}}</style>Ada',
    ],
    ['nested JSON', '{"a":{"n":{{fields.qty}}}}', '{"a":{"n":3}}'],
    ['JSON over several lines', '{\n "a": {\n "b": 1 }}', '{\n "a": {\n "b": 1 }}'],
    ['single braces', 'A } { {fields.name}', 'A } { {fields.name}'],
    ['a dollar sign before a value', '${{fields.qty}}', '$3'],
    ['braces printed by an expression', '{{"{{"}}x{{"}"}}{{"}"}}', '{{x}}'],
  ])('print as written: %s', (_name, template, expected) => {
    expect(checkTextTemplate(template, env)).toEqual([])
    expect(renderText({ template, data })).toBe(expected)
  })
})

describe('a placeholder for a value with no printed form', () => {
  const form = {
    fields: {
      home: { type: 'fieldset', fields: { city: { type: 'text' } } },
      lines: { type: 'list', item: { type: 'fieldset', fields: { name: { type: 'text' } } } },
      tags: { type: 'list', item: { type: 'text' } },
      address: { type: 'address' },
    },
    parties: { tenant: { label: 'Tenant', max: 2 }, owner: { label: 'Owner' } },
  } as unknown as Form
  const types = createTypeEnv({
    'fields.home': T.object,
    'fields.home.city': T.string,
    'fields.lines': T.array(T.object),
    'fields.lines.name': T.string,
    'fields.tags': T.array(T.string),
    'fields.address': T.object,
    'parties.tenant': T.array(T.object),
    'parties.owner': T.object,
    'parties.owner.signatories': T.array(T.object),
  })
  const check = (template: string) => checkTextTemplate(template, types, { values: formValueResolver(form) })

  it.each([
    ['{{fields.home}}', 'fields.home is a record, which has no printed form; print its members.'],
    [
      '{{fields.lines}}',
      'fields.lines is a list of records, which has no printed form; loop over it and print the members of each row.',
    ],
    ['{{#each fields.lines}}{{item}}{{/each}}', 'item is a record'],
    ['{{parties.tenant}}', 'parties.tenant is a list of records'],
    ['{{parties.owner.signatories}}', 'parties.owner.signatories is a list of records'],
  ])('is reported: %s', (template, message) => {
    expect(check(template)).toEqual([
      expect.objectContaining({ code: 'print', message: expect.stringContaining(message) }),
    ])
  })

  it('is not reported for a value that prints', () => {
    expect(
      check(
        '{{fields.home.city}}{{fields.tags}}{{fields.address}}{{parties.owner}}{{#each fields.lines}}{{item.name}}{{/each}}',
      ),
    ).toEqual([])
  })
})
