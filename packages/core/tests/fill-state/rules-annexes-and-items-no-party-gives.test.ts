import { describe, expect, test } from 'vitest'
import { form } from '@/artifacts'
import { validate } from '@/validation/artifact'

const definition = {
  kind: 'form',
  name: 'certification',
  version: '1.0.0',
  filledBy: 'member',
  parties: {
    member: { label: 'Member' },
    official: { label: 'Official', filledBy: 'official' },
    helper: { label: 'Helper', min: 0, filledBy: 'helper' },
  },
  defs: { hasOfficial: { type: 'boolean', value: "partyCount('official') > 0" } },
  fields: {
    dob: { type: 'date' },
    title: { type: 'text', filledBy: 'official' },
    rank: { type: 'text', filledBy: 'official' },
    helperPhone: { type: 'text', required: true, filledBy: 'helper' },
    caseNumber: { type: 'text', filledBy: null },
  },
  rules: {
    memberHasFamilyName: { expr: 'isNotEmpty(parties.member.lastName)', message: 'Give the family name.' },
    rankNeedsTitle: { expr: 'isEmpty(fields.rank) or isNotEmpty(fields.title)', message: 'A rank needs a title.' },
    rankWithOfficial: { expr: 'not hasOfficial or isNotEmpty(fields.rank)', message: 'Give the rank.' },
    titleNeedsBirthDate: {
      expr: 'isEmpty(fields.title) or isNotEmpty(fields.dob)',
      message: 'Give the date of birth.',
    },
  },
  annexes: {
    proof: { title: 'Proof of service' },
    statement: { title: 'Signed statement', required: true, filledBy: 'official' },
    pamphlet: { title: 'Pamphlet', filledBy: null },
  },
} as const

const member = { id: 'member-0', name: 'Ana Lopez', firstName: 'Ana', lastName: 'Lopez' }
const official = { id: 'official-0', name: 'Jo Smith' }
const file = { name: 'a.pdf', mimeType: 'application/pdf', checksum: `sha256:${'a'.repeat(64)}` }

const run = async (data: Record<string, unknown>, as?: string[]) => {
  const draft = (await form.load(definition)).fill(data as never, as ? { context: { as } } : undefined)
  const result = draft.validate()
  return {
    errors: result.errors.map((error) => error.field),
    failed: result.rules.rules.filter((rule) => !rule.passed).map((rule) => rule.ruleId),
    checked: result.rules.rules.map((rule) => rule.ruleId).sort(),
    open: draft.getFillState({ includeOptional: true }).candidates.map((target) => `${target.kind}:${target.key}`),
  }
}

describe('rules in a fill that names its roles', () => {
  test('a rule that reads only the items of the fill is checked', async () => {
    const result = await run({ parties: { official }, fields: { rank: 'Colonel' } }, ['official'])
    expect(result.failed).toEqual(['rankNeedsTitle'])
  })

  test('a rule that reads an item of another role is not checked, by a path or by a computed value', async () => {
    const result = await run({ parties: { official }, fields: { title: 'Chief', rank: 'Colonel' } }, ['official'])
    expect(result.checked).toEqual(['rankNeedsTitle', 'rankWithOfficial'])
    expect(await run({ parties: { member }, fields: { dob: '1999-04-02' } }, ['member'])).toMatchObject({
      checked: ['memberHasFamilyName'],
      errors: [],
    })
  })

  test('a rule across two roles is checked when both are in the fill', async () => {
    const result = await run({ parties: { member, official }, fields: { title: 'Chief', rank: 'Colonel' } }, [
      'member',
      'official',
    ])
    expect(result.checked).toHaveLength(4)
    expect(result.failed).toEqual(['titleNeedsBirthDate'])
  })

  test('with no roles named, every rule is checked', async () => {
    const noFamilyName = { id: 'member-0', name: 'Ana Lopez' }
    const result = await run({
      parties: { member: noFamilyName, official },
      fields: { title: 'Chief', rank: 'Colonel' },
    })
    expect(result.checked).toHaveLength(4)
    expect(result.failed).toContain('memberHasFamilyName')
  })
})

