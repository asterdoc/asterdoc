import { describe, expect, test } from 'vitest'
import type { Form } from '@asterdoc/types'
import { form } from '@/artifacts'
import { computeFillState } from '@/fill-state/engine'
import { withValuesUnderNo } from '@/fill-state/under-no'
import { evaluateFormDefs } from '@/logic/runtime/evaluation/form-evaluator'

const petition = async () =>
  await form.load({
    kind: 'form',
    name: 'petition',
    version: '1.0.0',
    fields: {
      arrested: {
        type: 'enum',
        label: 'Arrested',
        enum: [
          { value: 'yes', label: 'Yes' },
          { value: 'no', label: 'No' },
        ],
      },
      arrestDetails: { type: 'text', label: 'Details', required: "fields.arrested == 'yes'" },
      usesOther: { type: 'boolean', label: 'Uses another name' },
      otherName: {
        type: 'text',
        label: 'Other name',
        visible: 'fields.usesOther == true',
        required: 'fields.usesOther == true',
      },
      status: {
        type: 'text',
        label: 'Status',
        description: 'The only text for this box is "none".',
        required: "fields.arrested == 'yes'",
      },
      age: { type: 'number', label: 'Age' },
      guardian: { type: 'text', label: 'Guardian', required: 'fields.age < 18' },
      note: { type: 'text', label: 'Note' },
      complied: { type: 'boolean', label: 'Complied' },
      exchange: { type: 'boolean', label: 'Exchange visitor' },
      waiver: { type: 'text', label: 'Waiver', required: 'fields.exchange == true and fields.complied == false' },
      both: { type: 'text', label: 'Both', required: "fields.arrested == 'yes' and fields.usesOther == true" },
      summary: { type: 'text', label: 'Summary', required: 'anyYes' },
      trips: {
        type: 'list',
        label: 'Trips',
        item: {
          type: 'fieldset',
          fields: {
            refused: { type: 'boolean', label: 'Refused' },
            why: { type: 'text', label: 'Why', required: 'item.refused == true' },
          },
        },
      },
    },
    defs: { anyYes: { type: 'boolean', value: "fields.arrested == 'yes' or fields.exchange == true" } },
  } as any)

const underNo = async (fields: Record<string, unknown>) =>
  (await petition()).fill({ fields } as never).getFillBatch().underNo

const chained = async () =>
  await form.load({
    kind: 'form',
    name: 'chained',
    version: '1.0.0',
    fields: {
      traveled: { type: 'enum', label: 'Traveled', enum: [{ value: 'yes' }, { value: 'no' }] },
      offered: {
        type: 'enum',
        label: 'Offered a status',
        enum: [{ value: 'yes' }, { value: 'no' }],
        visible: "fields.traveled == 'yes'",
        required: "fields.traveled == 'yes'",
      },
      offer: { type: 'text', label: 'Offer', required: "fields.offered == 'yes'" },
      filed: { type: 'boolean', label: 'Filed' },
      result: {
        type: 'enum',
        label: 'Result',
        enum: [{ value: 'approved' }, { value: 'other' }],
        required: 'fields.filed == true',
      },
      detail: { type: 'text', label: 'Detail', required: "fields.result == 'other'" },
      other: { type: 'text', label: 'Other', required: "fields.kind == 'b' or fields.offered == 'yes'" },
      married: { type: 'enum', label: 'Married', required: true, enum: [{ value: 'yes' }, { value: 'no' }] },
      spouse: { type: 'enum', label: 'Spouse files', enum: [{ value: 'yes' }, { value: 'no' }] },
      seen: {
        type: 'enum',
        label: 'Seen in person',
        enum: [{ value: 'yes' }, { value: 'no' }],
        required: "fields.married == 'yes' or fields.spouse == 'yes'",
      },
      steps: { type: 'text', label: 'Steps', required: "fields.seen == 'no'" },
      kind: { type: 'enum', label: 'Kind', enum: [{ value: 'a' }, { value: 'b' }] },
      deep: { type: 'text', label: 'Deep', required: 'fields.offerOpen == true' },
      offerOpen: { type: 'boolean', label: 'Offer is open', visible: "fields.offered == 'yes'" },
    },
  } as any)

const under = async (fields: Record<string, unknown>) =>
  (await chained())
    .fill({ fields } as never)
    .getFillState()
    .underNo.map((item) => [item.key, item.answers])

