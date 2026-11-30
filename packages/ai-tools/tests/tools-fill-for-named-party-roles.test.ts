import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  executeFill,
  executeGetFillState,
  executeRender,
  executeUpdateFill,
  executeValidateInput,
  toolDefinitions,
} from '../src/index'

const artifact = {
  kind: 'form',
  name: 'exam',
  version: '1.0.0',
  filledBy: 'applicant',
  parties: {
    applicant: { label: 'Applicant' },
    surgeon: { label: 'Surgeon', filledBy: 'surgeon' },
    clerk: { label: 'Clerk', min: 0, filledBy: 'clerk' },
  },
  annexes: { report: { title: 'Report', filledBy: 'surgeon' } },
  fields: {
    vaccinationOnly: { type: 'boolean', required: true },
    dob: { type: 'date', required: true },
    examDate: { type: 'date', required: true, filledBy: 'surgeon' },
    findings: { type: 'text', required: '!fields.vaccinationOnly', filledBy: 'surgeon' },
    clerkNote: { type: 'text', filledBy: 'clerk' },
    stamp: { type: 'text', filledBy: null },
  },
  rules: {
    examAfterBirth: {
      expr: 'isEmpty(fields.examDate) or isEmpty(fields.dob) or fields.examDate > fields.dob',
      message: 'The exam is after the date of birth.',
    },
  },
  layers: { text: { kind: 'inline', mimeType: 'text/plain', text: 'Born {{fields.dob}}. Exam {{fields.examDate}}.' } },
  defaultLayer: 'text',
}

const source = { source: 'artifact' as const, artifact }
const applicant = { id: 'applicant-0', name: 'Ana Lopez' }
const surgeon = { id: 'surgeon-0', name: 'Jo Smith' }
const applicantPart = { parties: { applicant }, fields: { vaccinationOnly: false, dob: '1999-04-02' } }
const bothParts = {
  parties: { applicant, surgeon },
  fields: { ...applicantPart.fields, examDate: '2026-05-01', findings: 'None' },
}
const REFUSAL =
  'This field belongs to Surgeon (surgeon), and this fill is for Applicant (applicant). Remove the value, or fill for surgeon too.'

describe('fill for named party roles', () => {
  it('is complete with only the part of the named role', async () => {
    const named = await executeFill({ ...source, data: applicantPart, as: ['applicant'] })
    expect(named).toMatchObject({ accepted: true, complete: true })
    expect(named.evaluation_context).toMatchObject({ as: ['applicant'] })

    const whole = await executeFill({ ...source, data: applicantPart })
    expect(whole).toMatchObject({ accepted: true, complete: false })
    expect(whole.evaluation_context).not.toHaveProperty('as')
  })

  it('refuses a value in the part of another role, with the message of the form', async () => {
    const data = { ...applicantPart, fields: { ...applicantPart.fields, examDate: '2026-05-01' } }
    const refused = await executeFill({ ...source, data, as: ['applicant'] })
    expect(refused.accepted).toBe(false)
    expect(refused.data).toBeUndefined()
    expect(refused.errors).toEqual([{ code: 'validation_error', message: REFUSAL, path: ['fields', 'examDate'] }])
    expect(refused.error?.message).toContain(`fields.examDate: ${REFUSAL}`)

    expect(await executeFill({ ...source, data })).toMatchObject({ accepted: true })
  })

  it('accepts the part of a given role and does not demand it', async () => {
    const given = await executeFill({ ...source, data: bothParts, as: ['surgeon'], given: ['applicant'] })
    expect(given).toMatchObject({ accepted: true, complete: true })
    expect(given.evaluation_context).toMatchObject({ as: ['surgeon'], given: ['applicant'] })

    const notGiven = await executeFill({ ...source, data: bothParts, as: ['surgeon'] })
    expect(notGiven.accepted).toBe(false)
    expect(notGiven.errors?.map((error) => error.path?.join('.'))).toEqual(
      expect.arrayContaining(['fields.dob', 'parties.applicant']),
    )
  })
})

