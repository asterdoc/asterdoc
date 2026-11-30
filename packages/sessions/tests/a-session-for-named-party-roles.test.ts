import { describe, expect, it } from 'vitest'
import { project } from '../src/event-log/projector'
import type { SessionEvent } from '../src/event-log/types'
import { createAsterdocRuntime } from '../src/engine/asterdoc-runtime'
import { deriveView } from '../src/engine/derive'
import { execute } from '../src/engine/execute'
import type { Command, CommandResult, FormSession } from '../src/engine/types'

const runtime = await createAsterdocRuntime({
  $schema: 'https://schema.asterdoc.com/2026-11-26.json',
  kind: 'form',
  name: 'exam',
  version: '1.0.0',
  title: 'Exam',
  filledBy: 'applicant',
  parties: {
    applicant: { label: 'Applicant' },
    surgeon: { label: 'Surgeon', filledBy: 'surgeon' },
    clerk: { label: 'Clerk', min: 0, filledBy: 'clerk' },
  },
  annexes: {
    passport: { title: 'Passport', required: true },
    report: { title: 'Report', required: true, filledBy: 'surgeon' },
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
    bornForVaccination: {
      expr: 'not fields.vaccinationOnly or not isEmpty(fields.dob)',
      message: 'A vaccination record needs a date of birth.',
    },
    clerkSawFindings: {
      expr: 'isEmpty(fields.clerkNote) or not isEmpty(fields.findings)',
      message: 'The clerk notes only an exam with findings.',
    },
  },
  layers: { composition: { kind: 'file', mimeType: 'text/plain', path: 'exam.txt' } },
  defaultLayer: 'composition',
})

const FILE = { name: 'scan.pdf', mimeType: 'application/pdf' }
const SURGEON_FOR_APPLICANT: Command = { kind: 'start', as: ['surgeon'], given: ['applicant'] }
const APPLICANT_PART: Command = { kind: 'prefill', values: { vaccinationOnly: false, dob: '1999-04-02' } }

const answer = (fieldPath: string, value: unknown): Command => ({ kind: 'answer', fieldPath, value, source: 'user' })
const party = (roleId: string): Command => ({
  kind: 'answerParty',
  roleId,
  value: { name: 'Jo Smith' },
  source: 'user',
})
const annex = (annexId: string): Command => ({ kind: 'answerAnnex', annexId, value: FILE, source: 'user' })

function empty(events: SessionEvent[] = []): FormSession {
  return { formSessionId: 'fs', artifactRef: { name: 'exam' }, events, createdAt: '2026-01-01T00:00:00.000Z' }
}

function run(commands: Command[], session = empty()): FormSession {
  return commands.reduce((current, command) => {
    const result = execute(current, runtime, command, { kind: 'user' })
    if (!result.ok) throw new Error(`${command.kind}: ${result.code} ${result.reason}`)
    return result.session
  }, session)
}

function attempt(commands: Command[], last: Command): CommandResult {
  return execute(run(commands), runtime, last, { kind: 'user' })
}

