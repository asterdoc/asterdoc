import { describe, test, expect } from 'vitest'
import { form } from '@/index'
import { pdfFiles } from '../support/pdf-files'

const BOXES = ['family', 'given', 'company', 'first', 'second', 'whole']

const definition = (bindings: Record<string, unknown>) => ({
  kind: 'form' as const,
  name: 'supplement',
  version: '1.0.0',
  title: 'Supplement',
  fields: {
    spouse: { type: 'person' as const, label: 'Spouse' },
    employer: { type: 'organization' as const, label: 'Employer' },
    workers: {
      type: 'list' as const,
      label: 'Workers',
      maxItems: 2,
      item: { type: 'fieldset' as const, fields: { person: { type: 'person' as const, label: 'Worker' } } },
    },
  },
  layers: { pdf: { kind: 'file' as const, mimeType: 'application/pdf', path: 'form.pdf', bindings } },
  defaultLayer: 'pdf',
})

const SPLIT_SPOUSE = { family: 'spouse.lastName', given: 'spouse.firstName' }

const draftOf = async (bindings: Record<string, unknown>, fields: Record<string, unknown>) =>
  (await form.load(definition(bindings) as never, { resolver: pdfFiles({}, BOXES) })).fill({ fields } as never)

const MESSAGE =
  'The "pdf" layer prints this name from lastName and firstName, and the value gives none of them. The name would not print. Give them next to name.'

describe('a person field that gives only a full name, on a PDF layer that prints the name in parts', () => {
  test('is listed with the layer and the members the layer prints', async () => {
    const state = (await draftOf(SPLIT_SPOUSE, { spouse: { name: 'Elena Quintero' } })).getFillState()
    expect(state.unprintedFieldNames).toEqual([{ path: 'spouse', layer: 'pdf', members: ['lastName', 'firstName'] }])
  })

  test('is accepted by fill and refused by validate, with the path of the field', async () => {
    const draft = await draftOf(SPLIT_SPOUSE, { spouse: { name: 'Elena Quintero' } })
    expect(draft.isValid()).toBe(false)
    expect(draft.validate().errors).toEqual([{ field: 'fields.spouse', message: MESSAGE }])
  })

  test('makes the fill batch incomplete and names the problem', async () => {
    const batch = (await draftOf(SPLIT_SPOUSE, { spouse: { name: 'Elena Quintero' } })).getFillBatch()
    expect(batch.complete).toBe(false)
    expect(batch.unprintedNames).toEqual([{ path: 'fields.spouse', message: MESSAGE }])
  })

  test('is found in the list row a binding names', async () => {
    const bindings = { first: 'workers[0].person.lastName', second: 'workers[1].person.lastName' }
    const draft = await draftOf(bindings, {
      workers: [{ person: { name: 'Ada Lovelace', lastName: 'Lovelace' } }, { person: { name: 'Grace Hopper' } }],
    })
    expect(draft.getFillState().unprintedFieldNames).toEqual([
      { path: 'workers[1].person', layer: 'pdf', members: ['lastName'] },
    ])
    expect(draft.validate().errors.map((error) => error.field)).toEqual(['fields.workers[1].person'])
  })

  test('is found for an organization field whose legal name the layer prints', async () => {
    const draft = await draftOf({ company: 'employer.legalName' }, { employer: { name: 'Acme' } })
    expect(draft.validate().errors.map((error) => error.field)).toEqual(['fields.employer'])
  })
})

describe('a person field whose name prints', () => {
  test('gives at least one of the name parts the layer prints', async () => {
    const draft = await draftOf(SPLIT_SPOUSE, {
      spouse: { name: 'Elena Quintero', firstName: 'Elena', lastName: 'Quintero' },
    })
    expect(draft.getFillState().unprintedFieldNames).toEqual([])
    expect(draft.isValid()).toBe(true)
  })

  test('gives only a full name, on a layer that prints the full name', async () => {
    const draft = await draftOf({ whole: 'spouse.name' }, { spouse: { name: 'Elena Quintero' } })
    expect(draft.getFillState().unprintedFieldNames).toEqual([])
    expect(draft.isValid()).toBe(true)
  })

  test('is not given at all', async () => {
    const draft = await draftOf(SPLIT_SPOUSE, {})
    expect(draft.getFillState().unprintedFieldNames).toEqual([])
    expect(draft.isValid()).toBe(true)
  })
})
