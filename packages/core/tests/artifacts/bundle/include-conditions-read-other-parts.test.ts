import { describe, expect, test } from 'vitest'
import type { Bundle, BundleContentItem } from '@asterdoc/types'
import { a, bundle, form, validate } from '@/index'

const application = {
  kind: 'form' as const,
  name: 'application',
  version: '1.0.0',
  fields: { pets: { type: 'boolean' as const, label: 'Pets' }, rent: { type: 'number' as const, label: 'Rent' } },
}
const inline = (key: string, artifact: object = application): BundleContentItem =>
  ({ type: 'inline', key, artifact }) as BundleContentItem
const packet = (contents: BundleContentItem[], defs?: Bundle['defs']): Bundle => ({
  kind: 'bundle',
  name: 'packet',
  version: '1.0.0',
  contents,
  ...(defs && { defs }),
})
const addendum = (include: string, type: 'path' | 'registry' | 'inline' = 'path'): BundleContentItem =>
  ({
    path: { type, key: 'addendum', path: './addendum.json', include },
    registry: { type, key: 'addendum', slug: '@acme/forms/addendum', include },
    inline: { type, key: 'addendum', artifact: { ...application, name: 'addendum' }, include },
  })[type] as BundleContentItem
const problems = (artifact: Bundle) =>
  (validate(artifact).issues ?? []).map(({ path, message }) => `${path?.join('.')}: ${message}`)