describe('a value under an earlier "no" that hides the question it depends on', () => {
  test('is listed with the earlier answer', async () => {
    expect(await under({ traveled: 'no', offer: 'Residence in 2019' })).toEqual([['offer', ['traveled']]])
  })

  test('is listed through a choice that is not a yes or a no, when the choice is not asked for', async () => {
    expect(await under({ filed: false, detail: 'Withdrawn' })).toEqual([['detail', ['filed']]])
  })

  test('is listed through two hidden questions', async () => {
    expect(await under({ traveled: 'no', deep: 'x' })).toEqual([['deep', ['traveled']]])
  })

  test('is not listed for "N/A", after a yes, or before the earlier question has an answer', async () => {
    expect(await under({ traveled: 'no', offer: 'N/A' })).toEqual([])
    expect(await under({ traveled: 'yes', offer: 'Residence' })).toEqual([])
    expect(await under({ offer: 'Residence' })).toEqual([])
    expect(await under({ filed: true, detail: 'Withdrawn' })).toEqual([])
  })

  test('is not listed while a required question that can open it has no answer', async () => {
    expect(await under({ spouse: 'no', steps: 'x' })).toEqual([])
    expect(await under({ spouse: 'no', married: 'yes', steps: 'x' })).toEqual([])
    expect(await under({ spouse: 'no', married: 'no', steps: 'x' })).toEqual([['steps', ['married', 'spouse']]])
  })

  test('is not listed when another answer asks for it', async () => {
    expect(await under({ traveled: 'no', kind: 'b', other: 'x' })).toEqual([])
  })
})

