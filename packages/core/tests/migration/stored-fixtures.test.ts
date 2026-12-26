import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { ASTERDOC_SCHEMA_URL, SCHEMA_VERSION, SCHEMA_VERSIONS, type SchemaVersion } from '@asterdoc/schemas'
import { createMemoryResolver } from '@asterdoc/resolvers/memory'
import { inspectAcroFormFields } from '@asterdoc/render/pdf'
import { SchemaVersionError, load } from '@/serialization'
import { validate } from '@/validation/artifact'
import { validateLayers } from '@/artifacts/validate-layers'
import { migrateArtifact } from '@/migration'

const here = fileURLToPath(new URL('.', import.meta.url))
const fixtures = join(here, 'fixtures')
const pdf = new Uint8Array(readFileSync(join(here, '..', 'artifacts', 'form', 'fixtures', 'one-field-form.pdf')))
const resolver = createMemoryResolver({ contents: { './lease.pdf': pdf } })

const EARLIER_VERSIONS = SCHEMA_VERSIONS.filter((version) => version !== SCHEMA_VERSION)

const stored = (version: SchemaVersion) =>
  readdirSync(join(fixtures, version))
    .filter((file) => file.endsWith('.json'))
    .sort()
    .map((file) => [file, readFileSync(join(fixtures, version, file), 'utf8')] as const)

async function versionError(run: () => unknown): Promise<SchemaVersionError> {
  try {
    await run()
  } catch (error) {
    if (error instanceof SchemaVersionError) return error
    throw error
  }
  throw new Error('Expected a SchemaVersionError')
}

describe('a stored 2026-11-10 form with a comma-joined binding', () => {
  const lease = new Map(stored('2026-11-10')).get('lease.json') as string

  test("loads with the template that prints the same text, and keeps the binding's format", async () => {
    expect(JSON.parse(lease).layers.pdf.bindings.name).toEqual({
      path: 'tenant, signed',
      format: { date: { pattern: 'MM/DD/YYYY' } },
    })
    const upgraded = (await load<'form'>(lease, { resolver })).toJSON() as unknown as {
      layers: { pdf: { bindings: Record<string, unknown> } }
    }
    expect(upgraded.layers.pdf.bindings.name).toEqual({
      template:
        '{{fields.tenant}}{{#if isNotEmpty(fields.signed)}}{{#if isNotEmpty(fields.tenant)}}, {{/if}}{{fields.signed}}{{/if}}',
      format: { date: { pattern: 'MM/DD/YYYY' } },
    })
  })

  test('prints one value alone when the other is empty, as the join did', async () => {
    const draft = (await load<'form'>(lease, { resolver })).fill({ fields: { tenant: 'Ada Lovelace' } })
    const filled = await inspectAcroFormFields((await draft.render({ layer: 'pdf' })) as Uint8Array)
    expect(filled.find((field) => field.name === 'name')?.value).toBe('Ada Lovelace')
  })

  test('passes validateLayers once upgraded', async () => {
    expect((await validateLayers(JSON.parse(lease), { resolver })).issues).toBeUndefined()
  })
})

