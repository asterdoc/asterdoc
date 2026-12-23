import { describe, expect, it } from 'vitest'
import { pdfFiles, pdfFilesWith, PDF_FILES_URL } from './helpers/pdf-files'
import { ASTERDOC_SCHEMA_URL } from '@asterdoc/core'
import { FillStateOutputSchema, executeGetFillState } from '../src'

const ruledForm = {
  kind: 'form' as const,
  name: 'loan-request',
  fields: {
    amount: { type: 'number' as const, label: 'Amount', required: true },
    term: { type: 'number' as const, label: 'Term in months' },
  },
  rules: {
    amountPositive: { expr: 'fields.amount > 0', message: 'Amount must be positive' },
    termReasonable: { expr: 'fields.term <= 360', message: 'Term is unusually long', severity: 'warning' as const },
  },
  layers: { text: { kind: 'inline' as const, mimeType: 'text/plain', text: '{{fields.amount}}' } },
  defaultLayer: 'text',
}

describe('get_fill_state rule results', () => {
  it('names the violated rule in each error and warning', async () => {
    const state = await executeGetFillState({
      source: 'artifact',
      artifact: ruledForm,
      data: { fields: { amount: -5, term: 480 } },
    })

    expect(state.rules).toEqual({
      valid: false,
      errors: [
        {
          rule_id: 'amountPositive',
          message: 'Amount must be positive',
          values: [{ path: 'fields.amount', value: '-5' }],
        },
      ],
      warnings: [
        {
          rule_id: 'termReasonable',
          message: 'Term is unusually long',
          values: [{ path: 'fields.term', value: '480' }],
        },
      ],
    })
    expect(state.errors).toBeUndefined()
    expect(FillStateOutputSchema.parse(state).rules.errors[0]?.rule_id).toBe('amountPositive')
  })

  it('attaches a violation to its rule paths and redacts sensitive values it read', async () => {
    const artifact = {
      kind: 'form' as const,
      name: 'payee',
      fields: {
        account: { type: 'text' as const, sensitive: true },
        taxId: { type: 'identification' as const },
      },
      rules: {
        accountLength: {
          expr: 'length(fields.account) == 12',
          message: 'Account numbers have 12 digits',
          paths: ['fields.account'],
        },
        taxIdLength: { expr: 'length(fields.taxId.number) == 9', message: 'Tax IDs have 9 digits' },
      },
    }
    const state = await executeGetFillState({
      source: 'artifact',
      artifact,
      data: { fields: { account: '000123', taxId: { type: 'ein', number: '12345' } } },
    })

    expect(state.rules.errors).toEqual([
      {
        rule_id: 'accountLength',
        message: 'Account numbers have 12 digits',
        paths: ['fields.account'],
        values: [{ path: 'fields.account', value: '[redacted] (string, length 6)' }],
      },
      {
        rule_id: 'taxIdLength',
        message: 'Tax IDs have 9 digits',
        values: [{ path: 'fields.taxId.number', value: '[redacted] (string, length 5)' }],
      },
    ])
    expect(JSON.stringify(state)).not.toContain('000123')
    expect(JSON.stringify(state.rules)).not.toContain('12345')
    expect(FillStateOutputSchema.safeParse(state).success).toBe(true)
  })

  it('reports no violations when every rule passes', async () => {
    const state = await executeGetFillState({
      source: 'artifact',
      artifact: ruledForm,
      data: { fields: { amount: 1000, term: 36 } },
    })

    expect(state.rules).toEqual({ valid: true, errors: [], warnings: [] })
    expect(FillStateOutputSchema.safeParse(state).success).toBe(true)
  })

  it('reports a condition that fails with its inputs present as a tool error, not a rule violation', async () => {
    const unresolved = {
      kind: 'form' as const,
      name: 'unresolved-runtime',
      fields: {
        amount: { type: 'number' as const },
        months: { type: 'number' as const },
        dependent: { type: 'text' as const, visible: 'fields.amount / fields.months > 1', required: true },
      },
      layers: { text: { kind: 'inline' as const, mimeType: 'text/plain', text: '{{fields.amount}}' } },
      defaultLayer: 'text',
    }
    const state = await executeGetFillState({
      source: 'artifact',
      artifact: unresolved,
      data: { fields: { amount: 5, months: 0 } },
    })

    expect(state.rules).toEqual({ valid: false, errors: [], warnings: [] })
    expect(state.errors?.length).toBeGreaterThan(0)
    expect(state.errors?.every((error) => error.code === 'logic_unresolved')).toBe(true)
    expect(state.candidates).toEqual([])
    expect(FillStateOutputSchema.safeParse(state).success).toBe(true)
  })

  it('treats a condition whose input is unanswered as waiting, not as a tool error', async () => {
    const waiting = {
      kind: 'form' as const,
      name: 'waiting-runtime',
      fields: {
        amount: { type: 'number' as const },
        months: { type: 'number' as const },
        dependent: { type: 'text' as const, visible: 'fields.amount / fields.months > 1', required: true },
      },
      layers: { text: { kind: 'inline' as const, mimeType: 'text/plain', text: '{{fields.amount}}' } },
      defaultLayer: 'text',
    }
    const state = await executeGetFillState({
      source: 'artifact',
      artifact: waiting,
      data: { fields: { months: 0 } },
    })

    expect(state.errors ?? []).toEqual([])
    expect(FillStateOutputSchema.safeParse(state).success).toBe(true)
  })

  it('keeps rule arrays structured for an unsupported artifact', async () => {
    const document = {
      $schema: ASTERDOC_SCHEMA_URL,
      kind: 'document' as const,
      name: 'notice',
      layers: { text: { kind: 'inline' as const, mimeType: 'text/plain', text: 'A notice.' } },
      defaultLayer: 'text',
    }
    const state = await executeGetFillState({ source: 'artifact', artifact: document })

    expect(state.phase).toBe('unsupported')
    expect(state.artifact_kind).toBe('document')
    expect(state.rules).toEqual({ valid: false, errors: [], warnings: [] })
    expect(state.errors).toEqual([
      { code: 'unsupported_artifact', message: 'Only form and checklist artifacts support fill state.' },
    ])
    expect(FillStateOutputSchema.safeParse(state).success).toBe(true)
  })

  it('keeps each rejected value as a separate error with its path', async () => {
    const state = await executeGetFillState({
      source: 'artifact',
      artifact: ruledForm,
      data: { fields: { amount: 'many', term: 'long' } },
    })

    expect(state.errors).toHaveLength(2)
    expect(state.errors?.map((error) => error.path)).toEqual(
      expect.arrayContaining([
        ['fields', 'amount'],
        ['fields', 'term'],
      ]),
    )
    expect(FillStateOutputSchema.safeParse(state).success).toBe(true)
  })

  it('does not invent an artifact kind when loading fails before the kind is known', async () => {
    const state = await executeGetFillState(
      { source: 'registry', registry_url: 'https://registry.example', artifact_name: 'missing' },
      { fetch: async () => new Response('nope', { status: 500 }) },
    )

    expect(state.artifact_kind).toBeUndefined()
    expect(state.error).toBeDefined()
    expect(FillStateOutputSchema.safeParse(state).success).toBe(true)
  })

  it('rejects a plain string rule entry in the output schema', () => {
    const parsed = FillStateOutputSchema.safeParse({
      artifact_kind: 'form',
      phase: 'draft',
      summary: { required_total: 0, required_done: 0, required_remaining: 0, completion_percent: 100 },
      rules: { valid: false, errors: ['Amount must be positive'], warnings: [] },
      open_required: [],
      open_optional: [],
      blocked: [],
      done: [],
      candidates: [],
      next: null,
    })
    expect(parsed.success).toBe(false)
  })
})

