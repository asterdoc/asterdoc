import { describe, expect, test } from 'vitest'
import { form } from '@/artifacts'
import { runFormTests } from '@/artifacts/form/form-tests'
import { validate } from '@/validation/artifact'

const definition = {
  kind: 'form',
  name: 'exam',
  version: '1.0.0',
  filledBy: 'applicant',
  parties: {
    applicant: { label: 'Applicant' },
    surgeon: { label: 'Surgeon', filledBy: 'surgeon' },
    clerk: { label: 'Clerk', min: 0, filledBy: 'clerk' },
  },
  fields: {
    vaccinationOnly: { type: 'boolean', required: true },
    dob: { type: 'date', required: true },
    examDate: { type: 'date', required: true, filledBy: 'surgeon' },
    findings: { type: 'text', required: '!fields.vaccinationOnly', filledBy: 'surgeon' },
    clerkNote: { type: 'text', filledBy: 'clerk' },
  },
  rules: {
    examAfterBirth: {
      expr: 'isEmpty(fields.examDate) or isEmpty(fields.dob) or fields.examDate > fields.dob',
      message: 'The exam is after the date of birth.',
    },
  },
} as const

const applicant = { id: 'applicant-0', name: 'Ana Lopez' }
const surgeon = { id: 'surgeon-0', name: 'Jo Smith' }

const check = async (data: Record<string, unknown>, context?: { as?: string[]; given?: string[] }) => {
  const instance = await form.load(definition)
  const result = instance.fill(data as never, context ? { context } : undefined).validate()
  return [
    ...result.errors.map((error) => `${error.field}: ${error.message}`),
    ...result.rules.errors.map((rule) => `rules.${rule.ruleId}`),
  ]
}

const applicantPart = { vaccinationOnly: false, dob: '1999-04-02' }

describe('a fill that takes the part of another role as given', () => {
  test('holds the given part and is valid with its own part', async () => {
    expect(
      await check(
        { parties: { applicant, surgeon }, fields: { ...applicantPart, examDate: '2026-05-01', findings: 'None' } },
        { as: ['surgeon'], given: ['applicant'] },
      ),
    ).toEqual([])
  })

  test('refuses the same data when the role is not given', async () => {
    const errors = await check(
      { parties: { applicant, surgeon }, fields: { ...applicantPart, examDate: '2026-05-01', findings: 'None' } },
      { as: ['surgeon'] },
    )
    expect(errors.some((error) => error.startsWith('fields.dob: This field belongs to Applicant'))).toBe(true)
    expect(errors.some((error) => error.startsWith('parties.applicant: This party belongs to Applicant'))).toBe(true)
  })

  test('does not demand the given part', async () => {
    expect(
      await check(
        { parties: { surgeon }, fields: { vaccinationOnly: true, examDate: '2026-05-01' } },
        { as: ['surgeon'], given: ['applicant'] },
      ),
    ).toEqual([])
  })

  test('evaluates a condition of its own part on the given answer', async () => {
    const data = (vaccinationOnly: boolean) => ({
      parties: { applicant, surgeon },
      fields: { vaccinationOnly, dob: '1999-04-02', examDate: '2026-05-01' },
    })
    const context = { as: ['surgeon'], given: ['applicant'] }
    expect(await check(data(true), context)).toEqual([])
    expect(await check(data(false), context)).toEqual(['fields.findings: Missing required field: fields.findings'])
  })

  test('checks a rule that reads the given part, and skips it when the role is not given', async () => {
    const fields = { examDate: '1990-01-01', findings: 'None' }
    expect(
      await check(
        { parties: { applicant, surgeon }, fields: { ...applicantPart, ...fields } },
        { as: ['surgeon'], given: ['applicant'] },
      ),
    ).toEqual(['rules.examAfterBirth'])
    expect(await check({ parties: { surgeon }, fields }, { as: ['surgeon'] })).toEqual([])
  })

  test('still refuses a value of a role that is neither filled for nor given', async () => {
    const errors = await check(
      {
        parties: { applicant, surgeon },
        fields: { ...applicantPart, examDate: '2026-05-01', findings: 'None', clerkNote: 'Seen' },
      },
      { as: ['surgeon'], given: ['applicant'] },
    )
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('fields.clerkNote: This field belongs to Clerk (clerk)')
  })

  test('does not offer the items of a given role as open items', async () => {
    const instance = await form.load(definition)
    const state = instance
      .fill({} as never, { context: { as: ['surgeon'], given: ['applicant'] } })
      .getFillState({ includeOptional: true })
    expect(state.candidates.map((target) => target.key).sort()).toEqual(['examDate', 'findings', 'surgeon'])
  })

  test('needs fill roles, and roles that the form has', async () => {
    const instance = await form.load(definition)
    expect(() => instance.fill({} as never, { context: { given: ['applicant'] } })).toThrow(
      'Invalid context.given. It names the roles whose data a fill for other roles reads, so it needs context.as.',
    )
    expect(() => instance.fill({} as never, { context: { as: ['surgeon'], given: ['surgeon'] } })).toThrow(
      'Invalid context.given. "surgeon": named in context.as too. A role is filled for, or given, not both.',
    )
    expect(() => instance.fill({} as never, { context: { as: ['surgeon'], given: ['nurse'] } })).toThrow(
      'Unknown given role "nurse": not a party role of this form.',
    )
  })
})