describe('a stored 2026-11-12 form that binds the area code of a phone of every plan', () => {
  const lease = new Map(stored('2026-11-12')).get('lease.json') as string
  const withAreaCode = (phone: Record<string, unknown>) => {
    const artifact = JSON.parse(lease)
    artifact.fields.phone = phone
    artifact.layers.pdf.bindings = { name: { path: 'phone', part: 'areaCode' } }
    return artifact
  }
  const problem =
    'Layer "pdf", binding "name": prints phone, but the part "areaCode" exists only for +1 numbers, and fields.phone accepts numbers of every plan; give the field "countryCode": "1".'

  test('loads with nothing added, and validate names the field and the countryCode to add', async () => {
    const artifact = withAreaCode({ type: 'phone', label: 'Phone' })
    expect(
      (
        (await load<'form'>(JSON.stringify(artifact), { resolver })).toJSON() as unknown as {
          fields: { phone: unknown }
        }
      ).fields.phone,
    ).toEqual({ type: 'phone', label: 'Phone' })
    expect(validate(artifact).issues).toEqual([
      expect.objectContaining({ message: problem, path: ['layers', 'pdf', 'bindings', 'name'] }),
    ])
  })

  test('does not migrate, and the refusal says what to add', () => {
    expect(() => migrateArtifact(withAreaCode({ type: 'phone', label: 'Phone' }))).toThrow(problem)
  })

  test('migrates and prints the area code once the field states countryCode 1, and a +44 number is refused at fill', async () => {
    const result = migrateArtifact(withAreaCode({ type: 'phone', label: 'Phone', countryCode: '1' }))
    expect(result.status).toBe('migrated')
    const instance = await load<'form'>(JSON.stringify(result.artifact), { resolver })
    const draft = instance.fill({ fields: { tenant: 'Ada Lovelace', phone: { number: '+12125551234' } } })
    const filled = await inspectAcroFormFields((await draft.render({ layer: 'pdf' })) as Uint8Array)
    expect(filled.find((field) => field.name === 'name')?.value).toBe('212')
    const foreign = instance.safeFill({ fields: { tenant: 'Ada Lovelace', phone: { number: '+442079460958' } } })
    expect(foreign.success).toBe(false)
    expect(String((foreign as { error: Error }).error.message)).toContain(
      '+442079460958 has country calling code +44; this field takes only +1 numbers.',
    )
  })
})

describe('a stored 2026-11-26 form that prints a national number under phone.region', () => {
  const lease = new Map(stored('2026-11-26')).get('lease.json') as string
  const withRegion = (phone: Record<string, unknown>) => {
    const artifact = JSON.parse(lease)
    artifact.fields.phone = phone
    artifact.layers.pdf.bindings = {
      name: { path: 'phone', part: 'nationalNumber', format: { phone: { region: 'US' } } },
    }
    return artifact
  }
  const readBack = async (artifact: unknown, number: string) => {
    const instance = await load<'form'>(JSON.stringify(artifact), { resolver })
    const draft = instance.fill({ fields: { tenant: 'Ada Lovelace', phone: { number } } })
    const pdf = (await draft.render({ layer: 'pdf' })) as Uint8Array
    const printed = (await inspectAcroFormFields(pdf)).find((field) => field.name === 'name')?.value
    const extracted = await instance.extract(pdf)
    return {
      printed,
      phone: extracted.data.fields.phone,
      entry: extracted.report.entries.find((item) => item.path === 'phone'),
    }
  }

  test("validates, prints and reads back as before when the field's countryCode is the region's", async () => {
    const artifact = withRegion({ type: 'phone', label: 'Phone', countryCode: '1' })
    expect(validate(artifact).issues).toBeUndefined()
    expect((await validateLayers(artifact, { resolver })).issues).toBeUndefined()
    expect(migrateArtifact(artifact).status).toBe('migrated')
    expect(await readBack(artifact, '+12125551234')).toEqual({
      printed: '2125551234',
      phone: { number: '+12125551234' },
      entry: {
        path: 'phone',
        status: 'from_artifact',
        sources: [{ field: 'name', value: '2125551234' }],
        reason:
          "The PDF holds the national number only; the country calling code +1 is the field's declared countryCode.",
        lossy: false,
      },
    })
  })

  test('validates on a phone field of every plan, and reads a +1 number back marked assumed and a number of another plan not at all', async () => {
    const artifact = withRegion({ type: 'phone', label: 'Phone' })
    expect(validate(artifact).issues).toBeUndefined()
    expect(await readBack(artifact, '+12125551234')).toMatchObject({
      printed: '2125551234',
      phone: { number: '+12125551234' },
      entry: { status: 'from_artifact', lossy: true, reason: expect.stringContaining('phone.region US') },
    })
    expect(await readBack(artifact, '+256772123456')).toMatchObject({
      printed: '772123456',
      phone: undefined,
      entry: { status: 'not_recoverable' },
    })
  })
})

