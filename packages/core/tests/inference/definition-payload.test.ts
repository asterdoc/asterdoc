import { describe, expect, test } from 'vitest'
import { a, type InferFormPayload, type ProgressiveFormPayload } from '@/index'

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

describe('definition payload inference', () => {
  test('keeps requiredness equivalent between literal and builder forms', async () => {
    const literal = await a.form.load({
      kind: 'form',
      name: 'literal',
      fields: {
        age: { type: 'number', required: true },
        comment: { type: 'text' },
      },
    })
    const built = a
      .form()
      .name('built')
      .fields({
        age: a.field.number().required(),
        comment: a.field.text(),
      })
      .build()

    type LiteralPayload = InferFormPayload<typeof literal>
    type BuiltPayload = InferFormPayload<typeof built>
    const payloadTypesMatch: Equal<LiteralPayload, BuiltPayload> = true
    const literalPayload: LiteralPayload = { fields: { age: 42 } }
    const builtPayload: BuiltPayload = { fields: { age: 42 } }
    expect(literalPayload).toEqual(builtPayload)
    expect(payloadTypesMatch).toBe(true)

    expect((await a.form.load(built)).fill({ fields: {} }).isValid()).toBe(false)
  })

  test('allows optional party and annex sections to be omitted', async () => {
    const form = a
      .form()
      .name('optional-sections')
      .fields({ age: { type: 'number', required: true } })
      .parties({ buyer: a.party().label('Buyer').required(false).min(0) })
      .annexes({ proof: a.annex().title('Proof').required(false) })
      .build()

    const draft = (await a.form.load(form)).fill({ fields: { age: 42 } })
    expect(draft.fields.age).toBe(42)
  })

  test('keeps singular builder definitions in the inferred payload', async () => {
    const form = a
      .form()
      .name('singular-builder')
      .field('age', a.field.number().required())
      .party('buyer', a.party().label('Buyer').required(false).min(0))
      .annex('proof', a.annex().required(false))
      .build()

    type Payload = InferFormPayload<typeof form>
    const payload: Payload = { fields: { age: 42 } }
    expect((await a.form.load(form)).fill(payload).fields.age).toBe(42)
  })

  test('accepts extra annex keys only when the form allows additional annexes', async () => {
    const attachment = { name: 'extra.pdf', mimeType: 'application/pdf' }
    const openBuilt = a
      .form()
      .name('open-built')
      .annexes({ proof: a.annex().required(true) })
      .allowAdditionalAnnexes(true)
      .build()
    const openLiteral = await a.form.load({
      kind: 'form',
      name: 'open-literal',
      annexes: { proof: { required: true } },
      allowAdditionalAnnexes: true,
    })
    const closedBuilt = await a.form.load(
      a
        .form()
        .name('closed-built')
        .annexes({ proof: a.annex().required(true) })
        .build(),
    )
    const closedExplicit = a
      .form()
      .name('closed-explicit')
      .annexes({ proof: a.annex().required(true) })
      .allowAdditionalAnnexes(false)
      .build()
    const closedLiteral = await a.form.load({
      kind: 'form',
      name: 'closed-literal',
      annexes: { proof: { required: true } },
    })

    const openBuiltPayload: InferFormPayload<typeof openBuilt> = {
      fields: {},
      annexes: { proof: attachment, extra: attachment },
    }
    const openLiteralPayload: InferFormPayload<typeof openLiteral> = {
      fields: {},
      annexes: { proof: attachment, extra: attachment },
    }
    const openPatch: ProgressiveFormPayload<typeof openBuilt> = { annexes: { extra: attachment } }
    const openBadValue: InferFormPayload<typeof openBuilt> = {
      fields: {},
      // @ts-expect-error an allowed extra annex must still be an Attachment
      annexes: { proof: attachment, extra: 'extra.pdf' },
    }
    // @ts-expect-error a declared required annex stays required on an open form
    const openMissingProof: InferFormPayload<typeof openBuilt> = { fields: {}, annexes: { extra: attachment } }
    const closedBuiltPayload: InferFormPayload<typeof closedBuilt> = {
      fields: {},
      // @ts-expect-error a default form rejects an undeclared annex key
      annexes: { proof: attachment, extra: attachment },
    }
    const closedExplicitPayload: InferFormPayload<typeof closedExplicit> = {
      fields: {},
      // @ts-expect-error allowAdditionalAnnexes(false) rejects an undeclared annex key
      annexes: { proof: attachment, extra: attachment },
    }
    const closedLiteralPayload: InferFormPayload<typeof closedLiteral> = {
      fields: {},
      // @ts-expect-error a literal form without the flag rejects an undeclared annex key
      annexes: { proof: attachment, extra: attachment },
    }

    expect((await a.form.load(openBuilt)).fill(openBuiltPayload).getAnnex('extra')).toEqual(attachment)
    expect(openLiteral.fill(openLiteralPayload).getAnnex('extra')).toEqual(attachment)
    expect(openBuilt.allowAdditionalAnnexes).toBe(true)
    expect(closedBuilt.allowAdditionalAnnexes).toBeUndefined()
    void [openPatch, openBadValue, openMissingProof, closedBuiltPayload, closedExplicitPayload, closedLiteralPayload]
  })

  test('preserves nested fieldset and list inference through fluent builders', async () => {
    const profileBuilder = a.field.fieldset().field('age', a.field.number().required())
    const formBuilder = a
      .form()
      .name('nested-builder')
      .field('profile', profileBuilder)
      .field('phones', a.field.list().item(a.field.phone()))
    const before = formBuilder.build()
    profileBuilder.field('nickname', a.field.text())
    const form = formBuilder.build()
    expect((before.fields.profile as any).fields.nickname).toBeUndefined()
    expect((form.fields.profile as any).fields.nickname).toEqual({ type: 'text' })

    type Payload = InferFormPayload<typeof form>
    const payload: Payload = { fields: { profile: { age: 42 }, phones: [] } }
    expect(payload.fields.profile?.age).toBe(42)
    const draft = (await a.form.load(form)).fill(payload)
    expect(draft.fields.profile).toEqual({ age: 42 })
    expect(draft.fields.phones).toEqual([])

    expect((await a.form.load(form)).fill({ fields: { profile: {}, phones: [] } }).isValid()).toBe(false)
  })

  test('allows recursive nested patches while preserving full payload strictness', async () => {
    const form = await a.form.load({
      kind: 'form',
      name: 'progressive-nested',
      fields: {
        profile: {
          type: 'fieldset',
          fields: {
            firstName: { type: 'text', required: true },
            lastName: { type: 'text', required: true },
          },
        },
        rows: {
          type: 'list',
          item: { type: 'fieldset', fields: { label: { type: 'text' } } },
        },
      },
    })

    type FullPayload = InferFormPayload<typeof form>
    type ProgressivePayload = ProgressiveFormPayload<typeof form>
    const fullPayload: FullPayload = {
      fields: { profile: { firstName: 'Ada', lastName: 'Lovelace' } },
    }
    const nestedPatch: ProgressivePayload = {
      fields: { profile: { firstName: 'Grace' }, rows: [{ label: 'work' }] },
    }
    // @ts-expect-error progressive patches still validate supplied values
    const invalidPatch: ProgressivePayload = { fields: { profile: { firstName: 42 } } }

    expect(form.fill(fullPayload).fields.profile).toEqual(fullPayload.fields.profile)
    expect(form.fill(nestedPatch).fields.profile).toEqual({ firstName: 'Grace' })
    void invalidPatch
  })

  test('accepts readonly generated collection definitions', () => {
    const bundleSchema = {
      kind: 'bundle',
      name: 'generated-bundle',
      contents: [{ type: 'path', key: 'document', path: './document.json' }],
    } as const
    const checklistSchema = {
      kind: 'checklist',
      name: 'generated-checklist',
      items: [{ id: 'first', title: 'First', status: { kind: 'boolean' } }],
    } as const

    const bundle = a.bundle(bundleSchema)
    const checklist = a.checklist(checklistSchema)
    const mutableBundleSchema = {
      kind: 'bundle' as const,
      name: 'mutable-bundle',
      contents: [{ type: 'path' as const, key: 'document', path: './document.json' }],
    }
    const mutableChecklistSchema = {
      kind: 'checklist' as const,
      name: 'mutable-checklist',
      items: [{ id: 'first', title: 'First', status: { kind: 'boolean' as const } }],
    }
    a.bundle(mutableBundleSchema)
    a.checklist(mutableChecklistSchema)
    mutableBundleSchema.contents.push({ type: 'path', key: 'second', path: './second.json' })
    mutableChecklistSchema.items.push({ id: 'second', title: 'Second', status: { kind: 'boolean' } })
    expect(bundle.contents).toHaveLength(1)
    expect(checklist.items).toHaveLength(1)
    expect(bundleSchema.contents).toHaveLength(1)
    expect(checklistSchema.items).toHaveLength(1)
  })
})