describe('the limits of a given role', () => {
  const mixed = {
    kind: 'form',
    name: 'mixed',
    version: '1.0.0',
    filledBy: 'a',
    parties: {
      a: { label: 'Alpha' },
      b: { label: 'Beta', min: 0, filledBy: 'b' },
      c: { label: 'Gamma', min: 0, filledBy: 'c' },
    },
    fields: {
      aText: { type: 'text' },
      bText: { type: 'text', filledBy: 'b' },
      cFlag: { type: 'boolean', filledBy: 'c' },
      shared: { type: 'text', filledBy: ['b', 'c'] },
      box: { type: 'fieldset', filledBy: 'c', fields: { x: { type: 'text', filledBy: 'b' } } },
      rows: {
        type: 'list',
        item: { type: 'fieldset', fields: { amount: { type: 'number' }, note: { type: 'text', filledBy: 'c' } } },
      },
    },
    rules: {
      betaTextGiven: { expr: 'isNotEmpty(fields.bText)', message: 'Give the text of Beta.' },
      firstNoteGiven: { expr: 'isNotEmpty(fields.rows[0].note)', message: 'Give the note of row 1.' },
      someoneCounted: { expr: 'partyCount(fields.aText) >= 0 and isNotEmpty(fields.aText)', message: 'Give the text.' },
    },
  } as const
  const a = { id: 'a-0', name: 'Al A' }
  const b = { id: 'b-0', name: 'Bo B' }
  const c = { id: 'c-0', name: 'Cy C' }
  const run = async (data: Record<string, unknown>, context?: { as: string[]; given?: string[] }) => {
    const instance = await form.load(mixed)
    const result = instance.fill(data as never, context ? { context } : undefined).validate()
    return [
      ...result.errors.map((error) => `${error.field}: ${error.message}`),
      ...result.rules.errors.map((rule) => `rules.${rule.ruleId}`),
    ]
  }

  test('refuses a false answer of a role that is neither filled for nor given', async () => {
    const errors = await run({ parties: { a, b }, fields: { aText: 'x', cFlag: false } }, { as: ['a'], given: ['b'] })
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('fields.cFlag: This field belongs to Gamma (c)')
  })

  test('takes a shared field whose given owner is in the data and whose fill owner is not', async () => {
    const data = { parties: { a, b }, fields: { aText: 'x', bText: 'y', shared: 'z' } }
    const errors = await run(data, { as: ['a', 'c'], given: ['b'] })
    expect(errors.filter((error) => error.startsWith('fields.'))).toEqual([])
    expect((await run(data, { as: ['a', 'c'] })).filter((error) => error.startsWith('fields.shared'))).toHaveLength(1)
  })

  test('refuses a value of a given role that the data has no party of', async () => {
    const errors = await run({ parties: { a }, fields: { aText: 'x', bText: 'y' } }, { as: ['a'], given: ['b'] })
    expect(errors).toEqual([
      'fields.bText: This field belongs to Beta (b), and the data has no such party. Add the party, or remove the value.',
    ])
  })

  test('does not offer the items of a given role that the data has no party of', async () => {
    const instance = await form.load(mixed)
    const state = instance
      .fill({ parties: { a } } as never, { context: { as: ['a'], given: ['b'] } })
      .getFillState({ includeOptional: true })
    expect(state.candidates.map((target) => target.key).sort()).toEqual(['aText', 'rows'])
  })

  test('does not check a rule that reads only the part of a given role', async () => {
    const data = { parties: { a, b }, fields: { aText: 'x' } }
    expect(await run(data, { as: ['a'], given: ['b'] })).toEqual([])
    expect(await run(data, { as: ['a', 'b'] })).toEqual(['rules.betaTextGiven'])
  })

  test('places the refusal on the value and names its owner, not the owner of the fieldset', async () => {
    const errors = await run({ parties: { a, b }, fields: { aText: 'x', box: { x: '1' } } }, { as: ['a'] })
    expect(errors.filter((error) => error.startsWith('fields.box'))).toEqual([
      'fields.box.x: This field belongs to Beta (b), and this fill is for Alpha (a). Remove the value, or fill for b too.',
    ])
  })

  test('a rule that reads a row child by its index goes with the owner of the child', async () => {
    const data = { parties: { a }, fields: { aText: 'x', rows: [{ amount: 1 }] } }
    expect(await run(data, { as: ['a'] })).toEqual([])
    expect(await run({ ...data, parties: { a, c } }, { as: ['a', 'c'] })).toEqual(['rules.firstNoteGiven'])
  })

  test('a rule whose party function takes a computed role is checked only in a fill for every role', async () => {
    const data = { parties: { a }, fields: {} }
    expect(await run(data, { as: ['a'] })).toEqual([])
    expect(await run(data, { as: ['a', 'b', 'c'] })).toContain('rules.someoneCounted')
  })
})