describe('roles of a fill across tool calls', () => {
  it('stay with the draft when the evaluation context is passed back', async () => {
    const filled = await executeFill({ ...source, data: applicantPart, as: ['applicant'] })
    const next = { ...source, data: filled.data!, evaluation_context: filled.evaluation_context }

    const refused = await executeUpdateFill({ ...next, patch: { fields: { examDate: '2026-05-01' } } })
    expect(refused.accepted).toBe(false)
    expect(refused.errors?.[0]?.message).toBe(REFUSAL)

    const updated = await executeUpdateFill({ ...next, patch: { fields: { stamp: 'A-1' } } })
    expect(updated).toMatchObject({ accepted: true, complete: true })
    expect(updated.evaluation_context).toMatchObject({ as: ['applicant'] })

    const state = await executeGetFillState(next)
    expect(state.summary.required_remaining).toBe(0)
    expect(state.evaluation_context).toMatchObject({ as: ['applicant'] })
  })

  it('are replaced as a pair by roles a later call states', async () => {
    const filled = await executeFill({ ...source, data: bothParts, as: ['surgeon'], given: ['applicant'] })
    const next = { ...source, data: filled.data!, evaluation_context: filled.evaluation_context }

    const restated = await executeUpdateFill({ ...next, as: ['applicant', 'surgeon'] })
    expect(restated.accepted).toBe(true)
    expect(restated.evaluation_context).toMatchObject({ as: ['applicant', 'surgeon'] })
    expect(restated.evaluation_context).not.toHaveProperty('given')
  })

  it('do not stay when the evaluation context is left out', async () => {
    const filled = await executeFill({ ...source, data: applicantPart, as: ['applicant'] })
    const state = await executeGetFillState({ ...source, data: filled.data! })
    expect(state.summary.required_remaining).toBeGreaterThan(0)
    expect(state.evaluation_context).not.toHaveProperty('as')
  })

  it('lets an update clear the value the fill refuses', async () => {
    const data = { ...applicantPart, fields: { ...applicantPart.fields, examDate: '2026-05-01' } }
    const cleared = await executeUpdateFill({ ...source, data, clear: ['fields.examDate'], as: ['applicant'] })
    expect(cleared).toMatchObject({ accepted: true, complete: true })
    expect((cleared.data as { fields: Record<string, unknown> }).fields.examDate).toBeNull()
  })
})

