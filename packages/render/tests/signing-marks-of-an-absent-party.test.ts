import { createTypeEnv, T } from '@asterdoc/expr'
import type { Form } from '@asterdoc/types'
import { describe, expect, it } from 'vitest'
import { renderDocx } from '../src/docx'
import { checkTextTemplate, renderText, TemplateError } from '../src/text'
import { bodyOf, docx, paragraph } from './docx-fixtures'

const form = {
  fields: { note: { type: 'text' } },
  parties: {
    tenant: { label: 'Tenant', partyType: 'person' },
    guarantor: { label: 'Guarantor', partyType: 'person', min: 0 },
    witness: { label: 'Witness', partyType: 'person', min: 0, max: 2 },
  },
} as unknown as Form
const tenant = { _role: 'tenant', id: 'tenant-0', name: 'Ada' }
const data = { note: 'Hello', parties: { tenant } }
const DIRECTIVES = ['signature', 'initials', 'signatureDate', 'capacity', 'printedName']

describe('a party the form declares and the data does not have', () => {
  it.each(DIRECTIVES)('prints nothing for %s in text, Markdown, HTML, and Word', async (directive) => {
    for (const party of [
      'parties.guarantor',
      'parties.witness[1]',
      'coalesce(parties.guarantor, parties.witness[0])',
    ]) {
      const template = `Guarantor: {{${directive}(${party}, "g")}}.`
      for (const mimeType of ['text/plain', 'text/markdown', 'text/html'])
        expect(renderText({ template, data, form, mimeType })).toBe('Guarantor: .')
      expect(bodyOf(await renderDocx({ template: docx(paragraph(template)), data, form }))).toBe(
        paragraph('Guarantor: .'),
      )
    }
  })

  it('signs for the party a coalesce picks', () => {
    const template = '{{signature(coalesce(parties.guarantor, parties.tenant), "t")}}'
    expect(renderText({ template, data, form, mimeType: 'text/html' })).toContain('data-party-id="tenant-0"')
  })
})

describe('a directive given something that is not a party', () => {
  it.each(DIRECTIVES)('fails %s and prints no message in the document', async (directive) => {
    const template = `{{${directive}(fields.note, "n")}}`
    const run = () => renderText({ template, data, form, layer: 'contract' })
    expect(run).toThrow(TemplateError)
    expect(run).toThrow(/layer "contract".*is given a value that is not a party/)
    await expect(renderDocx({ template: docx(paragraph(template)), data, form })).rejects.toMatchObject({
      code: 'not-a-party',
      location: 'word/document.xml paragraph 1',
    })
  })

  it('fails for a role the form does not declare', () => {
    expect(() => renderText({ template: '{{signature(parties.guarantr, "g")}}', data, form })).toThrow(
      /a party the form does not declare/,
    )
  })

  it('is reported by check for a list of parties and for text', () => {
    const env = createTypeEnv({
      'parties.witness': T.array(T.object),
      'parties.tenant': T.object,
      'fields.note': T.string,
    })
    const messages = (template: string) => checkTextTemplate(template, env).map(({ message }) => message)
    expect(messages('{{signature(parties.witness, "w")}}')).toEqual([
      'signature takes one party, got array<object>; for a list, use it inside a party loop.',
    ])
    expect(messages('{{signature(fields.note, "w")}}')).toEqual([
      expect.stringContaining('takes one party, got string'),
    ])
    expect(messages('{{signature(parties.tenant, "t")}}')).toEqual([])
  })
})