describe('an artifact test that takes a role as given and names no fill roles', () => {
  test('is refused', () => {
    const result = validate({
      ...definition,
      tests: [{ name: 'given alone', input: {}, context: { given: ['applicant'] }, expect: { valid: true } }],
    }) as { issues?: ReadonlyArray<{ message: string }> }
    expect((result.issues ?? []).map((issue) => issue.message)).toEqual([
      'Test "given alone" takes roles as given and names no roles to fill for. Add context.as',
    ])
  })
})

describe('an artifact test that takes a role as given', () => {
  const withTest = (given: string[]) => ({
    ...definition,
    tests: [
      {
        name: 'surgeon part on the applicant answers',
        input: {
          parties: { applicant, surgeon },
          fields: { ...applicantPart, examDate: '2026-05-01', findings: 'None' },
        },
        context: { as: ['surgeon'], given },
        expect: { valid: true },
      },
    ],
  })

  test('passes with the given role, and names a role the form does not have', async () => {
    const valid = withTest(['applicant'])
    expect(runFormTests(valid as never, await form.load(valid)).passed).toBe(true)
    const result = validate(withTest(['nurse'])) as { issues?: ReadonlyArray<{ message: string }> }
    expect((result.issues ?? []).map((issue) => issue.message)).toEqual([
      'Test "surgeon part on the applicant answers" takes as given "nurse", which is not a party role of this form',
    ])
  })
})

describe('a rule that reads a value inside a list by its index', () => {
  const nested = {
    kind: 'form',
    name: 'nested',
    version: '1.0.0',
    filledBy: 'a',
    parties: {
      a: { label: 'Alpha' },
      b: { label: 'Beta', min: 0, filledBy: 'b' },
      d: { label: 'Delta', min: 0, filledBy: 'd' },
    },
    fields: {
      rows: {
        type: 'list',
        filledBy: 'd',
        item: {
          type: 'fieldset',
          fields: {
            deep: { type: 'fieldset', filledBy: 'b', fields: { leaf: { type: 'text', filledBy: 'd' } } },
            note: { type: 'text', filledBy: 'a' },
          },
        },
      },
    },
    rules: {
      leafIsGood: {
        expr: "isEmpty(fields.rows[0].deep.leaf) or fields.rows[0].deep.leaf != 'bad'",
        message: 'The first leaf is bad.',
      },
      noteIsGood: { expr: "isEmpty(fields.rows[0].note) or fields.rows[0].note != 'bad'", message: 'The note is bad.' },
      rowsAndNote: {
        expr: "count(fields.rows) < 2 or fields.rows[0].note != 'bad'",
        message: 'Two rows and a bad note.',
      },
    },
  } as const
  const a = { id: 'a-0', name: 'Al A' }
  const d = { id: 'd-0', name: 'Di D' }
  const failed = async (context: { as: string[]; given?: string[] }) => {
    const instance = await form.load(nested)
    const data = { parties: { a, d }, fields: { rows: [{ deep: { leaf: 'bad' }, note: 'bad' }, { note: 'x' }] } }
    return instance
      .fill(data as never, { context })
      .validate()
      .rules.errors.map((rule) => rule.ruleId)
      .sort()
  }

  test('goes with the owner of the value, not with the owners of the list and the fieldsets around it', async () => {
    expect(await failed({ as: ['d'], given: ['a'] })).toEqual(['leafIsGood', 'rowsAndNote'])
    expect(await failed({ as: ['a'], given: ['d'] })).toEqual(['noteIsGood', 'rowsAndNote'])
  })

  test('is not checked in a fill that names neither the owner nor a given role for it', async () => {
    const instance = await form.load(nested)
    const draft = instance.fill({ parties: { a }, fields: {} } as never, { context: { as: ['a'] } })
    expect(draft.validate().rules.errors).toEqual([])
  })
})