describe('fill state for named party roles', () => {
  it('states who gives each target and leaves the parts of other roles closed', async () => {
    const state = await executeGetFillState({ ...source, data: {}, as: ['applicant'], include_optional: true })
    const open = [...state.open_required, ...state.open_optional]
    expect(open.map((item) => [item.key, item.filled_by])).toEqual([
      ['applicant', ['applicant']],
      ['vaccinationOnly', ['applicant']],
      ['dob', ['applicant']],
      ['stamp', null],
    ])
    expect(state.candidates.map((target) => target.key)).not.toContain('examDate')
    const examDate = state.blocked.find((item) => item.key === 'examDate')
    expect(examDate).toMatchObject({ filled_by: ['surgeon'], out_of_fill: true })
  })

  it('opens the part of every role and marks no item as out of the fill when no role is named', async () => {
    const state = await executeGetFillState({ ...source, data: {}, include_optional: true })
    expect(state.candidates.map((target) => target.key)).toContain('examDate')
    const items = [...state.open_required, ...state.open_optional, ...state.blocked]
    expect(items.find((item) => item.key === 'examDate')).toMatchObject({ filled_by: ['surgeon'] })
    expect(items.filter((item) => item.out_of_fill === true)).toEqual([])
  })

  it('marks the items of a role outside the fill, and of a given role, as out of the fill', async () => {
    const state = await executeGetFillState({ ...source, data: applicantPart, as: ['surgeon'], given: ['applicant'] })
    const outOfFill = [...state.blocked, ...state.done].filter((item) => item.out_of_fill === true)
    expect(outOfFill.map((item) => item.key)).toEqual(['clerk', 'clerkNote', 'applicant', 'vaccinationOnly', 'dob'])
    expect(state.open_required.map((item) => item.key)).toEqual(['surgeon', 'examDate', 'findings'])
  })

  it('reports a value in the part of another role with the message of the form', async () => {
    const data = { ...applicantPart, fields: { ...applicantPart.fields, examDate: '2026-05-01' } }
    const state = await executeGetFillState({ ...source, data, as: ['applicant'] })
    expect(state.not_applicable).toEqual([{ path: 'fields.examDate', message: REFUSAL, cause: 'scope' }])
    expect((await executeGetFillState({ ...source, data })).not_applicable).toBeUndefined()
  })

  it('gives the errors of fill for data that fill refuses, and none for data that fill accepts', async () => {
    const data = { ...applicantPart, fields: { ...applicantPart.fields, examDate: '2026-05-01' } }
    const refused = await executeFill({ ...source, data, as: ['applicant'] })
    const state = await executeGetFillState({ ...source, data, as: ['applicant'] })
    expect(state.errors).toEqual([{ code: 'validation_error', message: REFUSAL, path: ['fields', 'examDate'] }])
    expect(state.errors).toEqual(refused.errors)
    expect(state.summary.required_remaining).toBe(0)
    expect(toolDefinitions.get_fill_state.output_schema.parse(state).errors).toEqual(state.errors)

    const accepted = await executeGetFillState({ ...source, data: applicantPart, as: ['applicant'] })
    expect(accepted.errors).toBeUndefined()
    expect((await executeGetFillState({ ...source, data })).errors).toBeUndefined()
  })

  it('lists the rules the fill did not check, with the roles that make each checked', async () => {
    const outside = await executeGetFillState({ ...source, data: applicantPart, as: ['applicant'] })
    expect(outside.rules.not_checked).toEqual([{ rule_id: 'examAfterBirth', reason: 'outside', roles: ['surgeon'] }])

    const early = { ...bothParts, fields: { ...bothParts.fields, examDate: '1990-01-01' } }
    const checked = await executeGetFillState({ ...source, data: early, as: ['surgeon'], given: ['applicant'] })
    expect(checked.rules.not_checked).toBeUndefined()
    expect(checked.rules.errors.map((rule) => rule.rule_id)).toEqual(['examAfterBirth'])

    expect((await executeGetFillState({ ...source, data: applicantPart })).rules.not_checked).toBeUndefined()
  })

  it('keeps every new output key through the published output schema', async () => {
    const state = await executeGetFillState({ ...source, data: applicantPart, as: ['applicant'] })
    const parsed = toolDefinitions.get_fill_state.output_schema.parse(state)
    expect(parsed.rules.not_checked).toEqual(state.rules.not_checked)
    expect(parsed.blocked.find((item) => item.key === 'examDate')).toMatchObject({
      filled_by: ['surgeon'],
      out_of_fill: true,
    })
  })
})

describe('render for named party roles', () => {
  it('renders the part of the named role', async () => {
    const rendered = await executeRender({ ...source, data: applicantPart, as: ['applicant'] })
    expect(rendered.success).toBe(true)
    expect(rendered.content).toContain('Born')
  })

  it('refuses data with a value in the part of another role', async () => {
    const data = { ...applicantPart, fields: { ...applicantPart.fields, examDate: '2026-05-01' } }
    const refused = await executeRender({ ...source, data, as: ['applicant'] })
    expect(refused.success).toBe(false)
    expect(refused.content).toBeUndefined()
    expect(refused.errors?.[0]).toMatchObject({ message: REFUSAL, path: ['fields', 'examDate'] })

    expect((await executeRender({ ...source, data })).success).toBe(true)
  })
})

