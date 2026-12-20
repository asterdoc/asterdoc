import { describe, expect, it } from 'vitest'
import { parseFieldPath, renderProblemErrors, validationErrors } from '../src/errors'

describe('parseFieldPath and validationErrors path normalization', () => {
  it('splits bracketed array indices without mangling segments', () => {
    expect(parseFieldPath('parties.applicant[0].id')).toEqual(['parties', 'applicant', 0, 'id'])
    expect(parseFieldPath('fields.trips[7].country')).toEqual(['fields', 'trips', 7, 'country'])
    expect(parseFieldPath('fields.trips.0.country')).toEqual(['fields', 'trips', 0, 'country'])
    expect(parseFieldPath('fields.matrix[1][2].value')).toEqual(['fields', 'matrix', 1, 2, 'value'])
    expect(parseFieldPath('')).toEqual([])
  })

  it('normalizes ValidationError.field in validationErrors()', () => {
    const normalized = validationErrors([
      { field: 'parties.applicant[0].id', message: 'Invalid ID' },
      { field: 'fields.owners[1].ssn', message: 'Invalid SSN', code: 'invalid_mask' },
    ])

    expect(normalized).toEqual([
      { code: 'validation_error', message: 'Invalid ID', path: ['parties', 'applicant', 0, 'id'] },
      { code: 'invalid_mask', message: 'Invalid SSN', path: ['fields', 'owners', 1, 'ssn'] },
    ])
  })

  it('normalizes bracketed paths in renderProblemErrors()', () => {
    const errors = renderProblemErrors([
      {
        path: 'fields.trips[2].city',
        keyword: 'overflow',
        code: 'unprintable',
        message: 'Too long',
        layer: 'pdf',
        pdf_field: 'trip2_city',
      },
    ])

    expect(errors[0]?.path).toEqual(['fields', 'trips', 2, 'city'])
  })
})