describe('a stored 2026-12-04 form whose names and ratings the next date reads differently', () => {
  const lease = new Map(stored('2026-12-04')).get('lease.json') as string
  const withFields = (fields: Record<string, unknown>) => {
    const artifact = JSON.parse(lease)
    Object.assign(artifact.fields, fields)
    return JSON.stringify(artifact)
  }

  test('is refused with the name to change when a field is called constructor', async () => {
    await expect(
      load<'form'>(withFields({ constructor: { type: 'text', label: 'Builder' } }), { resolver }),
    ).rejects.toThrow(/fields = "constructor".*Rename it here/)
  })

  test('takes a rating of 1 to 5 where the field states no bounds, and an address with no region where the country has none', async () => {
    const form = await load<'form'>(
      withFields({ stars: { type: 'rating', label: 'Stars' }, home: { type: 'address', label: 'Home' } }),
      { resolver },
    )
    const fill = (fields: Record<string, unknown>) =>
      form.safeFill({ fields: { tenant: 'Ada Lovelace', ...fields } } as never).success
    expect(fill({ stars: 5 })).toBe(true)
    expect(fill({ stars: 99 })).toBe(false)
    expect(fill({ home: { line1: '1 Queens Road', locality: 'Hong Kong', country: 'HK' } })).toBe(true)
    expect(fill({ home: { line1: '1 Main St', locality: 'Austin', country: 'US' } })).toBe(false)
  })
})

describe('stored artifacts from every earlier schema date', () => {
  test('every earlier published date has stored fixtures of every kind', () => {
    for (const version of EARLIER_VERSIONS) {
      expect(existsSync(join(fixtures, version)), version).toBe(true)
      const kinds = stored(version)
        .map(([, content]) => (JSON.parse(content) as { kind: string }).kind)
        .sort()
      expect(kinds, version).toEqual(['bundle', 'checklist', 'document', 'form'])
    }
  })

  describe.each(EARLIER_VERSIONS)('at %s', (version) => {
    test.each(stored(version))('%s declares its date and loads upgraded on the current SDK', async (_file, content) => {
      expect((JSON.parse(content) as { $schema: string }).$schema).toBe(`https://schema.asterdoc.com/${version}.json`)
      const instance = await load(
        content,
        (JSON.parse(content) as { kind: string }).kind === 'bundle' ? undefined : { resolver },
      )
      expect(instance.migratedFrom).toBe(version)
      expect(instance.toJSON().$schema).toBe(ASTERDOC_SCHEMA_URL)
    })

    test.each(stored(version))('%s validates on the current SDK', (_file, content) => {
      expect(validate(JSON.parse(content)).issues).toBeUndefined()
    })

    test.each(stored(version))('%s is refused with strictSchema', async (_file, content) => {
      expect(
        (
          await versionError(
            async () =>
              await load(content, {
                strictSchema: true,
                ...((JSON.parse(content) as { kind: string }).kind !== 'bundle' && { resolver }),
              }),
          )
        ).code,
      ).toBe('outdated-version')
      expect(validate(JSON.parse(content), { strictSchema: true }).issues?.[0]?.path).toEqual(['$schema'])
    })

    test.each(stored(version))('%s with a date newer than this SDK is refused', async (_file, content) => {
      const newer = content.replace(`/${version}.json`, '/2999-01-01.json')
      const error = await versionError(
        async () =>
          await load(newer, (JSON.parse(content) as { kind: string }).kind === 'bundle' ? undefined : { resolver }),
      )
      expect(error.code).toBe('newer-version')
      expect(error.message).toContain('newer than this SDK knows; update @asterdoc/core')
    })

    test('the form fills and renders its inline and PDF layers', async () => {
      const instance = await load<'form'>(new Map(stored(version)).get('lease.json') as string, { resolver })
      const draft = instance.fill({ fields: { tenant: 'Ada Lovelace', signed: '2026-03-04' } })
      expect(await draft.render()).toBe('Tenant Ada Lovelace signed on Mar 4, 2026.')
      const filled = await inspectAcroFormFields((await draft.render({ layer: 'pdf' })) as Uint8Array)
      const box = filled.find((field) => field.name === 'name')?.value
      expect(box).toBe(
        {
          '2026-10-28': 'Mar 4, 2026',
          '2026-11-06': '03/04/2026',
          '2026-11-10': 'Ada Lovelace, 03/04/2026',
          '2026-11-12': 'Ada Lovelace, signed 03/04/2026',
          '2026-11-17': 'Ada Lovelace, signed 03/04/2026',
          '2026-11-26': 'Ada Lovelace, signed 03/04/2026',
          '2026-12-04': 'Ada Lovelace, signed 03/04/2026',
          '2026-12-22': 'Ada Lovelace, signed 03/04/2026',
          '2026-12-23': 'Ada Lovelace, signed 03/04/2026',
        }[version as string],
      )
    })

    test('the document, checklist and bundle render or assemble', async () => {
      const byFile = new Map(stored(version))
      const notice = await load<'document'>(byFile.get('notice.json') as string)
      expect(await notice.prepare().render()).toContain('The office closes at noon.')
      const checklist = await load<'checklist'>(byFile.get('move-in.json') as string)
      expect(await checklist.fill({}).render()).toContain('Move-in checklist')
      const packet = await load<'bundle'>(byFile.get('move-in-packet.json') as string)
      expect(packet.migratedFrom).toBe(version)
      expect(packet.contents.map((item) => item.key)).toEqual(['notice', 'move-in'])
    })
  })
})