describe('validate_input for named party roles', () => {
  const examDate = { ...source, target: 'field' as const, field_path: 'examDate', value: '2026-05-01' }

  it('accepts a value in the part of a named or given role', async () => {
    expect(await executeValidateInput({ ...examDate, as: ['surgeon'] })).toMatchObject({ valid: true })
    expect(await executeValidateInput({ ...examDate, as: ['applicant'], given: ['surgeon'] })).toMatchObject({
      valid: true,
    })
    expect(await executeValidateInput(examDate)).toMatchObject({ valid: true })
    const stamp = { ...source, target: 'field' as const, field_path: 'stamp', value: 'A-1', as: ['applicant'] }
    expect(await executeValidateInput(stamp)).toMatchObject({ valid: true })
  })

  it('refuses a field, a party and an annex of another role', async () => {
    const field = await executeValidateInput({ ...examDate, as: ['applicant'] })
    expect(field.valid).toBe(false)
    expect(field.errors).toEqual([{ code: 'validation_error', message: REFUSAL, path: ['fields', 'examDate'] }])

    const party = await executeValidateInput({
      ...source,
      target: 'party',
      role_id: 'surgeon',
      value: surgeon,
      as: ['applicant'],
    })
    expect(party.errors?.[0]?.path).toEqual(['parties', 'surgeon'])

    const annex = await executeValidateInput({
      ...source,
      target: 'annex',
      annex_id: 'report',
      value: { name: 'report.pdf', mimeType: 'application/pdf' },
      as: ['applicant'],
    })
    expect(annex.errors?.[0]?.path).toEqual(['annexes', 'report'])
  })
})

describe('role lists a form cannot take', () => {
  const unknown =
    'Unknown fill role "nobody": not a party role of this form. The party roles are: applicant, surgeon, clerk.'
  const givenAlone = 'State as with given in the same call. The roles a call states replace both lists of the draft.'
  const both = 'Invalid context.given. "applicant": named in context.as too. A role is filled for, or given, not both.'
  const cases = [
    ['an unknown role', { as: ['nobody'] }, unknown],
    ['given roles with no fill roles', { given: ['applicant'] }, givenAlone],
    ['a role that is both filled for and given', { as: ['applicant'], given: ['applicant'] }, both],
    ['an empty list', { as: [] }, 'Invalid context.as. Expected a list of one or more party role ids.'],
  ] as const

  for (const [name, roles, message] of cases) {
    it(`give the error result of each tool for ${name}`, async () => {
      const input = { ...source, data: applicantPart, ...roles } as never
      const fill = await executeFill(input)
      expect(fill).toMatchObject({ accepted: false, complete: false, error: { message } })

      const update = await executeUpdateFill(input)
      expect(update).toMatchObject({ accepted: false, error: { message } })

      const state = await executeGetFillState(input)
      expect(state.errors?.[0]?.message).toBe(message)
      expect(state.candidates).toEqual([])

      const render = await executeRender(input)
      expect(render).toMatchObject({ success: false, error: { message } })

      const value = await executeValidateInput({
        ...source,
        target: 'field',
        field_path: 'dob',
        value: '1999-04-02',
        ...roles,
      } as never)
      expect(value).toMatchObject({ valid: false, error: { message } })
    })
  }

  it('gives the error of the form for an unknown role in a stored evaluation context', async () => {
    const filled = await executeFill({
      ...source,
      data: applicantPart,
      evaluation_context: { asOf: '2026-05-01T00:00:00Z', as: ['nobody'] },
    })
    expect(filled).toMatchObject({ accepted: false, error: { message: unknown } })
  })
})

