import { describe, expect, it } from 'vitest'
import { executeFill, executeValidateInput } from '../src/index'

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
  fields: {
    office: { type: 'fieldset', fields: { city: { type: 'text' }, stamp: { type: 'text', filledBy: 'surgeon' } } },
    clinic: {
      type: 'fieldset',
      filledBy: 'surgeon',
      fields: { room: { type: 'text' }, mine: { type: 'text', filledBy: 'applicant' } },
    },
    rows: {
      type: 'list',
      item: { type: 'fieldset', fields: { note: { type: 'text' }, mark: { type: 'text', filledBy: 'surgeon' } } },
    },
    clerkNote: { type: 'text', filledBy: 'clerk' },
  },
}

const source = { source: 'artifact' as const, artifact }
const applicant = { id: 'applicant-0', name: 'Ana Lopez' }
const REFUSAL =
  'This field belongs to Surgeon (surgeon), and this fill is for Applicant (applicant). Remove the value, or fill for surgeon too.'

const asApplicant = (field_path: string, value: unknown) =>
  executeValidateInput({ ...source, target: 'field', field_path, value, as: ['applicant'] })
const fillAsApplicant = (fields: Record<string, unknown>) =>
  executeFill({ ...source, data: { parties: { applicant }, fields }, as: ['applicant'] })
const refusal = (...path: Array<string | number>) => ({
  code: 'validation_error',
  message: REFUSAL,
  path: ['fields', ...path],
})

describe('validate_input for named party roles judges each value inside the path, as fill does', () => {
  it('refuses a child of another role inside a value of the fill, at the path of the child', async () => {
    const office = await asApplicant('office', { city: 'Rome', stamp: 'S-1' })
    expect(office).toMatchObject({ valid: false, errors: [refusal('office', 'stamp')] })
    expect((await fillAsApplicant({ office: { city: 'Rome', stamp: 'S-1' } })).errors).toEqual([
      refusal('office', 'stamp'),
    ])

    expect(await asApplicant('office', { city: 'Rome' })).toMatchObject({ valid: true })
    expect(await asApplicant('office.stamp', 'S-1')).toMatchObject({
      valid: false,
      errors: [refusal('office', 'stamp')],
    })
  })

  it('refuses a child of another role in a list row, at the path of the row it is in', async () => {
    const rows = await asApplicant('rows', [{ note: 'a' }, { note: 'b', mark: 'x' }])
    expect(rows).toMatchObject({ valid: false, errors: [refusal('rows', 1, 'mark')] })

    const row = await asApplicant('rows[2]', { note: 'b', mark: 'x' })
    expect(row).toMatchObject({ valid: false, errors: [refusal('rows', 2, 'mark')] })

    expect(await asApplicant('rows', [{ note: 'a' }])).toMatchObject({ valid: true })
  })

  it('accepts a child of the fill inside a value of another role, as fill does', async () => {
    expect(await asApplicant('clinic', { mine: 'x' })).toMatchObject({ valid: true })
    expect(await asApplicant('clinic.mine', 'x')).toMatchObject({ valid: true })
    expect(await fillAsApplicant({ clinic: { mine: 'x' } })).toMatchObject({ accepted: true })

    const both = await asApplicant('clinic', { mine: 'x', room: '4' })
    expect(both).toMatchObject({ valid: false, errors: [refusal('clinic', 'room')] })
  })

  it('does not refuse a value of a role of the fill that has no party yet', async () => {
    const clerkNote = { ...source, target: 'field' as const, field_path: 'clerkNote', value: 'x' }
    expect(await executeValidateInput({ ...clerkNote, as: ['clerk'] })).toMatchObject({ valid: true })
    expect(await executeValidateInput({ ...clerkNote, as: ['applicant'] })).toMatchObject({ valid: false })
  })

  it('does not refuse a value of a given role that has no party yet, and still refuses a role outside the fill', async () => {
    const clerkNote = { ...source, target: 'field' as const, field_path: 'clerkNote', value: 'x' }
    expect(await executeValidateInput({ ...clerkNote, as: ['applicant'], given: ['clerk'] })).toMatchObject({
      valid: true,
    })
    const outside = await executeValidateInput({ ...clerkNote, as: ['applicant'], given: ['surgeon'] })
    expect(outside).toMatchObject({ valid: false, errors: [{ path: ['fields', 'clerkNote'] }] })
    expect(outside.errors?.[0]?.message).toContain('belongs to Clerk (clerk), and this fill is for Applicant')
  })
})
