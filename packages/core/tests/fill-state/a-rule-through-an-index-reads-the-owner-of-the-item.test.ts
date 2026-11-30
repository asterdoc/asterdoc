import { describe, expect, test } from 'vitest'
import { form } from '@/artifacts'
import { fieldChildren, formOwnership } from '@/validation'

const definition = {
  kind: 'form',
  name: 'roster',
  version: '1.0.0',
  filledBy: 'member',
  parties: { member: { label: 'Member', min: 0 }, official: { label: 'Official', min: 0, filledBy: 'official' } },
  fields: { rows: { type: 'list', item: { type: 'text', filledBy: 'official' } } },
  rules: {
    first: { expr: 'isNotEmpty(fields.rows[0])', message: 'first row' },
    cnt: { expr: 'count(fields.rows) > 0', message: 'count' },
  },
} as const

const rulesOf = async (as: string[]) => {
  const state = (await form.load(definition)).fill({ fields: {} } as never, { context: { as } }).getFillState()
  return {
    errors: state.rules.errors.map((error) => error.ruleId),
    notChecked: (state.rules.notChecked ?? []).map((rule) => `${rule.ruleId}:${rule.roles.join(',')}`),
  }
}

describe('a rule that reads a list', () => {
  test('through an index reads the owner of the item', async () => {
    expect(await rulesOf(['official'])).toEqual({ errors: ['first'], notChecked: ['cnt:member'] })
  })

  test('as a whole reads the owner of the list', async () => {
    expect(await rulesOf(['member'])).toEqual({ errors: ['cnt'], notChecked: ['first:official'] })
  })
})

describe('rules that consume list values', () => {
  const split = {
    ...definition,
    fields: {
      rows: { type: 'list', item: { type: 'number', filledBy: 'official' } },
      checks: {
        type: 'list',
        item: { type: 'fieldset', fields: { confirmed: { type: 'boolean', filledBy: 'official' } } },
      },
    },
    defs: { total: { type: 'number', value: 'sum(fields.rows)' } },
    rules: {
      count: { expr: 'count(fields.rows) > 0', message: 'count' },
      positive: { expr: 'total > 0', message: 'positive' },
      contains: { expr: 'contains(fields.rows, 2)', message: 'contains' },
      membership: { expr: '2 in fields.rows', message: 'membership' },
      filtered: { expr: 'count(fields.checks, fields.checks.confirmed) > 0', message: 'filtered' },
      both: { expr: 'count(fields.rows) > 0 and sum(fields.rows) > 0', message: 'both' },
    },
  } as const

  test('checks list size and row values for their respective owners', async () => {
    const instance = await form.load(split)
    const member = instance.fill({ fields: {} } as never, { context: { as: ['member'] } }).getFillState().rules
    expect(member.errors.map((error) => error.ruleId)).toEqual(['count'])
    expect(member.notChecked).toEqual([
      { ruleId: 'positive', reason: 'outside', roles: ['official'] },
      { ruleId: 'contains', reason: 'outside', roles: ['official'] },
      { ruleId: 'membership', reason: 'outside', roles: ['official'] },
      { ruleId: 'filtered', reason: 'outside', roles: ['official'] },
      { ruleId: 'both', reason: 'outside', roles: ['official'] },
    ])

    const official = instance.fill({ fields: {} } as never, { context: { as: ['official'] } }).getFillState().rules
    expect(official.errors.map((error) => error.ruleId)).toEqual(['positive', 'contains', 'membership'])
    expect(official.notChecked).toEqual(
      ['count', 'filtered', 'both'].map((ruleId) => ({ ruleId, reason: 'outside', roles: ['member'] })),
    )
  })

  test('reports skipped rules when another expression cannot be resolved', async () => {
    const instance = await form.load({
      ...split,
      fields: {
        ...split.fields,
        n: { type: 'number' },
        label: { type: 'text', visible: '10 / fields.n > 1' },
      },
    })
    const state = instance.fill({ fields: { n: 0 } }, { context: { as: ['member'] } }).getFillState()
    expect(state.issues).not.toHaveLength(0)
    expect(state.rules.notChecked).toContainEqual({ ruleId: 'positive', reason: 'outside', roles: ['official'] })
  })

  test('uses supplied row values and reports rules that read only given roles', async () => {
    const instance = await form.load(split)
    const data = {
      parties: { official: { id: 'official-0', name: 'The Official' } },
      fields: { rows: [2], checks: [{ confirmed: true }] },
    }
    const draft = instance.fill(data as never, { context: { as: ['member'], given: ['official'] } })
    expect(draft.getFillState().rules).toMatchObject({
      valid: true,
      errors: [],
      notChecked: ['positive', 'contains', 'membership'].map((ruleId) => ({
        ruleId,
        reason: 'given',
        roles: ['official'],
      })),
    })
    expect(instance.fill(data as never).getFillState().rules).toEqual({ valid: true, errors: [], warnings: [] })
  })
})

describe('the fields inside a field', () => {
  test('name the item of a list with the key that ownership uses', () => {
    const [item] = fieldChildren(definition.fields.rows as never, 'rows')
    expect(item).toMatchObject({ in: 'item', key: 'rows[]' })
    expect(formOwnership(definition as never)?.fieldOwners(item!.key)).toEqual(['official'])
  })

  test('name each field of a fieldset by its id, and a plain field has none', () => {
    const office = { type: 'fieldset', fields: { city: { type: 'text' } } }
    expect(fieldChildren(office as never, 'office').map((child) => child.key)).toEqual(['office.city'])
    expect(fieldChildren({ type: 'text' } as never, 'name')).toEqual([])
  })
})