describe('a session started for named roles', () => {
  it('keeps the roles in its start event and has them again when its log is replayed', () => {
    const session = run([SURGEON_FOR_APPLICANT])
    expect(session.events[0]).toMatchObject({ t: 'SessionStarted', as: ['surgeon'], given: ['applicant'] })

    const stored = JSON.parse(JSON.stringify(session.events)) as SessionEvent[]
    expect(project(stored)).toMatchObject({ as: ['surgeon'], given: ['applicant'] })
    const replayed = execute(empty(stored), runtime, answer('clerkNote', 'Seen'), { kind: 'user' })
    expect(replayed).toMatchObject({ ok: false, code: 'field-not-owned' })
  })

  it('names no roles when it is started with none, and then takes each part', () => {
    const session = run([{ kind: 'start' }, party('applicant'), party('surgeon'), answer('examDate', '2026-05-01')])
    expect(session.events[0]).not.toHaveProperty('as')
    expect(session.events[0]).not.toHaveProperty('given')
    expect(project(session.events).as).toBeUndefined()
    expect(deriveView(session, runtime).next?.fieldPath).toBe('vaccinationOnly')
  })

  it('does not start for a role the form does not have', () => {
    const result = attempt([], { kind: 'start', as: ['nurse'] })
    expect(result).toEqual({
      ok: false,
      code: 'invalid-roles',
      reason:
        'Unknown fill role "nurse": not a party role of this form. The party roles are: applicant, surgeon, clerk.',
    })
  })

  it('does not start with a given role the form does not have', () => {
    const result = attempt([], { kind: 'start', as: ['surgeon'], given: ['nurse'] })
    expect(result).toMatchObject({ ok: false, code: 'invalid-roles' })
    expect(result.ok === false && result.reason).toContain('Unknown given role "nurse"')
  })

  it('does not start with given roles and no roles to fill for', () => {
    const result = attempt([], { kind: 'start', given: ['applicant'] })
    expect(result).toEqual({
      ok: false,
      code: 'invalid-roles',
      reason: 'Invalid given. It names the roles whose parts the session reads, so it needs as.',
    })
  })

  it('does not start with a role that is both filled for and given', () => {
    const result = attempt([], { kind: 'start', as: ['surgeon'], given: ['surgeon'] })
    expect(result).toEqual({
      ok: false,
      code: 'invalid-roles',
      reason: 'Invalid given. "surgeon": named in as too. A role is filled for, or given, not both.',
    })
  })

  it('does not start with an empty list of roles to fill for', () => {
    expect(attempt([], { kind: 'start', as: [] })).toEqual({
      ok: false,
      code: 'invalid-roles',
      reason: 'Invalid as. Expected a list of one or more party role ids.',
    })
  })

  it('does not start with an empty list of given roles', () => {
    expect(attempt([], { kind: 'start', as: ['surgeon'], given: [] })).toEqual({
      ok: false,
      code: 'invalid-roles',
      reason: 'Invalid given. Expected a list of one or more party role ids.',
    })
  })

  it('checks the roles of a form whose blank fill fails', async () => {
    const broken = await createAsterdocRuntime({
      $schema: 'https://schema.asterdoc.com/2026-11-26.json',
      kind: 'form',
      name: 'broken',
      version: '1.0.0',
      title: 'Broken',
      parties: { applicant: { label: 'Applicant' } },
      fields: { dob: { type: 'date' } },
      rules: { reads: { expr: 'isEmpty(fields.missing)', message: 'Reads a field the form does not have.' } },
      layers: { composition: { kind: 'file', mimeType: 'text/plain', path: 'broken.txt' } },
      defaultLayer: 'composition',
    })
    expect(broken.getFillState({}, {}, {}).resolved).toBe(false)
    expect(broken.checkRoles({ as: ['applicant'] })).toBeUndefined()
    expect(execute(empty(), broken, { kind: 'start', as: ['nurse'] }, { kind: 'user' })).toEqual({
      ok: false,
      code: 'invalid-roles',
      reason: 'Unknown fill role "nurse": not a party role of this form. The party roles are: applicant.',
    })
  })
})

describe('an input in a session for named roles', () => {
  it('is taken in the part of a role the session fills for', () => {
    const session = run([SURGEON_FOR_APPLICANT, party('surgeon'), annex('report'), answer('examDate', '2026-05-01')])
    const projected = project(session.events)
    expect(Object.keys(projected.answers)).toEqual(['examDate'])
    expect(Object.keys(projected.parties)).toEqual(['surgeon#0'])
    expect(Object.keys(projected.annexes)).toEqual(['report'])
  })

  it('is rejected for a field of a role that is neither filled for nor given', () => {
    expect(attempt([SURGEON_FOR_APPLICANT], answer('clerkNote', 'Seen'))).toEqual({
      ok: false,
      code: 'field-not-owned',
      reason:
        'This field belongs to Clerk (clerk), and this fill is for Surgeon (surgeon). Remove the value, or fill for clerk too.',
    })
  })

  it('is rejected for a party of a role that is neither filled for nor given', () => {
    expect(attempt([SURGEON_FOR_APPLICANT], party('clerk'))).toEqual({
      ok: false,
      code: 'party-not-owned',
      reason:
        'This party belongs to Clerk (clerk), and this fill is for Surgeon (surgeon). Remove the value, or fill for clerk too.',
    })
  })

  it('is rejected for an annex of a role that is neither filled for nor given', () => {
    expect(attempt([{ kind: 'start', as: ['surgeon'] }], annex('passport'))).toEqual({
      ok: false,
      code: 'annex-not-owned',
      reason:
        'This annex belongs to Applicant (applicant), and this fill is for Surgeon (surgeon). Remove the value, or fill for applicant too.',
    })
  })

  it('is rejected in a prefill, and no value of that prefill is stored', () => {
    const result = attempt([SURGEON_FOR_APPLICANT], {
      kind: 'prefill',
      values: { dob: '1999-04-02', clerkNote: 'Seen' },
    })
    expect(result).toMatchObject({ ok: false, code: 'field-not-owned' })
    expect(result.ok === false && result.reason).toContain('prefill field clerkNote: This field belongs to Clerk')
  })

  it('is rejected for the part of a role that the same data holds when the role is given', () => {
    const notGiven: Command = { kind: 'start', as: ['surgeon'] }
    expect(attempt([notGiven], APPLICANT_PART)).toMatchObject({ ok: false, code: 'field-not-owned' })
    expect(attempt([notGiven], party('applicant'))).toMatchObject({ ok: false, code: 'party-not-owned' })
  })
})

