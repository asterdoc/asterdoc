import { describe, expect, it, test } from 'vitest'
import { ASTERDOC_SCHEMA_URL, SCHEMA_VERSION, SCHEMA_VERSIONS, schemaVersionUrl } from '@asterdoc/schemas'
import { MIGRATION_STEPS, SchemaMigrationError, migrateArtifact } from '@/migration'
import { validate } from '@/validation/artifact'

describe('the published migration steps', () => {
  test('a step leads from every published version to the next, in order', () => {
    const pairs = SCHEMA_VERSIONS.slice(1).map((to, index) => `${SCHEMA_VERSIONS[index]}->${to}`)
    expect(MIGRATION_STEPS.map((step) => `${step.from}->${step.to}`)).toEqual(pairs)
  })

  test('an artifact of every published version reaches the current one', () => {
    for (const version of SCHEMA_VERSIONS) {
      const result = migrateArtifact({ $schema: schemaVersionUrl(version), kind: 'document', name: 'notice' })
      if (version === SCHEMA_VERSION) expect(result.status).toBe('current')
      else
        expect(result).toMatchObject({
          status: 'migrated',
          from: version,
          to: SCHEMA_VERSION,
          artifact: { $schema: ASTERDOC_SCHEMA_URL },
        })
    }
  })
})

describe('the 2026-10-28 to 2026-11-06 step', () => {
  const form = {
    $schema: schemaVersionUrl('2026-10-28'),
    kind: 'form',
    name: 'lease',
    version: '1.0.0',
    title: 'Lease',
    fields: { signed: { type: 'date', label: 'Signed on' } },
    defaultLayer: 'pdf',
    layers: { pdf: { kind: 'file', mimeType: 'application/pdf', path: './lease.pdf' } },
  }

  test('changes only $schema on a form with fields and a PDF layer', () => {
    const result = migrateArtifact(form)

    expect(result.status).toBe('migrated')
    if (result.status !== 'migrated') return
    expect(result.from).toBe('2026-10-28')
    expect(result.to).toBe(SCHEMA_VERSION)
    const { $schema, ...rest } = result.artifact
    const { $schema: _old, ...before } = form
    expect($schema).toBe(ASTERDOC_SCHEMA_URL)
    expect(rest).toEqual(before)
  })

  test('leaves its input unchanged', () => {
    const input = structuredClone(form)
    migrateArtifact(input)
    expect(input).toEqual(form)
  })
})

