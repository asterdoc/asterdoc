import { describe, expect, it } from 'vitest'
import { executeInspectArtifact } from '../src/index'

const owned = {
  kind: 'form',
  name: 'exam',
  version: '1.0.0',
  filledBy: 'applicant',
  parties: {
    applicant: { label: 'Applicant' },
    surgeon: { label: 'Surgeon', filledBy: 'surgeon' },
    clerk: { label: 'Clerk', min: 0, filledBy: 'clerk' },
  },
  annexes: { passport: { title: 'Passport' }, report: { title: 'Report', filledBy: 'surgeon' } },
  fields: {
    dob: { type: 'date', required: true },
    examDate: { type: 'date', filledBy: 'surgeon' },
    office: {
      type: 'fieldset',
      filledBy: ['surgeon', 'clerk'],
      fields: { city: { type: 'text' }, stamp: { type: 'text', filledBy: null } },
    },
    visits: {
      type: 'list',
      item: { type: 'fieldset', fields: { note: { type: 'text' }, mark: { type: 'text', filledBy: 'surgeon' } } },
    },
  },
}

const sections = ['fields', 'parties', 'annexes'] as const

describe('inspect_artifact on a form that states filledBy', () => {
  it('states the owner of each field, also the one a field takes from the form or its fieldset', async () => {
    const result = await executeInspectArtifact({ source: 'artifact', artifact: owned, sections: ['fields'] })
    expect(result.error).toBeUndefined()
    expect(result.sections.fields).toMatchObject({
      dob: { filled_by: ['applicant'] },
      examDate: { filled_by: ['surgeon'] },
      office: {
        filled_by: ['surgeon', 'clerk'],
        fields: { city: { filled_by: ['surgeon', 'clerk'] }, stamp: { filled_by: null } },
      },
    })
  })

  it('describes the item of a list, with the owner of each field in a row', async () => {
    const result = await executeInspectArtifact({ source: 'artifact', artifact: owned, sections: ['fields'] })
    expect((result.sections.fields as Record<string, unknown>).visits).toEqual({
      filled_by: ['applicant'],
      type: 'list',
      item: {
        filled_by: ['applicant'],
        type: 'fieldset',
        fields: { note: { filled_by: ['applicant'], type: 'text' }, mark: { filled_by: ['surgeon'], type: 'text' } },
      },
    })
  })

  it('states the owner of each party role and annex as a list of role ids', async () => {
    const result = await executeInspectArtifact({ source: 'artifact', artifact: owned, sections: [...sections] })
    expect(result.sections.parties).toEqual([
      { id: 'applicant', label: 'Applicant', filled_by: ['applicant'] },
      { id: 'surgeon', label: 'Surgeon', filled_by: ['surgeon'] },
      { id: 'clerk', label: 'Clerk', min: 0, filled_by: ['clerk'] },
    ])
    expect(result.sections.annexes).toEqual([
      { id: 'passport', title: 'Passport', filled_by: ['applicant'] },
      { id: 'report', title: 'Report', filled_by: ['surgeon'] },
    ])
  })
})

describe('inspect_artifact on a form that states no filledBy', () => {
  it('states no owner', async () => {
    const artifact = {
      kind: 'form',
      name: 'plain',
      version: '1.0.0',
      parties: { applicant: { label: 'Applicant' } },
      annexes: { passport: { title: 'Passport' } },
      fields: { dob: { type: 'date' }, visits: { type: 'list', item: { type: 'text' } } },
    }
    const result = await executeInspectArtifact({ source: 'artifact', artifact, sections: [...sections] })
    expect(result.sections.fields).toEqual({
      dob: { type: 'date' },
      visits: { type: 'list', item: { type: 'text' } },
    })
    expect(result.sections.parties).toEqual([{ id: 'applicant', label: 'Applicant' }])
    expect(result.sections.annexes).toEqual([{ id: 'passport', title: 'Passport' }])
  })

  it('still describes a form whose filledBy names no role of the form', async () => {
    const artifact = { ...owned, fields: { ...owned.fields, examDate: { type: 'date', filledBy: 'nobody' } } }
    const result = await executeInspectArtifact({ source: 'artifact', artifact, sections: [...sections] })
    expect(result.error).toBeUndefined()
    expect(result.sections.fields).toMatchObject({ examDate: { type: 'date' } })
    expect((result.sections.fields as Record<string, object>).dob).not.toHaveProperty('filled_by')
  })
})