describe('a stored value in the part of a role the session does not fill for', () => {
  const stored: SessionEvent[] = [
    {
      v: 1,
      t: 'SessionStarted',
      at: '2026-01-01T00:00:00.000Z',
      by: { kind: 'user' },
      artifact: 'exam',
      as: ['surgeon'],
    },
    {
      v: 1,
      t: 'FieldAnswered',
      at: '2026-01-01T00:00:01.000Z',
      by: { kind: 'user' },
      fieldPath: 'clerkNote',
      value: 'Seen',
      source: 'user',
    },
    {
      v: 1,
      t: 'FieldAnswered',
      at: '2026-01-01T00:00:02.000Z',
      by: { kind: 'user' },
      fieldPath: 'examDate',
      value: '2026-05-01',
      source: 'user',
    },
  ]

  it('cannot be revised', () => {
    const result = execute(
      empty(stored),
      runtime,
      { kind: 'revise', fieldPath: 'clerkNote', value: 'Seen again', source: 'user' },
      { kind: 'user' },
    )
    expect(result).toEqual({
      ok: false,
      code: 'field-not-owned',
      reason:
        'This field belongs to Clerk (clerk), and this fill is for Surgeon (surgeon). Remove the value, or fill for clerk too.',
    })
  })

  it("can be cleared, and a value of the session's own role can then be revised", () => {
    const cleared = run([{ kind: 'clear', fieldPath: 'clerkNote' }], empty(stored))
    const revised = run([{ kind: 'revise', fieldPath: 'examDate', value: '2026-05-02', source: 'user' }], cleared)
    expect(project(revised.events).answers).not.toHaveProperty('clerkNote')
    expect(project(revised.events).answers.examDate?.value).toBe('2026-05-02')
  })
})

describe('a role that may not exist, with no party in the session', () => {
  const FOR_CLERK: Command = { kind: 'start', as: ['clerk'] }
  const NO_PARTY =
    'This field belongs to Clerk (clerk), and the data has no such party. Add the party, or remove the value.'

  it('is offered as a party to add, and its field is not offered', () => {
    const view = deriveView(run([FOR_CLERK]), runtime)
    expect(view.optionalParties).toEqual([{ roleId: 'clerk', label: 'Clerk' }])
    expect(view.next).toBeNull()
    expect(view.nextParty).toBeNull()
    expect(view.phase).toBe('ready')
    expect(view.fieldIndex.find((f) => f.fieldPath === 'clerkNote')).toMatchObject({
      status: 'hidden',
      waitsOn: ['clerk'],
    })
    expect(view.progress).toMatchObject({ optionalTotal: 0, optionalRemaining: 0 })
  })

  it('refuses an answer to its field and names the missing party', () => {
    expect(attempt([FOR_CLERK], answer('clerkNote', 'Seen'))).toEqual({
      ok: false,
      code: 'field-not-owned',
      reason: NO_PARTY,
    })
  })

  it('opens its field when the party is answered', () => {
    const session = run([FOR_CLERK, party('clerk')])
    const view = deriveView(session, runtime)
    expect(view.optionalParties).toEqual([])
    expect(view.next).toEqual({ fieldPath: 'clerkNote', required: false, deferred: false })
    expect(view.fieldIndex.find((f) => f.fieldPath === 'clerkNote')).not.toHaveProperty('waitsOn')
    expect(project(run([answer('clerkNote', 'Seen')], session).events).answers.clerkNote?.value).toBe('Seen')
  })

  it('is not offered in a session for another role', () => {
    const view = deriveView(run([SURGEON_FOR_APPLICANT]), runtime)
    expect(view.optionalParties).toEqual([])
    expect(view.fieldIndex.find((f) => f.fieldPath === 'clerkNote')).not.toHaveProperty('waitsOn')
  })

  it('is offered the same way in a session that names no roles', () => {
    const view = deriveView(run([{ kind: 'start' }, party('applicant'), party('surgeon')]), runtime)
    expect(view.optionalParties).toEqual([{ roleId: 'clerk', label: 'Clerk' }])
    const clerkNote = view.fieldIndex.find((f) => f.fieldPath === 'clerkNote')
    expect(clerkNote).toMatchObject({ status: 'hidden', waitsOn: ['clerk'] })
  })

  it('refuses its field in a session that names no roles: answer and prefill', () => {
    expect(attempt([{ kind: 'start' }], answer('clerkNote', 'Seen'))).toEqual({
      ok: false,
      code: 'field-not-owned',
      reason: NO_PARTY,
    })
    expect(attempt([{ kind: 'start' }], { kind: 'prefill', values: { clerkNote: 'Seen' } })).toEqual({
      ok: false,
      code: 'field-not-owned',
      reason: `prefill field clerkNote: ${NO_PARTY}`,
    })
  })

  it('takes its field in a session that names no roles once the party is answered', () => {
    const session = run([{ kind: 'start' }, party('clerk'), { kind: 'prefill', values: { clerkNote: 'Seen' } }])
    expect(project(session.events).answers.clerkNote?.value).toBe('Seen')
  })
})