describe('the 2026-11-10 to 2026-11-12 step', () => {
  const form = (bindings: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    $schema: schemaVersionUrl('2026-11-10'),
    kind: 'form',
    name: 'lease',
    version: '1.0.0',
    title: 'Lease',
    fields: {
      tenant: { type: 'text', label: 'Tenant' },
      signed: { type: 'date', label: 'Signed on' },
      home: { type: 'address', label: 'Home' },
      rows: {
        type: 'list',
        label: 'Rows',
        maxItems: 2,
        item: { type: 'fieldset', label: 'Row', fields: { name: { type: 'text', label: 'Name' } } },
      },
    },
    defs: { total: { type: 'number', value: '1 + 1' } },
    parties: { owner: { label: 'Owner', partyType: 'person' } },
    defaultLayer: 'pdf',
    layers: { pdf: { kind: 'file', mimeType: 'application/pdf', path: './lease.pdf', bindings } },
    ...extra,
  })

  const upgraded = (bindings: Record<string, unknown>): Record<string, unknown> => {
    const result = migrateArtifact(form(bindings))
    if (result.status !== 'migrated') throw new Error(`Expected a migration, got ${result.status}`)
    expect(result.from).toBe('2026-11-10')
    expect(result.artifact.$schema).toBe(ASTERDOC_SCHEMA_URL)
    return (result.artifact.layers as { pdf: { bindings: Record<string, unknown> } }).pdf.bindings
  }

  const refusal = (bindings: Record<string, unknown>): string => {
    try {
      migrateArtifact(form(bindings))
    } catch (error) {
      if (error instanceof SchemaMigrationError) {
        expect(error.code).toBe('unconvertible-value')
        return error.message
      }
      throw error
    }
    throw new Error('Expected the migration to refuse the artifact')
  }

  test('turns a comma-joined string binding into the template that prints the same text', () => {
    expect(upgraded({ name: 'home.locality, home.region,home.postalCode' })).toEqual({
      name: {
        template:
          '{{fields.home.locality}}' +
          '{{#if isNotEmpty(fields.home.region)}}{{#if isNotEmpty(fields.home.locality)}}, {{/if}}{{fields.home.region}}{{/if}}' +
          '{{#if isNotEmpty(fields.home.postalCode)}}{{#if isNotEmpty(fields.home.locality) or isNotEmpty(fields.home.region)}}, {{/if}}{{fields.home.postalCode}}{{/if}}',
      },
    })
  })

  test('keeps the format of a joined binding object', () => {
    expect(upgraded({ name: { path: 'tenant, signed', format: { date: { pattern: 'MM/DD/YYYY' } } } })).toEqual({
      name: {
        template:
          '{{fields.tenant}}{{#if isNotEmpty(fields.signed)}}{{#if isNotEmpty(fields.tenant)}}, {{/if}}{{fields.signed}}{{/if}}',
        format: { date: { pattern: 'MM/DD/YYYY' } },
      },
    })
  })

  test('writes each path from its root: a field, a list row, a party, a computed value', () => {
    const { name } = upgraded({ name: 'fields.tenant, rows.0.name, rows[1].name, parties.owner.name, defs.total' }) as {
      name: { template: string }
    }
    expect(name.template.startsWith('{{fields.tenant}}{{#if isNotEmpty(fields.rows[0].name)}}')).toBe(true)
    expect(name.template).toContain('{{fields.rows[1].name}}')
    expect(name.template).toContain('{{parties.owner.name}}')
    expect(name.template.endsWith('{{total}}{{/if}}')).toBe(true)
  })

  test('leaves every other binding as it is', () => {
    const bindings = {
      a: 'tenant',
      b: 'fields.signed',
      c: 'tenant:2',
      d: { path: 'signed', format: { date: { pattern: 'MM/DD/YYYY' } } },
    }
    expect(upgraded(bindings)).toEqual(bindings)
  })

  test('converts the bindings of every layer, and leaves a layer without bindings alone', () => {
    const result = migrateArtifact(
      form(
        { name: 'tenant, signed' },
        {
          layers: {
            pdf: {
              kind: 'file',
              mimeType: 'application/pdf',
              path: './lease.pdf',
              bindings: { name: 'tenant, signed' },
            },
            copy: {
              kind: 'file',
              mimeType: 'application/pdf',
              path: './copy.pdf',
              bindings: { name: 'signed, tenant' },
            },
            reuse: { kind: 'file', mimeType: 'application/pdf', path: './reuse.pdf', bindingsFrom: 'pdf' },
            summary: {
              kind: 'inline',
              mimeType: 'text/markdown',
              text: 'Tenant {{fields.tenant}}, signed {{fields.signed}}.',
            },
          },
        },
      ),
    )
    if (result.status !== 'migrated') throw new Error('Expected a migration')
    const layers = result.artifact.layers as Record<
      string,
      { bindings?: Record<string, { template: string }>; bindingsFrom?: string; text?: string }
    >
    expect(layers.pdf!.bindings!.name!.template.startsWith('{{fields.tenant}}')).toBe(true)
    expect(layers.copy!.bindings!.name!.template.startsWith('{{fields.signed}}')).toBe(true)
    expect(layers.reuse).toEqual({
      kind: 'file',
      mimeType: 'application/pdf',
      path: './reuse.pdf',
      bindingsFrom: 'pdf',
    })
    expect(layers.summary!.text).toBe('Tenant {{fields.tenant}}, signed {{fields.signed}}.')
  })

  test('converts a form inside a bundle', () => {
    const result = migrateArtifact({
      $schema: schemaVersionUrl('2026-11-10'),
      kind: 'bundle',
      name: 'packet',
      version: '1.0.0',
      title: 'Packet',
      contents: [
        { type: 'inline', key: 'lease', artifact: { ...form({ name: 'tenant, signed' }), $schema: undefined } },
      ],
    })
    if (result.status !== 'migrated') throw new Error('Expected a migration')
    const [item] = result.artifact.contents as [
      { artifact: { layers: { pdf: { bindings: { name: { template: string } } } } } },
    ]
    expect(item.artifact.layers.pdf.bindings.name.template).toContain('{{fields.tenant}}')
  })

  test('gives a result the current schema and binding checks accept', () => {
    const result = migrateArtifact(
      form({
        name: 'tenant, signed, home.locality',
        other: { path: 'parties.owner.name, defs.total', format: { case: 'upper' } },
      }),
    )
    expect(result.status).toBe('migrated')
    expect(validate(result.artifact).issues).toBeUndefined()
  })

  test('refuses a joined binding that names a part, an empty path, or a qualifier', () => {
    expect(refusal({ name: { path: 'signed, tenant', part: 'year' } })).toContain(
      'Cannot convert layers.pdf.bindings.name = {"path":"signed, tenant","part":"year"}: a joined binding prints whole values, so it takes no part',
    )
    expect(refusal({ name: 'tenant,,signed' })).toContain(
      'Cannot convert layers.pdf.bindings.name = "tenant,,signed": Binding "tenant,,signed" has an empty path.',
    )
    expect(refusal({ name: 'tenant:1, signed' })).toContain('qualifies a part of a joined binding')
  })

  test('refuses a join whose template would be longer than the schema takes', () => {
    const many = Array.from({ length: 12 }, () => 'home.postalCode').join(', ')
    expect(refusal({ name: many })).toContain(
      'the template that prints the same text is longer than 2000 characters; write the binding as a template.',
    )
  })

  test('leaves its input unchanged', () => {
    const input = form({ name: 'tenant, signed' })
    const before = structuredClone(input)
    migrateArtifact(input)
    expect(input).toEqual(before)
  })
})

