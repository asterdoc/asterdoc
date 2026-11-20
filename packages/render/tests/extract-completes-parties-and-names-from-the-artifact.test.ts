import type { Bindings, Form } from '@asterdoc/types'
import { describe, expect, it } from 'vitest'
import { extractPdfData, renderPdf } from '../src/pdf'
import { acroFormPdf } from './pdf-fixtures'

const form = {
  kind: 'form',
  name: 'parties-read-back',
  version: '1.0.0',
  parties: {
    applicant: { label: 'Applicant', partyType: 'person' },
    agency: { label: 'Agency', partyType: 'organization' },
    lender: { label: 'Lender', partyType: 'organization' },
    tenants: { label: 'Tenants', partyType: 'person', max: 2 },
    either: { label: 'Either', partyType: 'any' },
  },
  fields: {
    note: { type: 'text' },
    contact: { type: 'person' },
    firm: { type: 'organization' },
    contacts: {
      type: 'list',
      maxItems: 1,
      item: { type: 'fieldset', fields: { who: { type: 'person' } } },
    },
    witnesses: { type: 'list', maxItems: 2, item: { type: 'person' } },
  },
} as unknown as Form

async function readBack(bindings: Bindings, data: Record<string, unknown>) {
  const pdf = await renderPdf({
    template: acroFormPdf(Object.keys(bindings).map((name) => ({ kind: 'text', name }))),
    form,
    data,
    bindings,
  })
  const result = await extractPdfData({ pdf, form, bindings })
  return { ...result, entry: (path: string) => result.report.entries.find((item) => item.path === path) }
}

const jane = { id: 'applicant-0', name: 'Jane Q Public', firstName: 'Jane', middleName: 'Q', lastName: 'Public' }

describe('a party read from its member boxes', () => {
  it('composes the name of a person from its parts and gives it the id filling gives it', async () => {
    const result = await readBack(
      {
        first: 'parties.applicant.firstName',
        middle: 'parties.applicant.middleName',
        last: 'parties.applicant.lastName',
      },
      { parties: { applicant: jane } },
    )

    expect(result.data.parties).toEqual({ applicant: jane })
    expect(result.entry('parties.applicant.firstName')).toMatchObject({ status: 'recovered' })
    expect(result.entry('parties.applicant.name')).toEqual({
      path: 'parties.applicant.name',
      status: 'from_artifact',
      sources: [],
      reason:
        "No box prints the full name, so it is composed from firstName, middleName, lastName as a person's name prints.",
      lossy: false,
    })
    expect(result.entry('parties.applicant.id')).toEqual({
      path: 'parties.applicant.id',
      status: 'from_artifact',
      sources: [],
      reason: 'Filling gives the party at this place of the role the id applicant-0.',
      lossy: false,
    })
  })

  it('gives an organization named in one box its legal name, so it reads as the type its role declares', async () => {
    const result = await readBack(
      { agency: 'parties.agency.name' },
      { parties: { agency: { id: 'agency-0', name: 'County Office' } } },
    )

    expect(result.data.parties).toEqual({
      agency: { id: 'agency-0', name: 'County Office', legalName: 'County Office' },
    })
    expect(result.entry('parties.agency.name')).toMatchObject({ status: 'recovered' })
    expect(result.entry('parties.agency.legalName')).toMatchObject({
      status: 'from_artifact',
      sources: [],
      reason: expect.stringContaining('the legal name takes the text of its name'),
    })
  })

  it('names an organization by its legal name when only that is bound', async () => {
    const result = await readBack(
      { lender: 'parties.lender.legalName' },
      { parties: { lender: { id: 'lender-0', name: 'Acme', legalName: 'Acme Lending LLC' } } },
    )

    expect(result.data.parties).toEqual({
      lender: { id: 'lender-0', name: 'Acme Lending LLC', legalName: 'Acme Lending LLC' },
    })
    expect(result.entry('parties.lender.name')).toMatchObject({
      status: 'from_artifact',
      reason: expect.stringContaining('takes the text of its legal name'),
    })
  })

  it('gives each party of a role of several its own id', async () => {
    const result = await readBack(
      { t0: 'parties.tenants[0].name', t1: 'parties.tenants[1].name' },
      {
        parties: {
          tenants: [
            { id: 'tenants-0', name: 'Ann' },
            { id: 'tenants-1', name: 'Bo' },
          ],
        },
      },
    )

    expect(result.data.parties).toEqual({
      tenants: [
        { id: 'tenants-0', name: 'Ann' },
        { id: 'tenants-1', name: 'Bo' },
      ],
    })
    expect(result.entry('parties.tenants[1].id')).toMatchObject({ status: 'from_artifact' })
  })

  it('reads a party of a role that takes either type by its shape, and adds no legal name', async () => {
    const person = await readBack(
      { either: 'parties.either.name' },
      { parties: { either: { id: 'either-0', name: 'Ann' } } },
    )
    const organization = await readBack(
      { either: 'parties.either.name', tax: 'parties.either.taxId' },
      { parties: { either: { id: 'either-0', name: 'Acme', taxId: '12-3456789' } } },
    )

    expect(person.data.parties).toEqual({ either: { id: 'either-0', name: 'Ann' } })
    expect(organization.data.parties).toEqual({ either: { id: 'either-0', name: 'Acme', taxId: '12-3456789' } })
    expect(organization.entry('parties.either.legalName')).toBeUndefined()
  })

  it('composes the name when the name box is empty, and marks that entry from_artifact with its box', async () => {
    const result = await readBack(
      { full: 'parties.applicant.name', first: 'parties.applicant.firstName', last: 'parties.applicant.lastName' },
      { parties: { applicant: { id: 'applicant-0', firstName: 'Jane', lastName: 'Public' } } },
    )

    expect(result.data.parties).toEqual({
      applicant: { id: 'applicant-0', name: 'Jane Public', firstName: 'Jane', lastName: 'Public' },
    })
    expect(result.entry('parties.applicant.name')).toMatchObject({
      status: 'from_artifact',
      sources: [{ field: 'full' }],
    })
    expect(result.report.entries.filter((item) => item.path === 'parties.applicant.name')).toHaveLength(1)
  })

  it('leaves a party out when its name box holds text that cannot be read, even with its parts read', async () => {
    const result = await readBack(
      {
        both: { template: '{{parties.applicant.name}}, {{fields.note}}' },
        first: 'parties.applicant.firstName',
        last: 'parties.applicant.lastName',
      },
      { fields: { note: 'a, b' }, parties: { applicant: jane } },
    )

    expect(result.data.parties).toBeUndefined()
    expect(result.entry('parties.applicant.name')).toMatchObject({ status: 'not_recoverable' })
    expect(result.entry('parties.applicant.firstName')).toEqual({
      path: 'parties.applicant.firstName',
      status: 'not_recoverable',
      sources: [{ field: 'first', value: 'Jane' }],
      reason:
        'The box is read, but the value it is part of is left out: parties.applicant cannot be named, as its name box holds text that cannot be read.',
    })
    expect(result.entry('parties.applicant.id')).toBeUndefined()
    expect(result.report.entries.some((item) => item.status === 'from_artifact')).toBe(false)
  })

  it('leaves out an organization that no box names', async () => {
    const result = await readBack(
      { tax: 'parties.agency.taxId' },
      { parties: { agency: { id: 'agency-0', name: 'County Office', taxId: '12-3456789' } } },
    )

    expect(result.data.parties).toBeUndefined()
    expect(result.entry('parties.agency.taxId')).toMatchObject({
      status: 'not_recoverable',
      reason: expect.stringContaining('no box gives its name or legal name'),
    })
  })

  it('leaves out a role of several when a party before another holds no value, so none takes a wrong place', async () => {
    const result = await readBack(
      { t0: 'parties.tenants[0].firstName', t1: 'parties.tenants[1].name' },
      {
        parties: {
          tenants: [
            { id: 'tenants-0', name: 'Ann' },
            { id: 'tenants-1', name: 'Bo' },
          ],
        },
      },
    )

    expect(result.data.parties).toBeUndefined()
    expect(result.entry('parties.tenants[1].name')).toMatchObject({
      status: 'not_recoverable',
      reason: expect.stringContaining('parties.tenants[0] holds no value'),
    })
  })

  it('leaves the other roles as they are when one role is left out', async () => {
    const result = await readBack(
      { tax: 'parties.agency.taxId', applicant: 'parties.applicant.name' },
      {
        parties: {
          agency: { id: 'agency-0', name: 'County Office', taxId: '12-3456789' },
          applicant: { id: 'applicant-0', name: 'Jane Public' },
        },
      },
    )

    expect(result.data.parties).toEqual({ applicant: { id: 'applicant-0', name: 'Jane Public' } })
  })
})