describe('a value under a "no"', () => {
  test('is listed with the answer and the condition that asks for it', async () => {
    expect(await underNo({ arrested: 'no', arrestDetails: 'Theft' })).toEqual([
      {
        path: 'fields.arrestDetails',
        message:
          "A value is given, but arrested is answered no. The form asks for this value when: fields.arrested == 'yes'",
      },
    ])
  })

  test('is not listed when it only says that the question does not apply, and stays valid', async () => {
    for (const word of ['N/A', 'n/a', ' N/A. ', 'Not applicable']) {
      expect(await underNo({ arrested: 'no', arrestDetails: word })).toEqual([])
      const draft = (await petition()).fill({ fields: { arrested: 'no', arrestDetails: word } } as never)
      expect(draft.isValid()).toBe(true)
    }
  })

  test('is listed when it says more than that', async () => {
    for (const text of ['N/A, I was never arrested', 'None', 'Never'])
      expect((await underNo({ arrested: 'no', arrestDetails: text })).map((problem) => problem.path)).toEqual([
        'fields.arrestDetails',
      ])
  })

  test('takes "none" where the description of the field names it', async () => {
    expect(await underNo({ arrested: 'no', status: 'None' })).toEqual([])
    expect(await underNo({ arrested: 'no', status: 'None at all' })).toHaveLength(1)
  })

  test('stays valid', async () => {
    expect((await petition()).fill({ fields: { arrested: 'no', arrestDetails: 'Theft' } } as never).isValid()).toBe(
      true,
    )
  })

  test('is listed for the row of a list it is in, and for no other row', async () => {
    const problems = await underNo({
      trips: [
        { refused: true, why: 'Papers' },
        { refused: false, why: 'None' },
      ],
    })
    expect(problems.map((problem) => problem.path)).toEqual(['fields.trips[1].why'])
  })

  test('is not listed under a "yes", with no answer, with no value, or under an answer that is not a no', async () => {
    expect(await underNo({ arrested: 'yes', arrestDetails: 'Theft' })).toEqual([])
    expect(await underNo({ arrestDetails: 'Theft' })).toEqual([])
    expect(await underNo({ arrested: 'no' })).toEqual([])
    expect(await underNo({ age: 30, guardian: 'Jo' })).toEqual([])
    expect(await underNo({ note: 'x', arrested: 'no' })).toEqual([])
  })

  test('is not blamed on a "no" that asks for the value', async () => {
    expect(await underNo({ complied: false, waiver: 'Granted' })).toEqual([])
    const problems = await underNo({ complied: false, exchange: false, waiver: 'Granted' })
    expect(problems.map((problem) => problem.message)).toEqual([
      expect.stringContaining('but exchange is answered no.'),
    ])
  })

  test('is found when two answers must both be yes and both are no', async () => {
    const problems = await underNo({ arrested: 'no', usesOther: false, both: 'None' })
    expect(problems.map((problem) => problem.path)).toEqual(['fields.both'])
  })

  test('is not listed when the form asks for it of a role this fill is not for', async () => {
    const owned = await form.load({
      kind: 'form',
      name: 'owned',
      version: '1.0.0',
      filledBy: 'emp',
      parties: { emp: { label: 'Employee' }, mgr: { label: 'Manager' } },
      fields: {
        first: { type: 'boolean', label: 'First' },
        second: { type: 'boolean', label: 'Second' },
        why: { type: 'text', label: 'Why', filledBy: 'mgr', required: 'fields.first == true or fields.second == true' },
      },
    } as any)
    const draft = owned.fill(
      {
        fields: { first: true, second: false, why: 'x' },
        parties: { mgr: { name: 'Jo' }, emp: { name: 'Al' } },
      } as never,
      { context: { as: ['emp'], given: ['mgr'] } } as never,
    )
    expect(draft.getFillBatch().underNo).toEqual([])
  })

  test('is found through a computed value', async () => {
    const problems = await underNo({ arrested: 'no', exchange: false, summary: 'None' })
    expect(problems.map((problem) => problem.message)).toEqual([
      expect.stringContaining('but arrested and exchange are answered no.'),
    ])
    expect(await underNo({ arrested: 'yes', exchange: false, summary: 'Theft' })).toEqual([])
  })

  test('is not listed where a visible condition refuses it already', async () => {
    const draft = (await petition()).fill({ fields: { usesOther: false, otherName: 'Jo' } } as never)
    expect(draft.getFillBatch().underNo).toEqual([])
    expect(draft.getFillBatch().notApplicable.map((problem) => problem.path)).toEqual(['fields.otherName'])
  })

  test('is found for every one of many answers', async () => {
    const count = 250
    const numbers = Array.from({ length: count }, (_, index) => index)
    const many = await form.load({
      kind: 'form',
      name: 'many',
      version: '1.0.0',
      fields: Object.fromEntries(
        numbers.flatMap((index) => [
          [`asked${index}`, { type: 'boolean' }],
          [`why${index}`, { type: 'text', required: `fields.asked${index} == true` }],
        ]),
      ),
    } as never)
    const answers = numbers.flatMap((index) => [
      [`asked${index}`, false],
      [`why${index}`, 'x'],
    ])
    const draft = many.fill({ fields: Object.fromEntries(answers) } as never)
    expect(draft.getFillBatch().underNo).toHaveLength(count)
    expect(draft.getFillState().underNo).toHaveLength(count)
  })

  test('is found in every row of a list, also where a computed value reads the whole list', async () => {
    const visits = await form.load({
      kind: 'form',
      name: 'visits',
      version: '1.0.0',
      fields: {
        trips: {
          type: 'list',
          item: {
            type: 'fieldset',
            fields: {
              refused: { type: 'boolean' },
              why: { type: 'text', required: 'item.refused == true' },
              stops: {
                type: 'list',
                item: {
                  type: 'fieldset',
                  fields: {
                    long: { type: 'boolean' },
                    reason: { type: 'text', required: 'item.long == true and parent.refused == false' },
                  },
                },
              },
            },
          },
        },
        several: { type: 'boolean' },
        summary: { type: 'text', required: 'fields.several == true and trips > 1' },
      },
      defs: { trips: { type: 'integer', value: 'count(fields.trips.refused)' } },
    } as never)
    const trip = {
      refused: false,
      why: 'x',
      stops: [
        { long: true, reason: 'x' },
        { long: false, reason: 'x' },
      ],
    }
    const listed = (trips: unknown[]) =>
      visits
        .fill({ fields: { trips, several: false, summary: 'x' } } as never)
        .getFillState()
        .underNo.map(({ key, answers }) => [key, ...answers])
    const row = (index: number) => [
      [`trips[${index}].why`, `trips[${index}].refused`],
      [`trips[${index}].stops[1].reason`, `trips[${index}].stops[1].long`],
    ]
    expect(listed([trip])).toEqual(row(0))
    expect(listed([trip, trip])).toEqual([...row(0), ...row(1), ['summary', 'several']])
  })
})

const listForm = (parts: Record<string, unknown>, defs: Record<string, unknown> = {}) =>
  ({
    kind: 'form',
    name: 'items',
    version: '1.0.0',
    fields: {
      items: {
        type: 'list',
        item: {
          type: 'fieldset',
          fields: { has: { type: 'boolean' }, amount: { type: 'number' }, ...parts },
        },
      },
    },
    defs,
  }) as unknown as Form

const checked = (definition: Form, fields: Record<string, unknown>) => {
  const evaluated = evaluateFormDefs(definition, { fields })
  if (!('value' in evaluated)) throw new Error('The form was not evaluated')
  const work = { left: 1_000_000 }
  const state = withValuesUnderNo(
    definition,
    computeFillState(definition, fields, {}, {}, evaluated.value),
    evaluated.value,
    { fields, parties: {}, witnesses: [], context: undefined },
    work,
  )
  return { keys: state.underNo.map(({ key }) => key), notChecked: state.underNoNotChecked, work: 1_000_000 - work.left }
}