describe('the 2026-11-12 to 2026-11-17 step', () => {
  const form = (phone: Record<string, unknown>) => ({
    $schema: schemaVersionUrl('2026-11-12'),
    kind: 'form',
    name: 'contact',
    version: '1.0.0',
    title: 'Contact',
    fields: { phone },
    defaultLayer: 'pdf',
    layers: {
      pdf: {
        kind: 'file',
        mimeType: 'application/pdf',
        path: './contact.pdf',
        bindings: { area: { path: 'phone', part: 'areaCode' } },
      },
    },
  })

  test('adds nothing: a phone that states its countryCode migrates with only $schema changed', () => {
    const input = form({ type: 'phone', countryCode: '1' })
    const result = migrateArtifact(input)
    expect(result.status).toBe('migrated')
    if (result.status !== 'migrated') return
    const { $schema, ...rest } = result.artifact
    const { $schema: _old, ...before } = input
    expect($schema).toBe(ASTERDOC_SCHEMA_URL)
    expect(rest).toEqual(before)
  })

  test('refuses to migrate an area code binding on a phone of every plan, naming the countryCode to add', () => {
    const error = (() => {
      try {
        migrateArtifact(form({ type: 'phone' }))
      } catch (caught) {
        return caught
      }
    })()
    expect(error).toBeInstanceOf(SchemaMigrationError)
    expect((error as Error).message).toContain(
      'layers.pdf.bindings.area: Layer "pdf", binding "area": prints phone, but the part "areaCode" exists only for +1 numbers, and fields.phone accepts numbers of every plan; give the field "countryCode": "1".',
    )
  })
})

describe('the step to 2026-11-17', () => {
  const step = MIGRATION_STEPS.find((candidate) => candidate.to === '2026-11-17')

  it('comes from 2026-11-12 and changes nothing in the artifact', () => {
    expect(step?.from).toBe('2026-11-12')
    const artifact = { kind: 'form', name: 'x', fields: {} }
    expect(step?.apply(structuredClone(artifact) as never)).toEqual(artifact)
  })

  it('names in its summary each thing the date adds: countryCode and the two standard font names', () => {
    expect(step?.summary).toContain('countryCode')
    expect(step?.summary).toContain('"Helvetica"')
    expect(step?.summary).toContain('"Courier"')
  })
})

describe('the step to 2026-11-26', () => {
  const step = MIGRATION_STEPS.find((candidate) => candidate.to === '2026-11-26')

  it('comes from 2026-11-17 and changes nothing in the artifact', () => {
    expect(step?.from).toBe('2026-11-17')
    const artifact = { kind: 'form', name: 'x', fields: { a: { type: 'text', required: 'hasOfficial' } } }
    expect(step?.apply(structuredClone(artifact) as never)).toEqual(artifact)
  })

  it('names filledBy in its summary and says that it adds none', () => {
    expect(step?.summary).toContain('filledBy')
    expect(step?.summary).toContain('Nothing is added for you')
  })
})