describe('a person or organization field read from its member boxes', () => {
  it('composes the name of a person field and names an organization field by its legal name', async () => {
    const result = await readBack(
      { first: 'contact.firstName', last: 'contact.lastName', legal: 'firm.legalName' },
      {
        fields: {
          contact: { name: 'Ann Lee', firstName: 'Ann', lastName: 'Lee' },
          firm: { name: 'Acme', legalName: 'Acme LLC' },
        },
      },
    )

    expect(result.data.fields).toEqual({
      contact: { name: 'Ann Lee', firstName: 'Ann', lastName: 'Lee' },
      firm: { name: 'Acme LLC', legalName: 'Acme LLC' },
    })
    expect(result.entry('contact.name')).toMatchObject({ status: 'from_artifact' })
    expect(result.entry('contact.id')).toBeUndefined()
    expect(result.entry('firm.legalName')).toMatchObject({ status: 'recovered' })
  })

  it('composes the names of person fields inside list rows', async () => {
    const result = await readBack(
      { c0: 'contacts[0].who.lastName', w1: 'witnesses[1].lastName', w0: 'witnesses[0].lastName' },
      {
        fields: {
          contacts: [{ who: { name: 'Lee', lastName: 'Lee' } }],
          witnesses: [
            { name: 'Ito', lastName: 'Ito' },
            { name: 'Roe', lastName: 'Roe' },
          ],
        },
      },
    )

    expect(result.data.fields).toEqual({
      contacts: [{ who: { name: 'Lee', lastName: 'Lee' } }],
      witnesses: [
        { name: 'Ito', lastName: 'Ito' },
        { name: 'Roe', lastName: 'Roe' },
      ],
    })
    expect(result.entry('witnesses[1].name')).toMatchObject({ status: 'from_artifact' })
  })

  it('leaves a whole list out when one row cannot be named, and marks no row from_artifact', async () => {
    const result = await readBack(
      {
        w0: 'witnesses[0].lastName',
        w1: { template: '{{fields.witnesses[1].name}}, {{fields.note}}' },
        w1last: 'witnesses[1].lastName',
      },
      {
        fields: {
          note: 'a, b',
          witnesses: [
            { name: 'Ito', lastName: 'Ito' },
            { name: 'Roe', lastName: 'Roe' },
          ],
        },
      },
    )

    expect(result.data.fields).not.toHaveProperty('witnesses')
    expect(result.entry('witnesses[0].lastName')).toMatchObject({
      status: 'not_recoverable',
      reason: expect.stringContaining('witnesses[1] cannot be named'),
    })
    expect(result.report.entries.some((item) => item.status === 'from_artifact')).toBe(false)
  })
})