describe('get_fill_state targets', () => {
  const conditionalForm = {
    kind: 'form' as const,
    name: 'pet-request',
    fields: {
      hasPet: { type: 'boolean' as const, label: 'Has a pet', required: true },
      petName: {
        type: 'text' as const,
        label: 'Pet name',
        visible: 'fields.hasPet == true',
        required: 'fields.hasPet == true',
      },
      notes: { type: 'text' as const, label: 'Notes' },
    },
    layers: { text: { kind: 'inline' as const, mimeType: 'text/plain', text: '{{fields.hasPet}}' } },
    defaultLayer: 'text',
  }

  it('returns typed form targets that the output schema accepts', async () => {
    const state = await executeGetFillState({
      source: 'artifact',
      artifact: conditionalForm,
      data: {},
      include_optional: true,
    })

    const parsed = FillStateOutputSchema.parse(state)
    expect(parsed.next).toEqual({ kind: 'field', key: 'hasPet', required: true, order: 0 })
    expect(parsed.open_required[0]).toMatchObject({
      kind: 'field',
      key: 'hasPet',
      visible: true,
      status: 'required',
      filled: false,
      blockedBy: [],
    })
    expect(parsed.blocked).toEqual([
      expect.objectContaining({ key: 'petName', visible: false, status: 'hidden', blockedBy: ['hasPet'] }),
    ])
    expect(parsed.candidates.map((target) => target.key)).toEqual(['hasPet', 'notes'])
  })

  it('names a value given for a target that does not apply, and leaves the key out when there is none', async () => {
    const state = await executeGetFillState({
      source: 'artifact',
      artifact: conditionalForm,
      data: { fields: { hasPet: false, petName: 'Mochi' } },
    })
    expect(FillStateOutputSchema.parse(state).not_applicable).toEqual([
      {
        path: 'fields.petName',
        message: 'A value is given, but this field does not apply. It applies when: fields.hasPet == true',
      },
    ])
    const applies = await executeGetFillState({
      source: 'artifact',
      artifact: conditionalForm,
      data: { fields: { hasPet: true, petName: 'Mochi' } },
    })
    expect(applies.errors).toBeUndefined()
    expect('not_applicable' in applies).toBe(false)
  })

  it('names a party whose name a PDF layer does not print, and leaves the key out when the name prints', async () => {
    const splitName = {
      kind: 'form',
      name: 'appearance',
      version: '1.0.0',
      title: 'Notice of appearance',
      fields: { matter: { type: 'text', label: 'Matter' } },
      parties: { client: { label: 'Client', partyType: 'person', min: 1, max: 1 } },
      layers: {
        pdf: {
          kind: 'file',
          mimeType: 'application/pdf',
          path: 'form.pdf',
          bindings: { family: 'parties.client.lastName', given: 'parties.client.firstName' },
        },
      },
      defaultLayer: 'pdf',
    }
    const nameOnly = await executeGetFillState(
      {
        source: 'artifact',
        artifact: splitName,
        base_url: PDF_FILES_URL,
        data: { fields: {}, parties: { client: { name: 'Elena Quintero' } } },
      },
      pdfFilesWith(['family', 'given']),
    )
    expect(FillStateOutputSchema.parse(nameOnly).unprinted_names).toEqual([
      {
        path: 'parties.client',
        message:
          'The "pdf" layer prints this party\'s name from lastName and firstName, and the party gives none of them. Its name would not print. Give them next to name.',
      },
    ])
    const withParts = await executeGetFillState(
      {
        source: 'artifact',
        artifact: splitName,
        base_url: PDF_FILES_URL,
        data: { fields: {}, parties: { client: { name: 'Elena Quintero', firstName: 'Elena', lastName: 'Quintero' } } },
      },
      pdfFilesWith(['family', 'given']),
    )
    expect(withParts.errors).toBeUndefined()
    expect('unprinted_names' in withParts).toBe(false)
  })

  it('names a phone whose part a PDF layer cannot print, and leaves the key out when the part prints', async () => {
    const contact = {
      kind: 'form',
      name: 'contact',
      version: '1.0.0',
      title: 'Contact sheet',
      fields: { phone: { type: 'phone', label: 'Daytime telephone' } },
      layers: {
        pdf: {
          kind: 'file',
          mimeType: 'application/pdf',
          path: 'form.pdf',
          bindings: { telephone: { path: 'fields.phone', part: 'nationalNumber' } },
        },
      },
      defaultLayer: 'pdf',
    }
    const noPlan = await executeGetFillState(
      {
        source: 'artifact',
        artifact: contact,
        base_url: PDF_FILES_URL,
        data: { fields: { phone: { number: '+447700900123' } } },
      },
      pdfFilesWith(['telephone']),
    )
    expect(FillStateOutputSchema.parse(noPlan).unprinted_parts).toEqual([
      {
        path: 'fields.phone',
        message:
          'The "pdf" layer prints the part "nationalNumber" of this value in PDF field "telephone". +447700900123 is not a valid phone number in any numbering plan, so its part "nationalNumber" cannot be printed. Give a number that is valid in the numbering plan of its country, with the country calling code.',
      },
    ])
    const valid = await executeGetFillState(
      {
        source: 'artifact',
        artifact: contact,
        base_url: PDF_FILES_URL,
        data: { fields: { phone: { number: '+12125551234' } } },
      },
      pdfFilesWith(['telephone']),
    )
    expect(valid.errors).toBeUndefined()
    expect('unprinted_parts' in valid).toBe(false)
  })

  it('returns checklist targets of kind item', async () => {
    const checklist = {
      kind: 'checklist' as const,
      name: 'move-in',
      items: [{ id: 'keys', title: 'Keys returned' }],
    }
    const state = await executeGetFillState({ source: 'artifact', artifact: checklist, data: {} })

    expect(state.error).toBeUndefined()
    expect(FillStateOutputSchema.parse(state).next).toEqual({ kind: 'item', key: 'keys', required: true, order: 0 })
  })

  it('rejects a target without its kind and key', () => {
    const parsed = FillStateOutputSchema.safeParse({
      artifact_kind: 'form',
      phase: 'draft',
      summary: { required_total: 1, required_done: 0, required_remaining: 1, completion_percent: 0 },
      rules: { valid: true, errors: [], warnings: [] },
      open_required: [],
      open_optional: [],
      blocked: [],
      done: [],
      candidates: [],
      next: { required: true, order: 0 },
    })
    expect(parsed.success).toBe(false)
  })
})