describe('the step to 2026-12-04', () => {
  const step = MIGRATION_STEPS.find((candidate) => candidate.to === '2026-12-04')

  it('comes from 2026-11-26 and changes nothing in the artifact', () => {
    expect(step?.from).toBe('2026-11-26')
    const artifact = {
      kind: 'form',
      name: 'x',
      fields: { phone: { type: 'phone', countryCode: '1' } },
      layers: {
        pdf: {
          kind: 'file',
          mimeType: 'application/pdf',
          path: 'x.pdf',
          format: { phone: { style: 'national', region: 'US' } },
          bindings: { nn: { path: 'phone', part: 'nationalNumber', format: { phone: { region: 'US' } } } },
        },
      },
    }
    expect(step?.apply(structuredClone(artifact) as never)).toEqual(artifact)
  })

  it('says in its summary that phone.region refuses no number and that the field alone says which numbers are allowed', () => {
    expect(step?.summary).toContain('phone.region')
    expect(step?.summary).toContain('refuses no number')
    expect(step?.summary).toContain("The field's countryCode alone says which numbers are allowed")
  })
})

describe('the step to 2026-12-22', () => {
  const step = MIGRATION_STEPS.find((candidate) => candidate.to === '2026-12-22')
  const text = { type: 'text', label: 'Name' }
  const apply = (parts: Record<string, unknown>) => step?.apply({ kind: 'form', name: 'x', ...parts } as never)

  it('comes from 2026-12-04 and changes nothing in an artifact it converts', () => {
    expect(step?.from).toBe('2026-12-04')
    const parts = {
      fields: {
        stars: { type: 'rating', max: 10 },
        rows: { type: 'list', item: { type: 'fieldset', fields: { a: text } } },
      },
      parties: { owner: { label: 'Owner' } },
      defs: { total: { type: 'number', value: '1' } },
    }
    expect(apply(structuredClone(parts))).toEqual({ kind: 'form', name: 'x', ...parts })
  })

  it.each([
    ['a field', { fields: { constructor: text } }, 'fields = "constructor"'],
    [
      'a field of a list row',
      { fields: { rows: { type: 'list', item: { type: 'fieldset', fields: { toString: text } } } } },
      'fields.rows.item.fields = "toString"',
    ],
    ['a party role', { parties: { constructor: { label: 'Builder' } } }, 'parties = "constructor"'],
    ['a definition', { defs: { valueOf: { type: 'number', value: '1' } } }, 'defs = "valueOf"'],
    ['a layer', { layers: { constructor: { kind: 'inline' } } }, 'layers = "constructor"'],
    [
      'a signature slot',
      { layers: { md: { kind: 'inline', signatures: { constructor: {} } } } },
      'layers.md.signatures = "constructor"',
    ],
    ['a bundle content key', { contents: [{ type: 'path', key: 'toString' }] }, 'contents.0.key = "toString"'],
    ['a checklist item', { items: [{ id: 'a' }, { id: '__proto__' }] }, 'items.1.id = "__proto__"'],
  ])('refuses %s with a name every object already has, and names it', (_what, parts, at) => {
    expect(() => apply(parts)).toThrow(`Cannot convert ${at}`)
  })

  it('refuses a rating no value fits under the default bounds', () => {
    expect(() => apply({ fields: { stars: { type: 'rating', min: 6 } } })).toThrow('state both min and max')
    expect(() => apply({ fields: { stars: { type: 'rating', min: 6, max: 10 } } })).not.toThrow()
  })

  const convertedRule = (expr: string, parts: Record<string, unknown> = {}) => {
    const fields = { a: text, b: text, date: text, items: { type: 'list', item: text } }
    const artifact = apply({ fields, rules: { r: { expr, message: 'm' } }, ...parts }) as unknown as {
      rules: { r: { expr: string } }
    }
    return artifact.rules.r.expr
  }

  it.each([
    ['a or b', 'fields.a or fields.b'],
    ['fields.a or b', 'fields.a or fields.b'],
    ['not (a and b) ? a : b', 'not (fields.a and fields.b) ? fields.a : fields.b'],
    ['a.amount >= b.amount', 'fields.a.amount >= fields.b.amount'],
    ['a["region"] == "b"', 'fields.a["region"] == "b"'],
    ['items[0].date != a', 'fields.items[0].date != fields.a'],
    ['sum(items.a, items.b) > 0', 'sum(fields.items.a, fields.items.b) > 0'],
    ['a in [b, "a"] and -date < 1', 'fields.a in [fields.b, "a"] and -fields.date < 1'],
    ['date(date) == "é😀 a" or a', 'date(fields.date) == "é😀 a" or fields.a'],
    ['partyCount("a") > 0 and today() > b', 'partyCount("a") > 0 and today() > fields.b'],
    ['unknown == 1', 'unknown == 1'],
    ['a ==', 'a =='],
  ])('puts fields. before each field a rule names without it: %s', (before, after) => {
    expect(convertedRule(before)).toBe(after)
    expect(convertedRule(after)).toBe(after)
  })

  it('keeps the name of a computed value, which a rule read before a field of the same name', () => {
    expect(convertedRule('a > b', { defs: { a: { type: 'number', value: '1' } } })).toBe('a > fields.b')
    expect(convertedRule('fields.a > 0 and parties.b', { fields: { a: text, fields: text, parties: text } })).toBe(
      'fields.a > 0 and parties.b',
    )
  })

  it('refuses a rule that the prefix makes too long, and names it', () => {
    const reading = (count: number) => `1 in [${Array.from({ length: count }, () => 'a').join(',')}]`
    expect(convertedRule(reading(200))).toHaveLength(reading(200).length + 200 * 'fields.'.length)
    expect(() => convertedRule(reading(300))).toThrow('Cannot convert rules.r.expr')
    expect(() => convertedRule(reading(300))).toThrow('longer than 2000 characters')
  })
})