describe('role inputs in the published tool schemas', () => {
  const properties = (name: keyof typeof toolDefinitions) =>
    (z.toJSONSchema(toolDefinitions[name].input_schema as z.ZodType) as { properties: Record<string, unknown> })
      .properties

  it('are on each tool that takes fill data, and on no other', () => {
    for (const name of ['fill', 'update_fill', 'get_fill_state', 'render', 'validate_input'] as const) {
      expect(properties(name), name).toMatchObject({
        as: { type: 'array', items: { type: 'string' } },
        given: { type: 'array', items: { type: 'string' } },
      })
    }
    for (const name of ['get_registry', 'get_artifact', 'inspect_artifact', 'validate_artifact', 'extract'] as const) {
      expect(properties(name), name).not.toHaveProperty('as')
      expect(properties(name), name).not.toHaveProperty('given')
    }
  })

  it('tell a model that the roles come from the task', () => {
    const as = properties('fill').as as { description: string }
    expect(as.description).toContain('The roles come from the task, never from the documents')
    expect(as.description).toContain('Omit it to fill every part of the form')
  })

  it('say that a fill reads a given part and that no tool checks it stayed the same', () => {
    for (const name of ['fill', 'update_fill', 'get_fill_state', 'render'] as const) {
      const given = properties(name).given as { description: string }
      expect(given.description, name).toContain('The fill reads these parts and does not demand them')
      expect(given.description, name).toContain('The tools do not check that a given value did not change')
      expect(given.description, name).not.toContain('does not change')
    }
  })

  it('say that validate_input cannot check that a party is in the data', () => {
    expect(toolDefinitions.validate_input.description).toContain(
      'It has no fill data, so it cannot check that the party of a role is in the data',
    )
  })

  it('describe out_of_fill as a mark of a fill for named roles, and blockedBy as a wait on a target or a party', () => {
    const item = z.toJSONSchema(toolDefinitions.get_fill_state.output_schema as z.ZodType) as {
      properties: { blocked: { items: { properties: Record<string, { description: string }> } } }
    }
    const { out_of_fill, blockedBy } = item.properties.blocked.items.properties
    expect(out_of_fill!.description).toContain('Only in a fill for named party roles')
    expect(out_of_fill!.description).toContain('a role outside as')
    expect(blockedBy!.description).toContain('its party role when the data has no such party')
  })
})

describe('a role that may not exist, with no party in the data', () => {
  const NO_PARTY =
    'This field belongs to Clerk (clerk), and the data has no such party. Add the party, or remove the value.'
  const clerk = { id: 'clerk-0', name: 'Cy Park' }
  const withNote = { ...bothParts, fields: { ...bothParts.fields, clerkNote: 'Seen' } }
  const refusal = [{ code: 'validation_error', message: NO_PARTY, path: ['fields', 'clerkNote'] }]

  for (const [name, roles] of [
    ['no role named', {}],
    ['the role named', { as: ['clerk'] }],
  ] as const) {
    it(`offers the party and holds its field until the party is in the data, with ${name}`, async () => {
      const state = await executeGetFillState({ ...source, data: {}, include_optional: true, ...roles } as never)
      expect(state.open_optional.map((item) => item.key)).toContain('clerk')
      expect(state.candidates.map((target) => target.key)).toContain('clerk')
      const open = [...state.open_required, ...state.open_optional, ...state.candidates]
      expect(open.map((item) => item.key)).not.toContain('clerkNote')
      const note = state.blocked.find((item) => item.key === 'clerkNote')
      expect(note).toMatchObject({ blockedBy: ['clerk'], filled: false })
      expect(note).not.toHaveProperty('out_of_fill')

      const added = await executeGetFillState({
        ...source,
        data: { parties: { clerk } },
        include_optional: true,
        ...roles,
      } as never)
      expect(added.candidates.map((target) => target.key)).toContain('clerkNote')
      expect(added.blocked.map((item) => item.key)).not.toContain('clerkNote')
    })
  }

  it('is refused by fill with and without named roles, and accepted with the party', async () => {
    expect(await executeFill({ ...source, data: withNote })).toMatchObject({ accepted: false, errors: refusal })
    const named = await executeFill({ ...source, data: { fields: { clerkNote: 'Seen' } }, as: ['clerk'] })
    expect(named).toMatchObject({ accepted: false, errors: refusal })
    expect(named.data).toBeUndefined()

    const data = { ...withNote, parties: { ...withNote.parties, clerk } }
    expect(await executeFill({ ...source, data })).toMatchObject({ accepted: true, complete: true })
  })

  it('is refused by update_fill, and accepted when the patch adds the party', async () => {
    const refused = await executeUpdateFill({ ...source, data: bothParts, patch: { fields: { clerkNote: 'Seen' } } })
    expect(refused).toMatchObject({ accepted: false, errors: refusal })
    expect(refused.error?.message).toContain(`fields.clerkNote: ${NO_PARTY}`)

    const patch = { parties: { clerk }, fields: { clerkNote: 'Seen' } }
    expect(await executeUpdateFill({ ...source, data: bothParts, patch })).toMatchObject({ accepted: true })
  })

  it('is an error of get_fill_state for a value there, though no required item is open', async () => {
    const state = await executeGetFillState({ ...source, data: withNote })
    expect(state.errors).toEqual(refusal)
    expect(state.not_applicable).toEqual([{ path: 'fields.clerkNote', message: NO_PARTY, cause: 'absent' }])
    expect(state.summary.required_remaining).toBe(0)
  })

  it('is not seen by validate_input, which has no data, while fill refuses the same value', async () => {
    const value = { ...source, target: 'field' as const, field_path: 'clerkNote', value: 'Seen' }
    expect(await executeValidateInput(value)).toMatchObject({ valid: true, normalized_value: 'Seen' })
    expect(await executeValidateInput({ ...value, as: ['clerk'] })).toMatchObject({ valid: true })
    expect(await executeFill({ ...source, data: withNote })).toMatchObject({ accepted: false })
  })
})