describe('an include condition', () => {
  test.each(['path', 'registry', 'inline'] as const)(
    'is checked against the inline part it reads, on a %s content',
    (type) => {
      expect(problems(packet([inline('app'), addendum('forms.app.fields.pets', type)]))).toEqual([])
      expect(problems(packet([inline('app'), addendum('forms.app.fields.petz', type)]))).toEqual([
        'contents.1.include: Unknown variable: "forms.app.fields.petz"',
      ])
      expect(problems(packet([inline('app'), addendum('forms.apq.fields.pets', type)]))).toEqual([
        'contents.1.include: Unknown variable: "forms.apq.fields.pets"',
      ])
      expect(problems(packet([inline('app'), addendum('forms.app.fields.rent', type)]))).toHaveLength(1)
    },
  )

  test('is not checked against a part whose definition is in another file, and reads it once supplied', async () => {
    const contents = [
      { type: 'path', key: 'app', path: './application.json' },
      addendum('forms.app.fields.pets', 'inline'),
    ] as BundleContentItem[]
    expect(problems(packet(contents))).toEqual([])
    expect(
      problems(
        packet([contents[0]!, addendum('wantsPets')], {
          wantsPets: { type: 'boolean', value: 'forms.app.fields.pets' },
        }),
      ),
    ).toEqual([])

    const app = (await form.load(application)).fill({ fields: { pets: true } })
    const definition = bundle().from(packet(contents)).build()
    expect(definition.prepare({ app }).getInclusion('addendum').status).toBe('included')
  })

  test('is not checked against a file inside a nested bundle, and is against its inline part', () => {
    const inner = packet([{ type: 'path', key: 'app', path: './app.json' }, inline('own')])
    const read = (path: string) => problems(packet([inline('inner', inner), addendum(path)]))
    expect(read('bundles.inner.forms.app.fields.pets')).toEqual([])
    expect(read('bundles.inner.forms.own.fields.pets')).toEqual([])
    expect(read('bundles.inner.forms.own.fields.petz')).toHaveLength(1)
  })

  test('reads a key with a hyphen in brackets', async () => {
    const contents = [inline('rental-app'), addendum('forms["rental-app"].fields.pets')]
    expect(problems(packet(contents))).toEqual([])
    expect(problems(packet([contents[0]!, addendum('forms["rental-app"].fields.petz')]))).toEqual([
      'contents.1.include: Unknown variable: "forms.rental-app.fields.petz"',
    ])
    const definition = bundle().from(packet(contents)).build()
    const app = await form.load(application)
    const statusWith = (pets?: boolean) =>
      definition
        .prepare({ 'rental-app': app.fill(pets === undefined ? {} : { fields: { pets } }) })
        .getInclusion('addendum')
    expect(statusWith(true).status).toBe('included')
    expect(statusWith(false).status).toBe('excluded')
    expect(statusWith()).toMatchObject({
      status: 'unresolved',
      reason: expect.stringContaining('needs unresolved data: forms.rental-app.fields.pets'),
    })
  })

  test.each(['app', 'rental-app'])('has a boolean type, whatever the name of the part "%s"', (key) => {
    const application = {
      kind: 'form',
      name: 'application',
      fields: {
        pets: { type: 'boolean' },
        rent: { type: 'number' },
        state: { type: 'enum', enum: [{ value: 'CA' }, { value: 'NY' }] },
        rows: { type: 'list', item: { type: 'fieldset', fields: { amount: { type: 'number' } } } },
      },
      parties: { buyer: { label: 'Buyer' } },
    }
    const fields = key === 'app' ? 'forms.app.fields' : `forms["${key}"].fields`
    const read = (include: string) => problems(packet([inline(key, application), addendum(include)]))
    for (const include of [
      `${fields}.pets`,
      `${fields}.state == "CA"`,
      `${fields}.rent > 5 and count(${fields}.rows) > 0`,
      `sum(${fields}.rows.amount) > 5`,
    ]) {
      expect([include, read(include)]).toEqual([include, []])
    }
    for (const include of [`${fields}.state == "Californa"`, `${fields}.rent`, `${fields}.pets == "yes"`]) {
      expect([include, read(include)]).toEqual([include, [expect.stringMatching(/^contents\.1\.include: /)]])
    }
    expect(
      problems(packet([inline(key, application)], { rent: { type: 'boolean', value: `${fields}.rent` } })),
    ).toEqual(['defs.rent.value: Expected expression type boolean, got number'])
    expect(
      problems(
        packet([inline(key, application), addendum('rent == "high"')], {
          rent: { type: 'number', value: `${fields}.rent` },
        }),
      ),
    ).toHaveLength(1)
  })

  test('cannot count the parties of a bundle, which has none', () => {
    const application = { kind: 'form', name: 'application', parties: { buyer: { label: 'Buyer' } } }
    for (const role of ['buyer', 'byuer']) {
      expect(problems(packet([inline('app', application), addendum(`partyCount("${role}") > 0`)]))).toEqual([
        expect.stringMatching(new RegExp(`^contents\\.1\\.include: .*"${role}"`)),
      ])
    }
    expect(
      problems(packet([inline('app', application)], { signed: { type: 'boolean', value: 'allSigned("buyer")' } })),
    ).toHaveLength(1)
  })

  test('counts and sums the rows of a part whose key has a hyphen', async () => {
    const application = {
      kind: 'form' as const,
      name: 'application',
      fields: {
        rows: {
          type: 'list' as const,
          item: { type: 'fieldset' as const, fields: { amount: { type: 'number' as const } } },
        },
      },
    }
    const app = (await form.load(application)).fill({ fields: { rows: [{ amount: 1 }, { amount: 5 }] } })
    const statusOf = (include: string) =>
      bundle()
        .from(packet([inline('rental-app', application), addendum(include)]))
        .build()
        .prepare({ 'rental-app': app })
        .getInclusion('addendum').status
    expect(statusOf('sum(forms["rental-app"].fields.rows.amount) == 6')).toBe('included')
    expect(statusOf('count(forms["rental-app"].fields.rows) > 2')).toBe('excluded')
  })

  test('says how to write a key with a hyphen when it is written with a dot, in a definition too', () => {
    const message =
      '"forms.rental-app" reads as a subtraction, because "rental-app" has a hyphen. Write forms["rental-app"]'
    expect(problems(packet([inline('rental-app'), addendum('forms.rental-app.fields.pets')]))).toEqual([
      `contents.1.include: ${message}`,
    ])
    expect(
      problems(packet([inline('rental-app')], { pets: { type: 'boolean', value: 'forms.rental-app.fields.pets' } })),
    ).toEqual([`defs.pets.value: ${message}`])
  })

  test('that stays unresolved stops signing with the data it needs', async () => {
    const app = (await form.load(application)).fill({})
    const definition = a.bundle(packet([inline('app'), addendum('forms.app.fields.pets')]))
    expect(() => definition.prepare({ app }).prepareForSigning()).toThrow(
      'needs unresolved data: forms.app.fields.pets',
    )
  })
})
