import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { DATE_PATTERN_REGEX } from '../src/zod/artifacts/shared/date-pattern'
import {
  caseInsensitiveAlternative,
  DOCX_MIME_TYPE,
  FORMAT_LAYER_MIME_TYPES,
  FormatSchema,
  LAYER_FORMAT_RULE,
  LAYER_KEY_MIME_TYPES,
  LayerSchema,
  mimeTypesPattern,
  PDF_BINDING_OBJECT_RULE,
  PDF_BINDING_TEMPLATE_PART_RULE,
  PdfBindingObjectSchema,
  PdfBindingsSchema,
  PdfPathBindingSchema,
} from '../src/zod/artifacts/shared/layer'
import { RegistryInlineLayerSchema, RegistryLayerSchema } from '../src/zod/registry/registry-item'

const pdfLayer = (format: unknown) => ({
  kind: 'file',
  mimeType: 'application/pdf',
  path: '1099-nec-A.pdf',
  format,
})

const messages = (result: { success: boolean; error?: { issues: Array<{ message: string; path: PropertyKey[] }> } }) =>
  result.error?.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`) ?? []

const printingLayers = [
  ['PDF', 'application/pdf', 'form.pdf'],
  ['plain text', 'text/plain', 'notice.txt'],
  ['Markdown', 'text/markdown', 'notice.md'],
  ['HTML', 'text/html', 'notice.html'],
  ['DOCX', DOCX_MIME_TYPE, 'notice.docx'],
  ['TSX', 'text/tsx', 'notice.tsx'],
  ['JSX', 'text/jsx', 'notice.jsx'],
] as const

const dateFormat = { date: { pattern: 'MM/DD/YYYY' } }

type JsonRule = { if?: { required?: string[] }; then?: { properties?: { mimeType?: { pattern?: string } } } }

function jsonRule(schema: z.ZodType, key: string): { pattern: string; rule: RegExp } {
  const json = z.toJSONSchema(schema, { target: 'draft-2020-12' }) as unknown as { allOf?: JsonRule[] }
  const rules = json.allOf?.filter((entry) => entry.if?.required?.includes(key)) ?? []
  expect(rules).toHaveLength(1)
  const pattern = rules[0]!.then!.properties!.mimeType!.pattern!
  return { pattern, rule: new RegExp(pattern) }
}

describe("a layer's format", () => {
  it.each(printingLayers)('a %s file layer takes one', (_label, mimeType, path) => {
    expect(messages(LayerSchema.safeParse({ kind: 'file', mimeType, path, format: dateFormat }))).toEqual([])
    expect(
      messages(LayerSchema.safeParse({ kind: 'file', mimeType: mimeType.toUpperCase(), path, format: dateFormat })),
    ).toEqual([])
  })

  it.each(['text/plain', 'text/markdown', 'text/html'])('an inline %s layer takes one', (mimeType) => {
    const result = LayerSchema.safeParse({ kind: 'inline', mimeType, text: '{{fields.dob}}', format: dateFormat })
    expect(messages(result)).toEqual([])
    expect(result.data).toMatchObject({ format: dateFormat })
  })

  it('accepts mixed-case MIME types', () => {
    for (const mimeType of [
      'APPLICATION/PDF',
      'Text/Markdown',
      'Application/Vnd.OpenXmlFormats-OfficeDocument.WordprocessingML.Document',
    ]) {
      expect(messages(LayerSchema.safeParse({ kind: 'file', mimeType, path: 'x', format: dateFormat }))).toEqual([])
    }
  })

  it('refuses one on a layer that prints no values, naming the rule', () => {
    for (const layer of [
      { kind: 'file', mimeType: 'application/json', path: 'data.json', format: dateFormat },
      { kind: 'file', mimeType: 'image/png', path: 'logo.png', format: dateFormat },
      { kind: 'inline', mimeType: 'application/json', text: '{}', format: dateFormat },
    ]) {
      expect(messages(LayerSchema.safeParse(layer))).toContain(`format: ${LAYER_FORMAT_RULE}`)
    }
  })

  it('names every MIME type that can declare one in its rule', () => {
    for (const mimeType of FORMAT_LAYER_MIME_TYPES) expect(LAYER_FORMAT_RULE).toContain(mimeType)
  })

  it('lets money print without a currency symbol, and leaves currencyDisplay optional', () => {
    expect(LayerSchema.safeParse(pdfLayer({ money: { currencyDisplay: 'none' } })).success).toBe(true)
    expect(LayerSchema.safeParse(pdfLayer({ money: {} })).success).toBe(true)
    for (const currencyDisplay of ['symbol', 'code', 'name', 'narrowSymbol']) {
      expect(LayerSchema.safeParse(pdfLayer({ money: { currencyDisplay } })).success).toBe(false)
    }
  })

  it('prints dates using strict token patterns with optional century, and refuses invalid patterns or centuries', () => {
    for (const pattern of [
      'MM/DD/YYYY',
      'DD/MM/YYYY',
      'YYYY-MM-DD',
      'DD.MM.YYYY',
      'MMMM D, YYYY',
      'MMM D, YYYY',
      'D MMMM YYYY',
      'D. MMMM YYYY',
      'MMMM D',
      'MMM D',
      'MM/DD',
      'MM/DD/YY',
      'YY',
      'YYYY',
      'MMMM',
      'MMM',
      'MM',
      'M',
      'DD',
      'D',
      'MMDDYYYY',
      'YYYYMMDD',
      'MMDDYY',
    ]) {
      expect(LayerSchema.safeParse(pdfLayer({ date: { pattern } })).success, pattern).toBe(true)
    }
    for (const pattern of [
      '',
      'mm/dd/yyyy',
      'MM/DD/YYY',
      'Y',
      'YYY',
      'YYYYY',
      'YYYYYY',
      'MMMMM',
      'DDD',
      'YYYY-YYYY',
      'MM/MM/YYYY',
      'DD/DD',
      'MD',
      'DM',
      'MMMMD',
      'DMMMM',
      'YYYYM',
      'MYYYY',
      'MMD',
      'DDM',
      'MM/',
      '/MM',
      ' MM ',
      'HH:mm',
      'YYYY-MM-DD HH:mm',
      'MM_DD',
      'D.',
      'a'.repeat(33),
    ]) {
      expect(LayerSchema.safeParse(pdfLayer({ date: { pattern } })).success, pattern).toBe(false)
    }
    expect(LayerSchema.safeParse(pdfLayer({ date: {} })).success).toBe(true)
    expect(LayerSchema.safeParse(pdfLayer({ date: { century: 2000 } })).success).toBe(true)
    expect(LayerSchema.safeParse(pdfLayer({ date: { pattern: 'YY', century: 2000 } })).success).toBe(true)
    expect(LayerSchema.safeParse(pdfLayer({ date: { pattern: 'YY', century: 1900 } })).success).toBe(true)
    expect(LayerSchema.safeParse(pdfLayer({ date: { pattern: 'YY', century: 0 } })).success).toBe(true)
    expect(LayerSchema.safeParse(pdfLayer({ date: { pattern: 'YY', century: 9900 } })).success).toBe(true)
    for (const century of [-100, 1950, 2020, 20.5, 10000, '2000']) {
      expect(LayerSchema.safeParse(pdfLayer({ date: { pattern: 'YY', century } })).success, String(century)).toBe(false)
    }
    const extra = LayerSchema.safeParse(pdfLayer({ date: { pattern: 'MM/DD/YYYY', separator: '-' } }))
    expect(messages(extra).join('\n')).toContain('separator')
  })

  it('takes a BCP 47 locale and refuses text that is not one', () => {
    for (const locale of ['en', 'en-US', 'fr-CA', 'zh-Hant-TW']) {
      expect(FormatSchema.safeParse({ locale }).success, locale).toBe(true)
    }
    for (const locale of ['', 'e', 'en_US', 'en US', '-US', 'english-language-tag']) {
      expect(FormatSchema.safeParse({ locale }).success, locale).toBe(false)
    }
  })

  it('refuses keys it does not declare, by name', () => {
    const money = LayerSchema.safeParse(pdfLayer({ money: { currencyDisplay: 'none', minimumFractionDigits: 2 } }))
    expect(messages(money).join('\n')).toContain('minimumFractionDigits')
    const format = LayerSchema.safeParse(pdfLayer({ number: { useGrouping: false } }))
    expect(messages(format).join('\n')).toContain('number')
  })
})

describe('a binding object', () => {
  it('takes a path and a format, beside string bindings', () => {
    const bindings = { f1: 'fields.name', f2: { path: 'fields.dob', format: dateFormat }, f3: { path: 'ssn:2' } }
    const result = PdfBindingsSchema.safeParse(bindings)
    expect(messages(result)).toEqual([])
    expect(result.data).toEqual(bindings)
  })

  it('refuses a binding object without a path, with an empty path, or with an undeclared key', () => {
    expect(PdfBindingsSchema.safeParse({ f1: { format: dateFormat } }).success).toBe(false)
    expect(PdfBindingsSchema.safeParse({ f1: { path: '' } }).success).toBe(false)
    expect(messages(PdfBindingsSchema.safeParse({ f1: { path: 'fields.dob', digits: 4 } })).join('\n')).toContain(
      'digits',
    )
    expect(
      PdfBindingsSchema.safeParse({ f1: { path: 'fields.dob', format: { date: { pattern: 'dd.mm.yyyy' } } } }).success,
    ).toBe(false)
  })

  it('takes a part of a phone or money value, and refuses any other part', () => {
    const parts = ['countryCode', 'nationalNumber', 'extension', 'areaCode', 'subscriberNumber', 'units', 'cents']
    for (const part of parts)
      expect(messages(PdfBindingsSchema.safeParse({ f1: { path: 'fields.x', part } })), part).toEqual([])
    expect(PdfBindingsSchema.safeParse({ f1: { path: 'fields.dob', part: 'year' } }).success).toBe(false)
    expect(PdfBindingsSchema.safeParse({ f1: { path: 'fields.dob', part: 'month' } }).success).toBe(false)
    expect(PdfBindingsSchema.safeParse({ f1: { path: 'fields.dob', part: 'day' } }).success).toBe(false)
    expect(PdfBindingsSchema.safeParse({ f1: { path: 'fields.dob', part: 'week' } }).success).toBe(false)
    expect(PdfBindingsSchema.safeParse({ f1: { path: 'fields.dob', part: 'Units' } }).success).toBe(false)
  })

  it('takes a template with a format, in place of a path', () => {
    const bindings = {
      f1: { template: '{{fields.city}}, {{fields.state}} {{fields.zip}}' },
      f2: { template: '{{fields.dob}}\n{{fields.name}}', format: dateFormat },
    }
    const result = PdfBindingsSchema.safeParse(bindings)
    expect(messages(result)).toEqual([])
    expect(result.data).toEqual(bindings)
    expect(PdfBindingObjectSchema.safeParse(bindings.f2).success).toBe(true)
    expect(PdfBindingObjectSchema.safeParse({ path: 'fields.phone', part: 'areaCode' }).success).toBe(true)
  })

  it('refuses a template that is empty or longer than 2000 characters', () => {
    expect(PdfBindingsSchema.safeParse({ f1: { template: '' } }).success).toBe(false)
    expect(PdfBindingsSchema.safeParse({ f1: { template: 'x'.repeat(2000) } }).success).toBe(true)
    expect(messages(PdfBindingsSchema.safeParse({ f1: { template: 'x'.repeat(2001) } })).join('\n')).toContain(
      'template',
    )
  })

  it('refuses a binding object with both a path and a template, or with neither, naming the rule', () => {
    for (const binding of [{ path: 'fields.city', template: '{{fields.city}}' }, { format: dateFormat }, {}]) {
      expect(messages(PdfBindingsSchema.safeParse({ f1: binding })), JSON.stringify(binding)).toEqual([
        `f1: ${PDF_BINDING_OBJECT_RULE}`,
      ])
      expect(messages(PdfBindingObjectSchema.safeParse(binding)), JSON.stringify(binding)).toEqual([
        `: ${PDF_BINDING_OBJECT_RULE}`,
      ])
    }
    expect(
      messages(
        PdfBindingsSchema.safeParse({ f1: { path: 'fields.city', template: '{{fields.city}}', part: 'areaCode' } }),
      ),
    ).toEqual([`f1: ${PDF_BINDING_OBJECT_RULE}`])
  })

  it('refuses a part on a template, naming the placeholder form', () => {
    expect(messages(PdfBindingsSchema.safeParse({ f1: { template: '{{fields.phone}}', part: 'areaCode' } }))).toEqual([
      `f1: ${PDF_BINDING_TEMPLATE_PART_RULE}`,
    ])
  })

  it('names what is wrong inside a binding object', () => {
    expect(
      messages(PdfBindingsSchema.safeParse({ f1: { template: '{{fields.dob}}', digits: 4 } })).join('\n'),
    ).toContain('digits')
    expect(
      messages(
        PdfBindingsSchema.safeParse({
          f1: { template: '{{fields.dob}}', format: { date: { pattern: 'dd.mm.yyyy' } } },
        }),
      ).join('\n'),
    ).toContain('format.date.pattern')
    expect(messages(PdfBindingsSchema.safeParse({ f1: 7 }))).toEqual([
      'f1: A binding is a path string or a binding object',
    ])
    expect(messages(PdfBindingsSchema.safeParse({ f1: '' })).join('\n')).toContain('>=1 characters')
  })

  it('is refused on a layer that is not a PDF, as any binding is', () => {
    const result = LayerSchema.safeParse({
      kind: 'file',
      mimeType: 'text/markdown',
      path: 'n.md',
      bindings: { f1: { path: 'fields.dob' } },
    })
    expect(result.success).toBe(false)
  })

  it('accepts valid continuesIn on path and template bindings and rejects empty, blank, or duplicate targets', () => {
    expect(PdfBindingsSchema.safeParse({ f1: { path: 'fields.note', continuesIn: ['f2', 'f3'] } }).success).toBe(true)
    expect(
      PdfBindingsSchema.safeParse({ f1: { template: '{{fields.a}} {{fields.b}}', continuesIn: ['f2'] } }).success,
    ).toBe(true)
    expect(PdfBindingsSchema.safeParse({ f1: { path: 'fields.note', continuesIn: [] } }).success).toBe(false)
    expect(PdfBindingsSchema.safeParse({ f1: { path: 'fields.note', continuesIn: [''] } }).success).toBe(false)
    expect(PdfBindingsSchema.safeParse({ f1: { path: 'fields.note', continuesIn: ['f2', 'f2'] } }).success).toBe(false)
    expect(PdfBindingsSchema.safeParse({ f1: { template: '{{fields.a}}', continuesIn: ['f2', 'f2'] } }).success).toBe(
      false,
    )

    const jsonSchema = z.toJSONSchema(PdfPathBindingSchema) as {
      properties?: { continuesIn?: { uniqueItems?: boolean } }
    }
    expect(jsonSchema.properties?.continuesIn?.uniqueItems).toBe(true)
  })
})

describe("a registry layer's format", () => {
  it('is kept on a registry inline layer of a printing type, and refused on one that prints nothing', () => {
    const inline = { kind: 'inline', mimeType: 'text/markdown', text: '{{fields.dob}}', format: dateFormat }
    expect(RegistryInlineLayerSchema.safeParse(inline).data).toMatchObject({ format: dateFormat })
    expect(RegistryLayerSchema.safeParse(inline).data).toMatchObject({ format: dateFormat })
    expect(messages(RegistryLayerSchema.safeParse({ ...inline, mimeType: 'application/json' }))).toContain(
      `format: ${LAYER_FORMAT_RULE}`,
    )
  })

  it('is kept on a registry DOCX file layer', () => {
    const layer = {
      kind: 'file',
      mimeType: DOCX_MIME_TYPE,
      path: 'n.docx',
      url: 'https://registry.example.com/n.docx',
      format: dateFormat,
    }
    expect(messages(RegistryLayerSchema.safeParse(layer))).toEqual([])
  })
})

describe('the MIME rules in the published JSON Schema', () => {
  it('states the format rule once, as the grouped pattern of its MIME list', () => {
    for (const schema of [LayerSchema, RegistryLayerSchema]) {
      const { pattern, rule } = jsonRule(schema, 'format')
      expect(pattern).toBe(mimeTypesPattern(FORMAT_LAYER_MIME_TYPES))
      expect(pattern.startsWith('^(?:')).toBe(true)
      for (const mimeType of FORMAT_LAYER_MIME_TYPES) {
        expect(rule.test(mimeType)).toBe(true)
        expect(rule.test(mimeType.toUpperCase())).toBe(true)
      }
      expect(rule.test('APPLICATION/PDF')).toBe(true)
      expect(rule.test('application/json')).toBe(false)
      expect(rule.test('text/markdownx')).toBe(false)
      expect(rule.test(DOCX_MIME_TYPE.replace(/\./g, 'x'))).toBe(false)
    }
  })

  it('keeps the ungrouped one-type pattern for the PDF-only keys', () => {
    for (const key of ['font', 'bindings', 'bindingsFrom'] as const) {
      const { pattern, rule } = jsonRule(LayerSchema, key)
      expect(LAYER_KEY_MIME_TYPES[key]).toEqual(['application/pdf'])
      expect(pattern).toBe(`^${caseInsensitiveAlternative('application/pdf')}$`)
      expect(rule.test('Application/PDF')).toBe(true)
      expect(rule.test('text/markdown')).toBe(false)
    }
  })

  it("writes each alternative case-insensitively and escapes the DOCX type's dots", () => {
    expect(caseInsensitiveAlternative('text/x.y')).toBe('[tT][eE][xX][tT]/[xX]\\.[yY]')
    expect(mimeTypesPattern(['a/b'])).toBe('^[aA]/[bB]$')
    expect(mimeTypesPattern(['a/b', 'c/d'])).toBe('^(?:[aA]/[bB]|[cC]/[dD])$')
  })

  it('states a binding value as a path string, a path object, or a template object', () => {
    const json = z.toJSONSchema(PdfBindingsSchema, { target: 'draft-2020-12' }) as unknown as {
      additionalProperties: {
        anyOf: Array<{
          type?: string
          description?: string
          required?: string[]
          properties?: Record<string, unknown>
          additionalProperties?: boolean
        }>
      }
    }
    const [text, path, template] = json.additionalProperties.anyOf
    expect(json.additionalProperties.anyOf).toHaveLength(3)
    expect(text).toEqual({
      type: 'string',
      minLength: 1,
      maxLength: 500,
      description: 'Asterdoc path whose value fills the field (e.g., fields.name, parties.buyer.name)',
    })
    expect(path).toMatchObject({ type: 'object', required: ['path'], additionalProperties: false })
    expect(path!.properties).toMatchObject({ template: { not: {} } })
    expect(Object.keys(path!.properties!)).toEqual(['path', 'format', 'part', 'font', 'continuesIn', 'template'])
    expect(template).toMatchObject({ type: 'object', required: ['template'], additionalProperties: false })
    expect(template!.properties).toMatchObject({ path: { not: {} }, part: { not: {} } })
    expect(Object.keys(template!.properties!)).toEqual(['template', 'format', 'font', 'continuesIn', 'path', 'part'])
  })

  it('exports the date pattern regex and century bounds in Draft 2020-12 JSON Schema', () => {
    const json = z.toJSONSchema(FormatSchema, { target: 'draft-2020-12' }) as unknown as {
      properties?: {
        date?: {
          properties?: {
            pattern?: { type?: string; minLength?: number; maxLength?: number; pattern?: string }
            century?: { type?: string; minimum?: number; maximum?: number; multipleOf?: number }
          }
        }
      }
    }
    expect(json.properties?.date?.properties?.pattern).toMatchObject({
      type: 'string',
      minLength: 1,
      maxLength: 32,
      pattern: DATE_PATTERN_REGEX.source,
    })
    expect(json.properties?.date?.properties?.century).toMatchObject({
      type: 'integer',
      minimum: 0,
      maximum: 9900,
      multipleOf: 100,
    })
    const exported = new RegExp(json.properties!.date!.properties!.pattern!.pattern!)
    expect(exported.test('MMMM D')).toBe(true)
    expect(exported.test('YY')).toBe(true)
    expect(exported.test('MMDDYYYY')).toBe(true)
    expect(exported.test('MD')).toBe(false)
    expect(exported.test('YYYY-YYYY')).toBe(false)
  })
})