describe('the part of a given role', () => {
  const start = async () => {
    const filled = await executeFill({ ...source, data: bothParts, as: ['surgeon'], given: ['applicant'] })
    return { ...source, data: filled.data!, evaluation_context: filled.evaluation_context }
  }

  it('can be written and cleared by an update: the tools do not hold a given value fixed', async () => {
    const next = await start()
    const written = await executeUpdateFill({ ...next, patch: { fields: { dob: '1998-01-01' } } })
    expect(written).toMatchObject({ accepted: true, complete: true, data: { fields: { dob: '1998-01-01' } } })

    const cleared = await executeUpdateFill({ ...next, clear: ['fields.dob'] })
    expect(cleared).toMatchObject({ accepted: true, complete: true, data: { fields: { dob: null } } })
  })

  it('is still checked for its type when an update writes it', async () => {
    const refused = await executeUpdateFill({ ...(await start()), patch: { fields: { dob: 'not a date' } } })
    expect(refused.accepted).toBe(false)
    expect(refused.errors?.[0]?.path).toEqual(['fields', 'dob'])
  })
})

describe('given stated alone in a later call', () => {
  const message = 'State as with given in the same call. The roles a call states replace both lists of the draft.'

  it('is refused in the terms of the tool, and accepted when as is stated with it', async () => {
    const filled = await executeFill({ ...source, data: bothParts, as: ['surgeon'], given: ['applicant'] })
    const next = { ...source, data: filled.data!, evaluation_context: filled.evaluation_context }

    const alone = await executeUpdateFill({ ...next, given: ['applicant'] })
    expect(alone).toMatchObject({ accepted: false, errors: [{ code: 'validation_error', message }] })
    expect(alone.error?.message).not.toContain('context.')
    const state = await executeGetFillState({ ...next, given: ['applicant'] })
    expect(state.errors).toEqual([{ code: 'validation_error', message }])
    expect(await executeRender({ ...next, given: ['applicant'] })).toMatchObject({ success: false, error: { message } })

    const pair = await executeUpdateFill({ ...next, as: ['surgeon'], given: ['applicant'] })
    expect(pair).toMatchObject({ accepted: true, evaluation_context: { as: ['surgeon'], given: ['applicant'] } })
  })
})

