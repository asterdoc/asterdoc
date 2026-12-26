import { zipSync } from 'fflate'
import { describe, expect, test } from 'vitest'
import { createMemoryResolver } from '@asterdoc/resolvers/memory'
import { validate, validateLayers } from '@/index'
import { acroFormPdf } from './fixtures/text-fields-pdf'

const encoder = new TextEncoder()
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const emptyResolver = createMemoryResolver({ contents: {} })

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

const formWith = (extra: Record<string, unknown>) => ({
  kind: 'form' as const,
  name: 'address-check',
  version: '1.0.0',
  title: 'Address Check',
  fields: {
    addr: { type: 'address' as const, label: 'Address' },
  },
  ...extra,
})

describe('uncoded address country and region literal comparison warnings', () => {
  test.each([
    ["fields.addr.country == 'US'", 'fields.addr.country'],
    ["fields.addr.country == 'United States'", 'fields.addr.country'],
    ["fields.addr.country != 'US'", 'fields.addr.country'],
    ["fields.addr.country in ['US', 'CA']", 'fields.addr.country'],
    ["fields.addr.country not in ['US', 'CA']", 'fields.addr.country'],
    ["'US' == fields.addr.country", 'fields.addr.country'],
    ["'US' != fields.addr.country", 'fields.addr.country'],
    ["fields.addr.region == 'TX'", 'fields.addr.region'],
    ["fields.addr.region == '13'", 'fields.addr.region'],
    ["fields.addr.region in ['TX', 'CA']", 'fields.addr.region'],
    ["fields.addr.region not in ['TX', 'CA']", 'fields.addr.region'],
  ])('warns on %s while keeping validation valid, even with no layers', async (expr, member) => {
    const artifact = formWith({
      rules: { check: { expr, message: 'Check address' } },
    })

    expect(validate(artifact).issues).toBeUndefined()

    const result = await validateLayers(artifact, { resolver: emptyResolver })
    expect(result.issues).toBeUndefined()
    expect('value' in result).toBe(true)
    expect(result.warnings).toEqual([
      {
        message: expect.stringContaining(member),
        path: ['rules', 'check', 'expr'],
        severity: 'warning',
        code: 'address-code-comparison',
      },
    ])
    expect(result.warnings?.[0]?.message).toContain('codes: true')
    expect(result.warnings?.[0]?.message).toContain('Set "codes": true on "fields.addr"')
  })

  test.each([
    "fields.addr.country == ''",
    "fields.addr.country != ''",
    'fields.addr.country == null',
    'isEmpty(fields.addr.country)',
    "'US' in fields.addr.country",
    "fields.addr.country in ['']",
    'fields.addr.country == fields.other.country',
    "fields.addr.line1 == '123 Main St'",
    "fields.addr.postalCode == '10001'",
  ])('emits no warning for %s', async (expr) => {
    const artifact = formWith({
      fields: {
        addr: { type: 'address', label: 'Address' },
        other: { type: 'address', label: 'Other address' },
      },
      rules: { check: { expr, message: 'Check address' } },
    })
    const result = await validateLayers(artifact, { resolver: emptyResolver })
    expect(result.issues).toBeUndefined()
    expect(result.warnings).toBeUndefined()
  })

  test('skips standalone country, region, arbitrary text fields, and computed address defs', async () => {
    const artifact = {
      kind: 'form' as const,
      name: 'non-address-comparisons',
      version: '1.0.0',
      title: 'Non-address comparisons',
      fields: {
        birthCountry: { type: 'country' as const, label: 'Country' },
        state: { type: 'region' as const, label: 'State', country: 'US' },
        country: { type: 'text' as const, label: 'Text named country' },
        group: {
          type: 'fieldset' as const,
          label: 'Group',
          fields: {
            country: { type: 'text' as const, label: 'Nested text country' },
            region: { type: 'text' as const, label: 'Nested text region' },
          },
        },
      },
      defs: {
        computedAddr: {
          type: 'address' as const,
          value: {
            line1: "'1 Main St'",
            locality: "'Austin'",
            region: "'TX'",
            country: "'US'",
          },
        },
      },
      rules: {
        c1: { expr: "fields.birthCountry == 'US'", message: 'c1' },
        c2: { expr: "fields.state == 'US-TX'", message: 'c2' },
        c3: { expr: "fields.country == 'US'", message: 'c3' },
        c4: { expr: "fields.group.country == 'US' and fields.group.region == 'TX'", message: 'c4' },
        c5: { expr: "computedAddr.country == 'US' and computedAddr.region == 'TX'", message: 'c5' },
      },
    }

    const result = await validateLayers(artifact, { resolver: emptyResolver })
    expect(result.issues).toBeUndefined()
    expect(result.warnings).toBeUndefined()
  })

  test('warns across defs (scalar and structured), rules, field conditions, nested fieldsets, list scopes, annexes, parties, and templates', async () => {
    const resolver = createMemoryResolver({
      contents: {
        'letter.md':
          "{{#if fields.addr.country == 'US'}}Domestic{{/if}}\n{{#each fields.people}}{{#if item.addr.country == 'CA'}}Canada{{/if}}{{/each}}",
        'letter.docx': docx([
          '{{FOR p IN fields.people}}',
          "{{IF p.addr.region == 'TX'}}Texas{{END-IF}}",
          '{{END-FOR p}}',
        ]),
        'form.pdf': acroFormPdf([{ name: 'CountryLabel', width: 120, height: 18 }]),
      },
    })

    const artifact = {
      kind: 'form' as const,
      name: 'all-sites',
      version: '1.0.0',
      title: 'All expression sites',
      defs: {
        isUs: { type: 'boolean' as const, value: "fields.addr.country == 'US'" },
        fee: {
          type: 'money' as const,
          value: {
            amount: "fields.applicant.home.country == 'US' ? 10 : 20",
            currency: "'USD'",
          },
        },
      },
      fields: {
        addr: { type: 'address' as const, label: 'Address' },
        applicant: {
          type: 'fieldset' as const,
          label: 'Applicant',
          fields: {
            home: { type: 'address' as const, label: 'Home' },
            taxId: { type: 'text' as const, label: 'Tax ID', required: "fields.applicant.home.country == 'US'" },
          },
        },
        ssn: { type: 'text' as const, label: 'SSN', visible: "fields.addr.country == 'US'" },
        people: {
          type: 'list' as const,
          label: 'People',
          item: {
            type: 'fieldset' as const,
            fields: {
              addr: { type: 'address' as const, label: 'Person address' },
              tin: { type: 'text' as const, label: 'TIN', required: "item.addr.country == 'US'" },
              jobs: {
                type: 'list' as const,
                label: 'Jobs',
                item: {
                  type: 'fieldset' as const,
                  fields: {
                    workAddr: { type: 'address' as const, label: 'Work address' },
                    visa: {
                      type: 'text' as const,
                      label: 'Visa',
                      visible: "parent.addr.country == 'US' and item.workAddr.region == 'CA'",
                    },
                  },
                },
              },
            },
          },
        },
        addresses: {
          type: 'list' as const,
          label: 'Addresses',
          item: { type: 'address' as const, label: 'Address', required: "item.country == 'US'" },
        },
      },
      rules: {
        anyUs: { expr: "count(fields.addresses, fields.addresses.country == 'US') > 0", message: 'Needs US address' },
        firstUs: { expr: "fields.addresses[0].country == 'US'", message: 'First address US' },
      },
      annexes: {
        w9: { title: 'W-9', required: "fields.addr.country == 'US'" },
      },
      parties: {
        buyer: {
          label: 'Buyer',
          required: "fields.addr.country == 'US'",
          payment: {
            amount: {
              type: 'money' as const,
              value: {
                amount: "fields.addr.region == 'TX' ? 5 : 10",
                currency: "'USD'",
              },
            },
          },
        },
      },
      layers: {
        inlineSummary: {
          kind: 'inline' as const,
          mimeType: 'text/markdown',
          text: "{{#if fields.addr.country == 'US'}}US{{/if}}",
        },
        fileLetter: {
          kind: 'file' as const,
          mimeType: 'text/markdown',
          path: 'letter.md',
        },
        docxLetter: {
          kind: 'file' as const,
          mimeType: DOCX,
          path: 'letter.docx',
        },
        pdfForm: {
          kind: 'file' as const,
          mimeType: 'application/pdf',
          path: 'form.pdf',
          bindings: {
            CountryLabel: { template: "{{#if fields.addr.country == 'US'}}US{{else}}Other{{/if}}" },
          },
        },
      },
    }

    const result = await validateLayers(artifact, { resolver })
    expect(result.issues).toBeUndefined()
    const warnings = result.warnings ?? []
    expect(warnings.every((warning) => warning.code === 'address-code-comparison')).toBe(true)

    const paths = warnings.map((warning) => warning.path?.join('.'))
    expect(paths).toEqual(
      expect.arrayContaining([
        'defs.isUs.value',
        'defs.fee.value.amount',
        'fields.applicant.fields.taxId.required',
        'fields.ssn.visible',
        'fields.people.item.fields.tin.required',
        'fields.people.item.fields.jobs.item.fields.visa.visible',
        'fields.addresses.item.required',
        'rules.anyUs.expr',
        'rules.firstUs.expr',
        'annexes.w9.required',
        'parties.buyer.required',
        'parties.buyer.payment.amount.value.amount',
        'layers.inlineSummary.text',
        'layers.fileLetter',
        'layers.docxLetter',
        'layers.pdfForm.bindings.CountryLabel',
      ]),
    )
    expect(paths.filter((path) => path === 'fields.people.item.fields.jobs.item.fields.visa.visible')).toHaveLength(2)
    expect(paths.filter((path) => path === 'layers.fileLetter')).toHaveLength(2)
  })

  test('deduplicates warnings per expression JSON path and address field member', async () => {
    const artifact = formWith({
      rules: {
        sameMemberTwice: {
          expr: "fields.addr.country == 'US' or fields.addr.country == 'United States'",
          message: 'US only',
        },
        twoMembers: {
          expr: "fields.addr.country == 'US' and fields.addr.region == 'TX'",
          message: 'TX only',
        },
      },
    })

    const result = await validateLayers(artifact, { resolver: emptyResolver })
    expect(result.issues).toBeUndefined()
    expect(result.warnings).toHaveLength(3)
    expect(result.warnings?.filter((warning) => warning.path?.join('.') === 'rules.sameMemberTwice.expr')).toHaveLength(
      1,
    )
    expect(result.warnings?.filter((warning) => warning.path?.join('.') === 'rules.twoMembers.expr')).toHaveLength(2)
  })

  test('prefixes warnings for an inline form inside a bundle', async () => {
    const bundle = {
      kind: 'bundle' as const,
      name: 'packet',
      version: '1.0.0',
      contents: [
        {
          type: 'inline' as const,
          key: 'main',
          artifact: formWith({
            rules: { check: { expr: "fields.addr.country == 'US'", message: 'US' } },
          }),
        },
      ],
    }

    const result = await validateLayers(bundle, { resolver: emptyResolver })
    expect(result.issues).toBeUndefined()
    expect(result.warnings).toEqual([
      expect.objectContaining({
        code: 'address-code-comparison',
        path: ['contents', 0, 'artifact', 'rules', 'check', 'expr'],
      }),
    ])
  })
})