describe('a stored form with a rule that names its fields without the prefix', () => {
  const stored = JSON.stringify({
    $schema: 'https://schema.asterdoc.com/2026-11-26.json',
    kind: 'form',
    name: 'split',
    version: '1.0.0',
    title: 'Split',
    fields: { first: { type: 'percentage' }, second: { type: 'percentage' } },
    rules: { whole: { expr: 'first + second <= 100', message: 'The two parts are 100 percent at most' } },
  })
  const failures = async (fields: Record<string, number>) =>
    (await load<'form'>(stored))
      .fill({ fields } as never)
      .validateRules()
      .errors.map(({ message }) => message)

  test('is valid, and its rule judges the same answers', async () => {
    expect(validate(JSON.parse(stored)).issues).toBeUndefined()
    expect(await failures({ first: 60, second: 40 })).toEqual([])
    expect(await failures({ first: 60, second: 41 })).toEqual(['The two parts are 100 percent at most'])
  })

  test('fails with its own message while an answer is missing', async () => {
    expect(await failures({ first: 60 })).toEqual(['The two parts are 100 percent at most'])
  })

  test('migrates to a file that reads fields', () => {
    expect(migrateArtifact(JSON.parse(stored)).artifact.rules).toEqual({
      whole: { expr: 'fields.first + fields.second <= 100', message: 'The two parts are 100 percent at most' },
    })
  })
})

describe('a stored 2026-12-22 form with date part bindings upgrades to format.date.pattern', () => {
  const lease = new Map(stored('2026-12-22')).get('lease.json') as string

  test('loads upgraded and renders the year via format.date.pattern', async () => {
    const artifact = JSON.parse(lease)
    artifact.layers.pdf.bindings = { name: { path: 'signed', part: 'year' } }
    artifact.layers.summary.text = 'Signed in {{ fields.signed | part="year" }}.'
    const instance = await load<'form'>(JSON.stringify(artifact), { resolver })
    const draft = instance.fill({ fields: { tenant: 'Ada Lovelace', signed: '2026-03-04' } })
    expect(await draft.render()).toBe('Signed in 2026.')
    const filled = await inspectAcroFormFields((await draft.render({ layer: 'pdf' })) as Uint8Array)
    expect(filled.find((field) => field.name === 'name')?.value).toBe('2026')
  })
})