describe('get_fill_state box capacity and fit', () => {
  const notice = {
    kind: 'form' as const,
    name: 'notice',
    version: '1.0.0',
    title: 'Notice',
    fields: {
      relationship: { type: 'text' as const, label: 'Relationship', required: true },
      status: { type: 'enum' as const, label: 'Status', enum: [{ value: 'single' }, { value: 'married' }] },
    },
    layers: {
      pdf: {
        kind: 'file' as const,
        mimeType: 'application/pdf',
        path: 'form.pdf',
        bindings: { relationship: 'relationship', status: 'status' },
      },
    },
    defaultLayer: 'pdf',
  }
  const stateOf = async (fields: Record<string, unknown>) =>
    FillStateOutputSchema.parse(
      await executeGetFillState(
        { source: 'artifact', artifact: notice, base_url: PDF_FILES_URL, data: { fields }, include_optional: true },
        pdfFilesWith(['relationship', 'status']),
      ),
    )
  const typical = (length: number) =>
    'The quick brown fox jumps over the lazy dog '.repeat(Math.ceil(length / 44)).slice(0, length)

  it('gives a free-text target its box, with the characters at its own size and at the minimum size', async () => {
    const state = await stateOf({})
    const [box] = state.open_required.find((item) => item.key === 'relationship')!.boxes!
    expect(box).toEqual({
      path: 'relationship',
      layer: 'pdf',
      pdf_field: 'relationship',
      size: 10,
      characters: expect.any(Number),
      minimum_size: 6,
      characters_at_minimum: expect.any(Number),
    })
    expect(box!.characters_at_minimum).toBeGreaterThan(box!.characters)
    expect(state.open_optional.find((item) => item.key === 'status')!.boxes).toBeUndefined()
    expect('fit_warnings' in state).toBe(false)
  })

  it('names a value too long for its box as a fit warning, and none for a value that fits', async () => {
    const [box] = (await stateOf({})).open_required.find((item) => item.key === 'relationship')!.boxes!
    const long = await stateOf({ relationship: typical(box!.characters_at_minimum + 40) })
    expect(long.errors).toBeUndefined()
    expect(long.fit_warnings).toEqual([
      {
        path: 'fields.relationship',
        message:
          'Layer "pdf": Cannot fill PDF field "relationship" with fields.relationship: the value does not fit at the minimum size of 6 pt',
      },
    ])
    const fits = await stateOf({ relationship: typical(box!.characters_at_minimum) })
    expect('fit_warnings' in fits).toBe(false)
  })
})
