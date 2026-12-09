import { describe, expect, test } from 'vitest'
import { form } from '@/artifacts'

const definition = {
  kind: 'form',
  name: 'petition',
  version: '1.0.0',
  filledBy: 'petitioner',
  parties: {
    petitioner: { label: 'Petitioner', min: 0 },
    employer: { label: 'Employer', min: 0, filledBy: 'employer' },
  },
  defs: { isReligiousWorker: { type: 'boolean', value: "fields.classification == 'religious'" } },
  fields: {
    classification: {
      type: 'enum',
      enum: [{ value: 'religious' }, { value: 'investor' }],
    },
    hires: { type: 'number' },
    alwaysClosed: { type: 'boolean' },
    employerName: { type: 'text', filledBy: 'employer', visible: 'isReligiousWorker', required: 'isReligiousWorker' },
    employerOffice: {
      type: 'fieldset',
      filledBy: 'employer',
      visible: "fields.classification == 'religious'",
      fields: { city: { type: 'text' } },
    },
    employerExempt: { type: 'boolean', filledBy: 'employer', visible: 'isReligiousWorker' },
    exemptionBasis: {
      type: 'text',
      filledBy: 'employer',
      visible: 'isReligiousWorker and fields.employerExempt == true',
    },
    hireCertifier: { type: 'text', filledBy: 'employer', visible: 'fields.hires >= 1' },
    petitionFor: { type: 'enum', enum: [{ value: 'self' }, { value: 'other' }] },
    petitionerEmail: { type: 'text', visible: "fields.petitionFor == 'self'" },
    neverShown: { type: 'text', filledBy: 'employer', visible: 'fields.alwaysClosed == true and false' },
  },
} as const

const stateFor = async (fields: Record<string, unknown>, context: { as: string[]; given?: string[] }) => {
  const parties = {
    employer: { name: 'Grace Chapel' },
    ...(context.given && { petitioner: { name: 'Ana Ruiz' } }),
  }
  const state = (await form.load(definition)).fill({ fields, parties } as never, { context }).getFillState()
  const open = [...state.openRequired, ...state.openOptional].map((item) => item.key)
  return { open, required: state.openRequired.map((item) => item.key) }
}

describe("a condition that reads another person's blank answer", () => {
  test('opens the fields it gates for a fill that cannot give that answer', async () => {
    const { open } = await stateFor({}, { as: ['employer'] })
    expect(open).toEqual(expect.arrayContaining(['employerName', 'employerOffice', 'employerOffice.city']))
    expect(open).toEqual(expect.arrayContaining(['employerExempt', 'hireCertifier']))
  })

  test('does not demand the fields it gates, since the answer is not known', async () => {
    const { required } = await stateFor({}, { as: ['employer'] })
    expect(required).not.toContain('employerName')
  })

  test("still reads the fill's own answers that the condition also reads", async () => {
    expect((await stateFor({ employerExempt: false }, { as: ['employer'] })).open).not.toContain('exemptionBasis')
    expect((await stateFor({ employerExempt: true }, { as: ['employer'] })).open).toContain('exemptionBasis')
  })

  test('stays closed when no answer of the other person can open it', async () => {
    expect((await stateFor({}, { as: ['employer'] })).open).not.toContain('neverShown')
  })

  test("follows the other person's answer when the fill holds that part as given", async () => {
    const closed = await stateFor({ classification: 'investor', hires: 0 }, { as: ['employer'], given: ['petitioner'] })
    expect(closed.open).not.toEqual(expect.arrayContaining(['employerName']))
    expect(closed.open).not.toContain('employerOffice')
    expect(closed.open).not.toContain('hireCertifier')

    const opened = await stateFor(
      { classification: 'religious', hires: 2 },
      { as: ['employer'], given: ['petitioner'] },
    )
    expect(opened.required).toContain('employerName')
    expect(opened.open).toEqual(expect.arrayContaining(['employerOffice', 'hireCertifier']))
  })

  test('closes them as before for a fill of the whole form', async () => {
    const state = (await form.load(definition)).fill({ fields: {} } as never).getFillState()
    const open = [...state.openRequired, ...state.openOptional].map((item) => item.key)
    expect(open).not.toContain('employerName')
    expect(open).not.toContain('hireCertifier')
  })
})

describe('a fill whose party is not in the data yet', () => {
  const waitingFor = async (fields: Record<string, unknown>) => {
    const draft = (await form.load(definition)).fill({ fields } as never, { context: { as: ['employer'] } })
    return Object.fromEntries(draft.getFillBatch().waiting.targets.map((target) => [target.key, target.opens]))
  }

  test("names only the party, not another person's answer, as what opens a field", async () => {
    expect((await waitingFor({})).employerName).toEqual({ parties: ['employer'] })
  })

  test("still names the fill's own answer that keeps a field closed", async () => {
    expect((await waitingFor({ employerExempt: false })).exemptionBasis).toMatchObject({
      parties: ['employer'],
      when: ['isReligiousWorker and fields.employerExempt == true'],
    })
  })
})

describe('a value of a part the fill takes as given', () => {
  const refused = async (fields: Record<string, unknown>) => {
    const parties = { employer: { name: 'Grace Chapel' }, petitioner: { name: 'Ana Ruiz' } }
    const draft = (await form.load(definition)).fill({ fields, parties } as never, {
      context: { as: ['employer'], given: ['petitioner'] },
    })
    return draft.getFillBatch().notApplicable.map((problem) => problem.path)
  }

  test('is not refused when an answer of that part that no box prints is missing', async () => {
    expect(await refused({ classification: 'religious', petitionerEmail: 'ana@example.com' })).toEqual([])
  })

  test("still refuses the fill's own value under a condition that does not hold", async () => {
    expect(await refused({ classification: 'investor', employerName: 'Grace Chapel' })).toEqual(['fields.employerName'])
  })
})

describe("a field held back by the fill's own answer, under a condition that also reads another person's answer", () => {
  const opensOf = async (context?: { as: string[]; given?: string[] }) => {
    const parties = { employer: { name: 'Grace Chapel' }, petitioner: { name: 'Ana Ruiz' } }
    const fields = context?.given ? { classification: 'religious' } : {}
    const draft = (await form.load(definition)).fill({ fields, parties } as never, context && { context })
    return draft.getFillBatch().waiting.targets.find((target) => target.key === 'exemptionBasis')?.opens
  }

  test("names the other person's answer as one that does not hold it back", async () => {
    expect(await opensOf({ as: ['employer'] })).toMatchObject({ outside: ['classification'] })
  })

  test("names none when the fill takes that person's part as given", async () => {
    const opens = await opensOf({ as: ['employer'], given: ['petitioner'] })
    expect(opens).toMatchObject({ when: ['isReligiousWorker and fields.employerExempt == true'] })
    expect(opens).not.toHaveProperty('outside')
  })

  test('names none for a fill of the whole form', async () => {
    const opens = await opensOf()
    expect(opens).toMatchObject({ when: ['isReligiousWorker and fields.employerExempt == true'] })
    expect(opens).not.toHaveProperty('outside')
  })
})