describe('the part of a given role', () => {
  it('is taken as starting data: fields in a prefill, the party and the annex as answers', () => {
    const session = run([SURGEON_FOR_APPLICANT, APPLICANT_PART, party('applicant'), annex('passport')])
    const projected = project(session.events)
    expect(projected.answers.dob?.value).toBe('1999-04-02')
    expect(Object.keys(projected.parties)).toEqual(['applicant#0'])
    expect(Object.keys(projected.annexes)).toEqual(['passport'])
  })

  it('can be changed by a later input, and the fill reads the new value', () => {
    const session = run([SURGEON_FOR_APPLICANT, APPLICANT_PART, party('surgeon'), annex('report')])
    expect(deriveView(session, runtime).fieldIndex.find((f) => f.fieldPath === 'findings')?.status).toBe('pending')
    const revised = run([{ kind: 'revise', fieldPath: 'vaccinationOnly', value: true, source: 'user' }], session)
    const view = deriveView(run([answer('examDate', '2026-05-01')], revised), runtime)
    expect(view.progress.requiredRemaining).toBe(0)
    expect(view.next).toEqual({ fieldPath: 'findings', required: false, deferred: false })
  })

  it('cannot be changed when the host locks it', () => {
    const locked: Command = { ...APPLICANT_PART, kind: 'prefill', lockedPaths: ['dob'] }
    const result = attempt([SURGEON_FOR_APPLICANT, locked], {
      kind: 'revise',
      fieldPath: 'dob',
      value: '2000-01-01',
      source: 'user',
    })
    expect(result).toMatchObject({ ok: false, code: 'field-locked' })
  })

  it('can be cleared, and the session then does not ask for it', () => {
    const session = run([SURGEON_FOR_APPLICANT, APPLICANT_PART, { kind: 'clear', fieldPath: 'dob' }])
    expect(project(session.events).answers).not.toHaveProperty('dob')
    const view = deriveView(session, runtime)
    expect(view.fieldIndex.find((f) => f.fieldPath === 'dob')?.status).toBe('hidden')
    expect(view.progress).toMatchObject({ requiredTotal: 2, requiredRemaining: 2 })
  })

  it('cannot be cleared when the host locks it', () => {
    const locked: Command = { ...APPLICANT_PART, kind: 'prefill', lockedPaths: ['dob'] }
    expect(attempt([SURGEON_FOR_APPLICANT, locked], { kind: 'clear', fieldPath: 'dob' })).toMatchObject({
      ok: false,
      code: 'field-locked',
    })
  })

  it('is not offered: an unanswered field of a given role is not open in the session', () => {
    expect(attempt([SURGEON_FOR_APPLICANT], answer('dob', '1999-04-02'))).toMatchObject({
      ok: false,
      code: 'field-not-visible',
    })
  })
})