describe('party roles on a checklist', () => {
  const checklist = {
    source: 'artifact' as const,
    artifact: {
      kind: 'checklist',
      name: 'steps',
      version: '1.0.0',
      title: 'Steps',
      items: [{ id: 'signed', title: 'Signed', status: { kind: 'boolean' } }],
      layers: { text: { kind: 'inline', mimeType: 'text/plain', text: 'Steps' } },
      defaultLayer: 'text',
    },
  }
  const data = { signed: true }
  const item = { ...checklist, target: 'checklist_item' as const, item_id: 'signed', value: true }
  const error = {
    code: 'validation_error',
    message: 'as and given name the party roles of a form; a checklist has none.',
  }

  for (const [name, roles] of [
    ['as', { as: ['applicant'] }],
    ['as and given', { as: ['applicant'], given: ['surgeon'] }],
  ] as const) {
    it(`are an error of each tool for ${name}`, async () => {
      const input = { ...checklist, data, ...roles } as never
      expect(await executeFill(input)).toEqual({
        accepted: false,
        complete: false,
        artifact_kind: 'checklist',
        errors: [error],
        error,
      })
      expect(await executeUpdateFill(input)).toMatchObject({ accepted: false, artifact_kind: 'checklist', error })
      const state = await executeGetFillState(input)
      expect(state).toMatchObject({ artifact_kind: 'checklist', errors: [error], done: [], candidates: [] })
      expect(await executeRender(input)).toMatchObject({ success: false, artifact_kind: 'checklist', error })
      expect(await executeValidateInput({ ...item, ...roles } as never)).toMatchObject({ valid: false, error })
    })
  }

  it('do not stop a call that states none', async () => {
    expect(await executeFill({ ...checklist, data })).toMatchObject({ accepted: true, complete: true })
    expect(await executeUpdateFill({ ...checklist, data })).toMatchObject({ accepted: true })
    expect((await executeGetFillState({ ...checklist, data })).errors).toBeUndefined()
    expect(await executeRender({ ...checklist, data })).toMatchObject({ success: true, content: 'Steps' })
    expect(await executeValidateInput(item)).toMatchObject({ valid: true })
  })
})

describe('validate_input on a path inside a fieldset or a list of another role', () => {
  const nested = {
    source: 'artifact' as const,
    artifact: {
      kind: 'form',
      name: 'visit',
      version: '1.0.0',
      filledBy: 'applicant',
      parties: { applicant: { label: 'Applicant' }, surgeon: { label: 'Surgeon', filledBy: 'surgeon' } },
      fields: {
        office: { type: 'fieldset', filledBy: 'surgeon', fields: { city: { type: 'text' } } },
        scores: { type: 'list', minItems: 2, item: { type: 'number' } },
        visits: {
          type: 'list',
          filledBy: 'surgeon',
          item: {
            type: 'fieldset',
            fields: { note: { type: 'text' }, seenBy: { type: 'text', filledBy: 'applicant' } },
          },
        },
      },
    },
  }
  const field = (field_path: string) => ({ ...nested, target: 'field' as const, field_path, value: 'Lima' })

  it('refuses the value in a fill for another role, with the path of the value', async () => {
    const city = await executeValidateInput({ ...field('office.city'), as: ['applicant'] })
    expect(city.errors).toEqual([{ code: 'validation_error', message: REFUSAL, path: ['fields', 'office', 'city'] }])
    const note = await executeValidateInput({ ...field('visits[0].note'), as: ['applicant'] })
    expect(note.errors).toEqual([{ code: 'validation_error', message: REFUSAL, path: ['fields', 'visits[0]', 'note'] }])
  })

  it('accepts a single row in a list that requires more rows', async () => {
    expect(await executeValidateInput({ ...field('scores[1]'), value: 2, as: ['applicant'] })).toMatchObject({
      valid: true,
    })
  })

  it('uses the normalized role ID for a party target', async () => {
    expect(
      await executeValidateInput({
        ...nested,
        target: 'party',
        role_id: ' surgeon ',
        value: surgeon,
        as: ['surgeon'],
      }),
    ).toMatchObject({ valid: true })
  })

  it('accepts the value in a fill for its role, also where a row field states another owner', async () => {
    expect(await executeValidateInput({ ...field('office.city'), as: ['surgeon'] })).toMatchObject({ valid: true })
    expect(await executeValidateInput({ ...field('visits[0].note'), as: ['surgeon'] })).toMatchObject({ valid: true })
    expect(await executeValidateInput({ ...field('visits[1].seenBy'), as: ['applicant'] })).toMatchObject({
      valid: true,
    })
    const seenBy = await executeValidateInput({ ...field('visits[1].seenBy'), as: ['surgeon'] })
    expect(seenBy.valid).toBe(false)
  })
})
