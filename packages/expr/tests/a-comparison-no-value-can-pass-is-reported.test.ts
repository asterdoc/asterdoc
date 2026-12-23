import { describe, expect, it } from 'vitest'
import { check, createTypeEnv, T, type ExprType } from '../src'

const state: ExprType = { kind: 'string', options: ['CA', 'NY', ' Padded '] }
const env = createTypeEnv(
  {
    'fields.state': state,
    'fields.other': { kind: 'string', options: ['TX'] },
    'fields.level': { kind: 'number', options: [1, 2] },
    'fields.mixed': { kind: 'unknown', options: ['A', 1] },
    'fields.states': T.array(state),
    'fields.name': T.string,
    'fields.age': T.number,
    'fields.member': T.boolean,
    'fields.active': T.boolean,
    'fields.start': T.date,
    'fields.signedAt': T.datetime,
    'fields.price': T.money,
    'fields.home': T.object,
    'fields.items': T.array(T.object),
    'fields.items.state': state,
  },
  undefined,
  ['buyer', 'seller'],
)
const messages = (source: string) => check(source, env).diagnostics.map((diagnostic) => diagnostic.message)

describe('An enum compared with a literal that is not one of its options', () => {
  it.each([
    "fields.state == 'Californa'",
    "fields.state != 'Californa'",
    "'Californa' == fields.state",
    "fields.state in ['CA', 'Californa']",
    "fields.state not in ['Californa']",
    "'Californa' in fields.states",
    "contains(fields.states, 'Californa')",
    "count(fields.items, fields.items.state == 'Californa') > 0",
  ])('%s is reported with the options', (source) => {
    expect(messages(source)).toEqual([
      expect.stringMatching(/^'Californa' is not an option of fields\.\S+; its options are 'CA', 'NY', ' Padded '$/),
    ])
  })

  it('reports a padded option written without its spaces', () => {
    expect(messages("fields.state == 'Padded'")).toHaveLength(1)
    expect(messages("fields.state == ' Padded '")).toEqual([])
  })

  it('reports a number outside a numeric or mixed enum', () => {
    expect(messages('fields.level == 3')).toHaveLength(1)
    expect(messages('fields.mixed == 2')).toHaveLength(1)
  })

  it('names isEmpty for a comparison with an empty string', () => {
    expect(messages("fields.state == ''")[0]).toContain('test it with isEmpty()')
  })

  it.each([
    "fields.state == 'CA'",
    'fields.state == null',
    "fields.state in ['CA', null]",
    "'NY' in fields.states",
    "contains(fields.states, 'CA')",
    'fields.level == 2',
    "fields.mixed == 'A' or fields.mixed == 1",
    'fields.state == fields.other',
    'fields.state == fields.name',
    "lower(fields.state) == 'ca'",
    "coalesce(fields.state, 'none') == 'none'",
    "(fields.member ? fields.state : fields.other) == 'TX'",
  ])('%s is accepted', (source) => {
    expect(messages(source)).toEqual([])
  })
})

describe('A comparison of kinds that are never equal', () => {
  it.each([
    ["fields.age == '20'", "fields.age is number and '20' is string, so they are never equal"],
    ["fields.member == 'true'", "fields.member is boolean and 'true' is string, so they are never equal"],
    ['fields.name == fields.age', 'fields.name is string and fields.age is number, so they are never equal'],
    [
      'fields.start == fields.signedAt',
      'fields.start is date and fields.signedAt is datetime, so they are never equal',
    ],
    [
      "fields.states == 'CA'",
      "fields.states is array<string> and 'CA' is string, so they are never equal. Test a list with 'in', such as x in fields.states",
    ],
    ["fields.start == 'tomorrow'", 'Expected a canonical date (YYYY-MM-DD), got "tomorrow"'],
  ])('%s is reported', (source, message) => {
    expect(messages(source)).toEqual([message])
  })

  it.each([
    "fields.start == '2026-01-01'",
    'fields.start == today()',
    'fields.name == fields.start',
    'fields.price == fields.home',
    'fields.age == null',
    "fields.items[0].anything == 'x'",
  ])('%s is accepted', (source) => {
    expect(messages(source)).toEqual([])
  })
})

describe("'not' before a comparison", () => {
  it.each([
    ["not fields.state == 'CA'", 'not (… == …), or use !='],
    ["not fields.state in ['CA']", 'not (… in …), or use not in'],
    ['not fields.age > 5', 'not (… > …)'],
  ])('%s is reported with the fix', (source, fix) => {
    expect(messages(source)).toHaveLength(1)
    expect(messages(source)[0]).toContain(fix)
  })

  it.each([
    "not (fields.state == 'CA')",
    "fields.state not in ['CA']",
    'not fields.member == fields.active',
    'not fields.member and fields.active',
  ])('%s is accepted', (source) => {
    expect(messages(source)).toEqual([])
  })
})

describe('A role function', () => {
  it.each(['partyCount', 'signedCount', 'allSigned', 'anySigned', 'partyType'])(
    '%s reports a role the artifact does not declare',
    (name) => {
      expect(messages(`${name}('byuer')`)).toEqual([
        `${name}: the artifact has no party role "byuer"; the roles are buyer, seller`,
      ])
      expect(messages(`${name}('buyer')`)).toEqual([])
    },
  )

  it('is not checked when the environment does not say which roles exist', () => {
    expect(check("partyCount('byuer') > 0", createTypeEnv({})).diagnostics).toEqual([])
  })
})
