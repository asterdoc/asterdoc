/** The members only an Organization has. A party that gives any of them is an Organization. */
export const ORGANIZATION_MEMBERS = ['legalName', 'domicile', 'entityType', 'entityId', 'taxId'] as const

const organizationMembers = new Set<string>(ORGANIZATION_MEMBERS)

/** Match core's party inference: any organization-only member makes an organization; otherwise it is a person. */
export function inferredPartyType(value: object): 'person' | 'organization' {
  return Object.keys(value).some((key) => organizationMembers.has(key)) ? 'organization' : 'person'
}