describe('what a session for named roles asks for', () => {
  it('offers only the items of the roles it fills for', () => {
    const view = deriveView(run([SURGEON_FOR_APPLICANT, APPLICANT_PART]), runtime)
    expect(view.pendingParties.map((p) => p.roleId)).toEqual(['surgeon'])
    expect(view.pendingAnnexes.map((a) => a.annexId)).toEqual(['report'])
    const open = view.fieldIndex.filter((f) => f.status === 'pending').map((f) => f.fieldPath)
    expect(open).toEqual(['examDate', 'findings'])
  })

  it('counts only the fields of the roles it fills for', () => {
    const start = deriveView(run([SURGEON_FOR_APPLICANT, APPLICANT_PART]), runtime)
    expect(start.progress).toMatchObject({ answered: 0, requiredTotal: 2, requiredRemaining: 2, optionalTotal: 0 })

    const whole = deriveView(run([{ kind: 'start' }]), runtime)
    expect(whole.progress).toMatchObject({ requiredTotal: 4, requiredRemaining: 4 })
  })

  it('is ready when the part of its roles is complete, with the part of another role still open', () => {
    const session = run([
      { kind: 'start', as: ['surgeon'] },
      party('surgeon'),
      annex('report'),
      answer('examDate', '2026-05-01'),
      answer('findings', 'None'),
    ])
    const view = deriveView(session, runtime)
    expect(view.phase).toBe('ready')
    expect(view.progress).toMatchObject({ answered: 2, requiredTotal: 2, requiredRemaining: 0 })
  })

  it('is not ready while a required item of its roles is open', () => {
    const session = run([SURGEON_FOR_APPLICANT, APPLICANT_PART, party('surgeon'), annex('report')])
    const view = deriveView(session, runtime)
    expect(view.phase).toBe('collecting-required')
    expect(view.next?.fieldPath).toBe('examDate')
  })
})

describe('the rules a session for named roles does not check', () => {
  it('are listed in the view with the roles that would make each one checked', () => {
    const view = deriveView(run([SURGEON_FOR_APPLICANT]), runtime)
    expect(view.rulesNotChecked).toEqual([
      { ruleId: 'bornForVaccination', reason: 'given', roles: ['applicant'] },
      { ruleId: 'clerkSawFindings', reason: 'outside', roles: ['clerk'] },
    ])
  })

  it('are none in a session that names no roles', () => {
    expect(deriveView(run([{ kind: 'start' }]), runtime).rulesNotChecked).toEqual([])
  })
})

describe('the progress of a session for named roles on a form of mixed owners', async () => {
  const mixed = await createAsterdocRuntime({
    $schema: 'https://schema.asterdoc.com/2026-11-26.json',
    kind: 'form',
    name: 'office',
    version: '1.0.0',
    title: 'Office',
    filledBy: 'applicant',
    parties: { applicant: { label: 'Applicant' }, surgeon: { label: 'Surgeon', filledBy: 'surgeon' } },
    fields: {
      office: {
        type: 'fieldset',
        fields: { city: { type: 'text' }, stamp: { type: 'text', filledBy: 'surgeon' } },
      },
      rows: {
        type: 'list',
        item: { type: 'fieldset', fields: { stamp: { type: 'text', filledBy: 'surgeon' } } },
      },
    },
    layers: { composition: { kind: 'file', mimeType: 'text/plain', path: 'office.txt' } },
    defaultLayer: 'composition',
  })
  const progressOf = (commands: Command[]) =>
    deriveView(
      commands.reduce((current, command) => {
        const result = execute(current, mixed, command, { kind: 'user' })
        if (!result.ok) throw new Error(`${command.kind}: ${result.code} ${result.reason}`)
        return result.session
      }, empty()),
      mixed,
    ).progress
  const start: Command[] = [SURGEON_FOR_APPLICANT, { kind: 'prefill', values: { 'office.city': 'Rome' } }]

  it('counts an answer of a fill role inside a fieldset of a given role', () => {
    expect(progressOf([...start, answer('office.stamp', 'S-1')])).toMatchObject({ answered: 1, optionalTotal: 1 })
  })

  it('counts a fill-owned list answer submitted inside a given-owned list', () => {
    const nested = progressOf([SURGEON_FOR_APPLICANT, { kind: 'prefill', values: { rows: [{ stamp: 'S-1' }] } }])
    const flat = progressOf([SURGEON_FOR_APPLICANT, { kind: 'prefill', values: { 'rows[0].stamp': 'S-1' } }])
    expect(nested.answered).toBe(1)
    expect(nested).toEqual(flat)
  })

  it('does not count the given value beside it in the same fieldset', () => {
    expect(progressOf(start)).toMatchObject({ answered: 0, optionalTotal: 1, optionalRemaining: 1 })
  })
})
