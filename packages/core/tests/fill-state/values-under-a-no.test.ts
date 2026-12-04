import { describe, expect, test } from 'vitest'
import { form } from '@/artifacts'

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

  test('is checked in a long list without a long wait', async () => {
    const trips = Array.from({ length: 400 }, () => ({ refused: false, why: 'None' }))
    const started = performance.now()
    expect((await underNo({ trips })).length).toBeGreaterThan(0)
    expect(performance.now() - started).toBeLessThan(5000)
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
})