describe('ISO country options type-checking on country fields and coded addresses', () => {
  test('accepts ISO alpha-2 country codes on coded address and standalone country fields without warnings', async () => {
    const artifact = {
      kind: 'form' as const,
      name: 'coded-places',
      version: '1.0.0',
      title: 'Coded Places',
      fields: {
        birthCountry: { type: 'country' as const, label: 'Country' },
        home: { type: 'address' as const, label: 'Home', codes: true },
        homes: {
          type: 'list' as const,
          label: 'Homes',
          item: { type: 'address' as const, label: 'Home', codes: true, required: "item.country == 'US'" },
        },
      },
      rules: {
        r1: { expr: "fields.birthCountry == 'US'", message: 'r1' },
        r2: { expr: "fields.birthCountry in ['US', 'CA', 'XK']", message: 'r2' },
        r3: { expr: "fields.home.country == 'US'", message: 'r3' },
        r4: { expr: "fields.home.country in ['US', 'GB']", message: 'r4' },
        r5: { expr: "fields.home.region == 'TX'", message: 'r5' },
        r6: { expr: "count(fields.homes, fields.homes.country == 'CA') > 0", message: 'r6' },
      },
    }

    expect(validate(artifact).issues).toBeUndefined()
    const layers = await validateLayers(artifact, { resolver: emptyResolver })
    expect(layers.issues).toBeUndefined()
    expect(layers.warnings).toBeUndefined()
  })

  test.each([
    ["fields.home.country == 'United States'", "'United States' is not an option of fields.home.country"],
    ["fields.home.country == 'USA'", "'USA' is not an option of fields.home.country"],
    ["fields.home.country in ['US', 'Canada']", "'Canada' is not an option of fields.home.country"],
    ["fields.birthCountry == 'United States'", "'United States' is not an option of fields.birthCountry"],
    ["fields.birthCountry == 'USA'", "'USA' is not an option of fields.birthCountry"],
    ["fields.birthCountry in ['US', 'United Kingdom']", "'United Kingdom' is not an option of fields.birthCountry"],
  ])('rejects non-ISO country literal comparison %s', (expr, expectedMessage) => {
    const artifact = {
      kind: 'form' as const,
      name: 'bad-country-literal',
      version: '1.0.0',
      title: 'Bad Country Literal',
      fields: {
        birthCountry: { type: 'country' as const, label: 'Country' },
        home: { type: 'address' as const, label: 'Home', codes: true },
      },
      rules: {
        check: { expr, message: 'Bad comparison' },
      },
    }

    const result = validate(artifact)
    expect(result.issues).toEqual([
      expect.objectContaining({
        path: ['rules', 'check', 'expr'],
        message: expect.stringContaining(expectedMessage),
      }),
    ])
  })

  test('rejects non-ISO country literal on a coded address inside a list row scope, aggregate, and template', () => {
    const artifact = {
      kind: 'form' as const,
      name: 'list-coded-address',
      version: '1.0.0',
      title: 'List Coded Address',
      fields: {
        birthCountry: { type: 'country' as const, label: 'Birth Country' },
        homes: {
          type: 'list' as const,
          label: 'Homes',
          item: {
            type: 'address' as const,
            label: 'Home',
            codes: true,
            visible: "item.country == 'United States'",
          },
        },
      },
      rules: {
        badAggregate: {
          expr: "count(fields.homes, fields.homes.country == 'Canada') > 0",
          message: 'Bad aggregate',
        },
      },
      layers: {
        summary: {
          kind: 'inline' as const,
          mimeType: 'text/markdown',
          text: "{{#if fields.birthCountry == 'United States'}}US{{/if}}",
        },
      },
    }

    const result = validate(artifact)
    expect(result.issues).toEqual([
      expect.objectContaining({
        path: ['fields', 'homes', 'item', 'visible'],
        message: expect.stringContaining("'United States' is not an option of item.country"),
      }),
      expect.objectContaining({
        path: ['rules', 'badAggregate', 'expr'],
        message: expect.stringContaining("'Canada' is not an option of fields.homes.country"),
      }),
      expect.objectContaining({
        path: ['layers', 'summary', 'text'],
        message: expect.stringContaining("'United States' is not an option of fields.birthCountry"),
      }),
    ])
  })
})