describe('a default of a field that the fill cannot give', () => {
  const defaults = {
    kind: 'form',
    name: 'defaults',
    version: '1.0.0',
    filledBy: 'a',
    parties: {
      a: { label: 'Alpha' },
      b: { label: 'Beta', min: 0, filledBy: 'b' },
      c: { label: 'Gamma', filledBy: 'c' },
    },
    fields: {
      aFlag: { type: 'boolean', default: false },
      bFlag: { type: 'boolean', default: false, filledBy: 'b' },
      cText: { type: 'text', default: 'hello', filledBy: 'c' },
      cBox: { type: 'fieldset', filledBy: 'c', fields: { inner: { type: 'boolean', default: true } } },
    },
  } as const
  const a = { id: 'a-0', name: 'Al A' }
  const b = { id: 'b-0', name: 'Bo B' }
  const c = { id: 'c-0', name: 'Cy C' }
  const draftOf = async (parties: Record<string, unknown>, context?: { as: string[]; given?: string[] }) =>
    (await form.load(defaults)).fill({ parties } as never, context ? { context } : undefined)

  test('is not applied for a role outside the fill, and is not refused', async () => {
    const draft = await draftOf({ a }, { as: ['a'] })
    expect(draft.validate().errors).toEqual([])
    expect(draft.fields).toEqual({ aFlag: false })
  })

  test('is not applied for a role that the data has no party of, with no roles named', async () => {
    const draft = await draftOf({ a, c })
    expect(draft.validate().errors).toEqual([])
    expect(draft.fields).toEqual({ aFlag: false, cText: 'hello', cBox: { inner: true } })
  })

  test('is applied when the party of the role is in the data, and for a given role', async () => {
    expect((await draftOf({ a, b, c })).fields).toEqual({
      aFlag: false,
      bFlag: false,
      cText: 'hello',
      cBox: { inner: true },
    })
    const given = await draftOf({ a, c }, { as: ['a'], given: ['c'] })
    expect(given.validate().errors).toEqual([])
    expect(given.fields).toEqual({ aFlag: false, cText: 'hello', cBox: { inner: true } })
  })
})

describe('the rules a fill for named roles does not check', () => {
  const draftOf = async (context?: { as: string[]; given?: string[] }) =>
    (await form.load(definition)).fill({ parties: { surgeon } } as never, context ? { context } : undefined)

  test('are reported with the roles that would make each checked', async () => {
    expect((await draftOf({ as: ['surgeon'] })).validate().rules.notChecked).toEqual([
      { ruleId: 'examAfterBirth', reason: 'outside', roles: ['applicant'] },
    ])
    expect((await draftOf({ as: ['surgeon'] })).getFillState().rules.notChecked).toEqual([
      { ruleId: 'examAfterBirth', reason: 'outside', roles: ['applicant'] },
    ])
  })

  test('are none when the fill covers each role a rule reads, and when no roles are named', async () => {
    expect((await draftOf({ as: ['surgeon'], given: ['applicant'] })).validate().rules.notChecked).toBeUndefined()
    expect((await draftOf()).validate().rules.notChecked).toBeUndefined()
  })
})