describe('a rule that reads a row of a list', () => {
  const rows = {
    kind: 'form',
    name: 'rows',
    version: '1.0.0',
    filledBy: 'member',
    parties: {
      member: { label: 'Member', min: 0 },
      official: { label: 'Official', min: 0, filledBy: 'official' },
      helper: { label: 'Helper', min: 0, filledBy: 'helper' },
    },
    fields: {
      rows: {
        type: 'list',
        item: { type: 'fieldset', fields: { note: { type: 'text' }, mark: { type: 'text', filledBy: 'official' } } },
      },
    },
    rules: {
      eachRowHasNote: { expr: 'count(fields.rows, isEmpty(fields.rows.note)) == 0', message: 'Give each note.' },
      eachRowHasMark: { expr: 'count(fields.rows, isEmpty(fields.rows.mark)) == 0', message: 'Give each mark.' },
    },
  } as const
  const checked = async (as?: string[]) => {
    const draft = (await form.load(rows)).fill({} as never, as ? { context: { as } } : undefined)
    return draft
      .validate()
      .rules.rules.map((rule) => rule.ruleId)
      .sort()
  }

  test('takes the owner of the list for its rows and the owner of the field in the row for its value', async () => {
    expect(await checked(['official'])).toEqual([])
    expect(await checked(['member'])).toEqual(['eachRowHasNote'])
    expect(await checked(['member', 'official'])).toEqual(['eachRowHasMark', 'eachRowHasNote'])
  })

  test('a rule on a list whose rows have their own owner takes the owner of the list', async () => {
    const owned = {
      ...rows,
      fields: { rows: { type: 'list', item: { type: 'text', filledBy: 'official' } } },
      rules: { someRows: { expr: 'count(fields.rows) > 0', message: 'Give a row.' } },
    } as const
    const of = async (as: string[]) =>
      (await form.load(owned))
        .fill({} as never, { context: { as } })
        .validate()
        .rules.rules.map((rule) => rule.ruleId)
    expect(await of(['member'])).toEqual(['someRows'])
    expect(await of(['official'])).toEqual([])
  })

  test('a rule that offers a party or a field is checked when the data holds neither', async () => {
    const either = {
      ...rows,
      rules: {
        helperOrRows: { expr: 'isNotEmpty(parties.helper.name) or count(fields.rows) > 0', message: 'Give one.' },
      },
    } as const
    const result = (await form.load(either)).fill({} as never).validate()
    expect(result.rules.rules.filter((rule) => !rule.passed).map((rule) => rule.ruleId)).toEqual(['helperOrRows'])
  })
})

describe('an annex with an owner', () => {
  test('is offered and demanded only in a fill for its role', async () => {
    const forMember = await run({ parties: { member } }, ['member'])
    expect(forMember.open).toContain('annex:proof')
    expect(forMember.open).not.toContain('annex:statement')
    expect(forMember.errors).toEqual([])
    const forOfficial = await run({ parties: { official } }, ['official'])
    expect(forOfficial.open).toContain('annex:statement')
    expect(forOfficial.open).not.toContain('annex:proof')
    expect(forOfficial.errors).toEqual(['annexes.statement'])
  })

  test('is refused in a fill for another role', async () => {
    const result = await run({ parties: { member }, annexes: { statement: file } }, ['member'])
    expect(result.errors).toEqual(['annexes.statement'])
  })
})

describe('an item that no party gives', () => {
  test('can hold a value in a fill for each role, and is offered to each', async () => {
    for (const [as, party] of [
      ['member', { member }],
      ['official', { official }],
    ] as const) {
      const result = await run({ parties: party, fields: { caseNumber: 'C-1' }, annexes: { pamphlet: file } }, [as])
      expect(result.errors.filter((field) => field !== 'annexes.statement')).toEqual([])
      expect((await run({ parties: party }, [as])).open).toEqual(
        expect.arrayContaining(['field:caseNumber', 'annex:pamphlet']),
      )
    }
  })

  test('a form that uses filledBy and gives an annex none, with no form owner, is refused', () => {
    const result = validate({
      kind: 'form',
      name: 'x',
      version: '1.0.0',
      parties: { member: { label: 'Member', filledBy: 'member' } },
      fields: { dob: { type: 'date', filledBy: 'member' } },
      annexes: { pamphlet: { title: 'Pamphlet' } },
    }) as { issues?: ReadonlyArray<{ message: string }> }
    expect(result.issues?.map((issue) => issue.message)).toEqual([
      'This annex has no filledBy, and the form states none. A form that uses filledBy states who gives every annex, or null for an annex that no party gives',
    ])
  })
})

describe('a role that may not exist, named in the fill, with no party in the data', () => {
  test('has its items wait on the party, and the fill is complete without them', async () => {
    const result = await run({ parties: { member } }, ['member', 'helper'])
    expect(result.open).toContain('party:helper')
    expect(result.open).not.toContain('field:helperPhone')
    expect(result.errors).toEqual([])
    const instance = await form.load(definition)
    const batch = instance
      .fill({ parties: { member } } as never, { context: { as: ['member', 'helper'] } })
      .getFillBatch()
    expect(batch.waiting).toMatchObject({ count: 1, on: ['helper'], targets: [{ opens: { parties: ['helper'] } }] })
    const alone = instance.fill({ parties: { member } } as never, { context: { as: ['member'] } }).getFillBatch()
    expect(alone.waiting).toEqual({ count: 0, on: [], targets: [] })
  })

  test('marks a value given for it as waiting on the party, not as out of the fill', async () => {
    const instance = await form.load(definition)
    const state = instance.fill({ parties: { member }, fields: { helperPhone: '5551234567' } } as never).getFillState()
    const item = state.done.find((each) => each.key === 'helperPhone')
    expect(item?.outOfFill).toBeUndefined()
    expect(state.notApplicable.map((each) => each.key)).toContain('helperPhone')
  })

  test('is not offered when the fill does not name it', async () => {
    expect((await run({ parties: { member } }, ['member'])).open).not.toContain('field:helperPhone')
  })
})