describe('the work of finding the values under a "no"', () => {
  const rows = (count: number) => Array.from({ length: count }, () => ({ has: false, amount: 1, why: 'x' }))

  test.each([
    ['its own row', 'item.has == true', {}],
    ['how many rows there are', 'item.has == true and count(fields.items) > 0', {}],
    ['a total of all rows', 'item.has == true and sum(fields.items.amount) > 0', {}],
    [
      'a computed total',
      'item.has == true and total > 0',
      { total: { type: 'number', value: 'sum(fields.items.amount)' } },
    ],
  ])('grows with the rows, and not with their square, when a condition reads %s', (_what, required, defs) => {
    const definition = listForm({ why: { type: 'text', required } }, defs)
    const small = checked(definition, { items: rows(20) })
    const large = checked(definition, { items: rows(200) })
    expect(small.keys).toHaveLength(20)
    expect(large.keys).toHaveLength(200)
    expect(large.notChecked).toBeUndefined()
    expect(small.work).toBeGreaterThan(0)
    expect(large.work).toBeLessThanOrEqual(small.work * 11)
  })

  test('takes one answer at a time where the condition reads the same answer of every row', () => {
    const only = listForm({
      why: { type: 'text', required: 'item.has == true and count(fields.items.has, fields.items.has) == 1' },
    })
    expect(checked(only, { items: rows(3) }).keys).toEqual(['items[0].why', 'items[1].why', 'items[2].why'])
    const several = listForm({
      why: { type: 'text', required: 'item.has == true and count(fields.items.has, fields.items.has) > 1' },
    })
    expect(checked(several, { items: rows(3) }).keys).toEqual([])
  })

  test('takes one answer at a time where the answer decides which rows count', () => {
    const definition = listForm({
      extra: {
        type: 'list',
        visible: 'item.has == true',
        item: { type: 'fieldset', fields: { n: { type: 'number' } } },
      },
      why: { type: 'text', required: 'item.has == true and count(fields.items.extra) > 1' },
    })
    const items = Array.from({ length: 3 }, () => ({ has: false, extra: [{ n: 1 }], why: 'x' }))
    expect(checked(definition, { items }).keys).toEqual([])
  })

  test('reads the other rows of the same inner list', () => {
    const definition = listForm({
      stops: {
        type: 'list',
        item: {
          type: 'fieldset',
          fields: {
            long: { type: 'boolean' },
            reason: { type: 'text', required: 'item.long == true and count(parent.stops) > 1' },
          },
        },
      },
    })
    const stop = { long: false, reason: 'x' }
    expect(checked(definition, { items: [{ stops: [stop, stop] }, { stops: [stop] }] }).keys).toEqual([
      'items[0].stops[0].reason',
      'items[0].stops[1].reason',
    ])
  })

  const options = Array.from({ length: 25 }, (_, index) => ({ value: `v${index}` }))
  const asked = (visible: string) => ({ type: 'enum', enum: options, visible })
  const chain = {
    kind: 'form',
    name: 'chain',
    version: '1.0.0',
    fields: {
      start: { type: 'boolean' },
      a: asked('fields.start == true'),
      b: asked('isNotEmpty(fields.a)'),
      c: asked('isNotEmpty(fields.b)'),
      d: asked('isNotEmpty(fields.c)'),
      last: { type: 'text', required: "fields.d == 'v0' and fields.d == 'v1'" },
      why: { type: 'text', required: 'fields.start == true' },
    },
  }

  test('has a limit for each value, and the fill state names a value it did not check to the end', async () => {
    const draft = (await form.load(chain as never)).fill({ fields: { start: false, last: 'x', why: 'x' } } as never)
    const state = draft.getFillState()
    expect(state.underNo.map(({ key }) => key)).toEqual(['why'])
    expect(state.underNoNotChecked).toEqual(['last'])
    expect(draft.getFillBatch().underNoNotChecked).toEqual(['fields.last'])
  })

  test('is within the limit for a form of a usual size, and then nothing is named', async () => {
    const state = (await petition()).fill({ fields: { arrested: 'no', arrestDetails: 'Theft' } } as never)
    expect('underNoNotChecked' in state.getFillState()).toBe(false)
    expect('underNoNotChecked' in state.getFillBatch()).toBe(false)
  })
})