describe('the step to 2026-12-23', () => {
  const step = MIGRATION_STEPS.find((candidate) => candidate.to === '2026-12-23')

  it('comes from 2026-12-22 and converts date parts in PDF bindings and templates to format.date.pattern', () => {
    expect(step?.from).toBe('2026-12-22')
    const migrated = migrateArtifact({
      $schema: schemaVersionUrl('2026-12-22'),
      kind: 'form',
      name: 'split-dates',
      version: '1.0.0',
      title: 'Split dates',
      fields: {
        dob: { type: 'date', label: 'DOB' },
        fee: { type: 'money', label: 'Fee', currency: 'USD', min: 0 },
      },
      layers: {
        summary: {
          kind: 'inline',
          mimeType: 'text/markdown',
          text: 'Born {{ fields.dob | part="month" }}/{{ fields.dob | part="day" }}/{{{ fields.dob | part="year", case="upper" }}}, fee {{ fields.fee | part="units" }} (literal part="year").',
        },
        pdf: {
          kind: 'file',
          mimeType: 'application/pdf',
          path: './form.pdf',
          bindings: {
            y: { path: 'dob', part: 'year' },
            m: { path: 'dob', part: 'month', format: { case: 'upper' } },
            d: { path: 'dob', part: 'day', format: { date: { pattern: 'MM/DD/YYYY' } } },
            t: { template: '{{fields.dob | part="month"}}/{{fields.dob | part="day"}}/{{fields.dob | part="year"}}' },
            u: { path: 'fee', part: 'units' },
          },
        },
      },
    })
    expect(migrated.status).toBe('migrated')
    const layers = migrated.artifact.layers as Record<string, { text?: string; bindings?: Record<string, unknown> }>
    expect(layers.summary!.text).toBe(
      'Born {{ fields.dob | date.pattern="MM" }}/{{ fields.dob | date.pattern="DD" }}/{{{ fields.dob | date.pattern="YYYY", case="upper" }}}, fee {{ fields.fee | part="units" }} (literal part="year").',
    )
    expect(layers.pdf!.bindings).toEqual({
      y: { path: 'dob', format: { date: { pattern: 'YYYY' } } },
      m: { path: 'dob', format: { case: 'upper', date: { pattern: 'MM' } } },
      d: { path: 'dob', format: { date: { pattern: 'DD' } } },
      t: {
        template:
          '{{fields.dob | date.pattern="MM"}}/{{fields.dob | date.pattern="DD"}}/{{fields.dob | date.pattern="YYYY"}}',
      },
      u: { path: 'fee', part: 'units' },
    })
  })
})
