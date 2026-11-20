import type { Address, Organization, Person } from '@asterdoc/types'

import { FormatError } from './errors'
import { resolveMessage, type MessageContext } from './messages'
import { aboutInput, isMissing, isRecord, issue, statusForIssues, type Validation } from './shared'
import type {
  AddressFormatOptions,
  AddressLayoutContext,
  ContactFormatKind,
  FormatIssue,
  FormatOptionsByKind,
  FormatterMessages,
  PartyFormatOptions,
  PersonFormatOptions,
  PhoneFormatOptions,
  PhoneProvider,
  PhoneStyle,
} from './types'

export interface NormalizedPhone {
  readonly number: string
  readonly type?: string
  readonly extension?: string
}

export interface NormalizedAddress extends Address {
  readonly countryCode: string | undefined
}

/**
 * The `unsupported` outcome an address returns when its country has no layout.
 * A caller that prints the generic layout instead keys its fallback off this code.
 */
export const UNSUPPORTED_COUNTRY_LAYOUT = 'unsupported_country_layout'

export class UnsupportedAddressLayoutError extends Error {
  readonly country: string

  constructor(country: string) {
    super(`No country-specific address layout is available for ${JSON.stringify(country)}.`)
    this.name = 'UnsupportedAddressLayoutError'
    this.country = country
  }
}

const COUNTRY_ALIASES: Readonly<Record<string, string>> = {
  US: 'US',
  USA: 'US',
  'UNITED STATES': 'US',
  'UNITED STATES OF AMERICA': 'US',
  GB: 'GB',
  UK: 'GB',
  'UNITED KINGDOM': 'GB',
  'GREAT BRITAIN': 'GB',
  DE: 'DE',
  GERMANY: 'DE',
  DEUTSCHLAND: 'DE',
  FR: 'FR',
  FRANCE: 'FR',
  SA: 'SA',
  'SAUDI ARABIA': 'SA',
}

const ORG_KEYS = new Set(['legalName', 'domicile', 'entityType', 'entityId', 'taxId'])
const PERSON_KEYS = new Set(['title', 'firstName', 'middleName', 'lastName', 'suffix'])

export const BUILT_IN_CONTACT_MESSAGES: FormatterMessages = {
  'en-US': {
    'phone.extension': 'ext.',
    'organization.legalName': 'Legal name',
    'organization.entityType': 'Entity type',
    'organization.entityId': 'Entity ID',
    'organization.taxId': 'Tax ID',
    'organization.domicile': 'Domicile',
  },
  'en-GB': {
    'phone.extension': 'ext.',
    'organization.legalName': 'Legal name',
    'organization.entityType': 'Entity type',
    'organization.entityId': 'Entity ID',
    'organization.taxId': 'Tax ID',
    'organization.domicile': 'Domicile',
  },
  'de-DE': {
    'phone.extension': 'Durchwahl',
    'organization.legalName': 'Rechtlicher Name',
    'organization.entityType': 'Rechtsform',
    'organization.entityId': 'Unternehmens-ID',
    'organization.taxId': 'Steuer-ID',
    'organization.domicile': 'Sitz',
  },
  'fr-FR': {
    'phone.extension': 'poste',
    'organization.legalName': 'Nom légal',
    'organization.entityType': 'Forme juridique',
    'organization.entityId': "ID de l'entreprise",
    'organization.taxId': 'N° fiscal',
    'organization.domicile': 'Domicile',
  },
  'ar-SA': {
    'phone.extension': 'تحويلة',
    'organization.legalName': 'الاسم القانوني',
    'organization.entityType': 'نوع الكيان',
    'organization.entityId': 'معرّف الكيان',
    'organization.taxId': 'الرقم الضريبي',
    'organization.domicile': 'الموطن',
  },
}

function stringMember(
  kind: string,
  object: Record<string, unknown>,
  key: string,
  issues: FormatIssue[],
  options: { required?: boolean; minLength?: number; maxLength: number },
): string | undefined {
  const value = object[key]
  if (isMissing(value)) {
    if (options.required) issues.push(issue(kind, 'missing_member', `${key} is required.`, key))
    return undefined
  }
  const minLength = options.minLength ?? 1
  if (typeof value !== 'string' || value.trim().length < minLength || value.length > options.maxLength) {
    issues.push(
      issue(kind, 'invalid_member', `${key} must be a string of ${minLength} to ${options.maxLength} characters.`, key),
    )
    return undefined
  }
  return value
}

export function normalizeCountry(value: string): string | undefined {
  const normalized = value.trim().toUpperCase()
  return COUNTRY_ALIASES[normalized] ?? (/^[A-Z]{2}$/.test(normalized) ? normalized : undefined)
}

export function validateAddress(value: unknown): Validation<NormalizedAddress> {
  if (isMissing(value)) {
    return { ok: false, status: 'missing', issues: [issue('address', 'missing_value', 'Address value is missing.')] }
  }
  if (!isRecord(value)) {
    return {
      ok: false,
      status: 'invalid',
      issues: [issue('address', 'invalid_object', 'Address value must be an object.')],
    }
  }

  const issues: FormatIssue[] = []
  const line1 = stringMember('address', value, 'line1', issues, { required: true, maxLength: 200 })
  const line2 = stringMember('address', value, 'line2', issues, { maxLength: 200 })
  const locality = stringMember('address', value, 'locality', issues, { required: true, maxLength: 200 })
  const region = stringMember('address', value, 'region', issues, { required: true, maxLength: 100 })
  const postalCode = stringMember('address', value, 'postalCode', issues, { required: true, maxLength: 20 })
  const country = stringMember('address', value, 'country', issues, { required: true, minLength: 2, maxLength: 100 })

  if (postalCode !== undefined && !/^[A-Z0-9\s-]{3,20}$/.test(postalCode)) {
    issues.push(
      issue(
        'address',
        'invalid_member',
        'postalCode must contain only uppercase letters, numbers, spaces, or hyphens.',
        'postalCode',
      ),
    )
  }
  if (issues.length > 0) {
    return { ok: false, status: statusForIssues(issues), issues }
  }

  return {
    ok: true,
    value: {
      line1: line1 as string,
      ...(line2 === undefined ? {} : { line2 }),
      locality: locality as string,
      region: region as string,
      postalCode: postalCode as string,
      country: country as string,
      countryCode: normalizeCountry(country as string),
    },
  }
}

function validatePhoneNumber(number: unknown, issues: FormatIssue[], path = 'number'): string | undefined {
  if (isMissing(number)) {
    issues.push(issue('phone', 'missing_member', 'Phone number is required.', path))
    return undefined
  }
  if (typeof number !== 'string' || !/^\+[1-9]\d{1,14}$/.test(number) || number.length < 8) {
    issues.push(
      issue('phone', 'invalid_member', 'Phone number must use canonical E.164 syntax with at most 15 digits.', path),
    )
    return undefined
  }
  return number
}

export function validatePhone(value: unknown): Validation<NormalizedPhone> {
  if (isMissing(value)) {
    return { ok: false, status: 'missing', issues: [issue('phone', 'missing_value', 'Phone value is missing.')] }
  }
  if (typeof value === 'string') {
    const issues: FormatIssue[] = []
    const number = validatePhoneNumber(value, issues, 'number')
    return issues.length > 0
      ? { ok: false, status: 'invalid', issues }
      : { ok: true, value: { number: number as string } }
  }
  if (!isRecord(value)) {
    return {
      ok: false,
      status: 'invalid',
      issues: [issue('phone', 'invalid_object', 'Phone value must be an E.164 string or object.')],
    }
  }

  const issues: FormatIssue[] = []
  const number = validatePhoneNumber(value.number, issues)
  let type: string | undefined
  if (!isMissing(value.type)) {
    if (typeof value.type !== 'string' || value.type.trim().length === 0 || value.type.length > 50) {
      issues.push(
        issue('phone', 'invalid_member', 'Phone type must be a non-empty string of at most 50 characters.', 'type'),
      )
    } else {
      type = value.type
    }
  }
  let extension: string | undefined
  if (!isMissing(value.extension)) {
    if (typeof value.extension !== 'string' || value.extension.length < 1 || value.extension.length > 20) {
      issues.push(
        issue(
          'phone',
          'invalid_member',
          'Phone extension must be a non-empty string of at most 20 characters.',
          'extension',
        ),
      )
    } else {
      extension = value.extension
    }
  }
  if (issues.length > 0) return { ok: false, status: statusForIssues(issues), issues }
  return {
    ok: true,
    value: {
      number: number as string,
      ...(type === undefined ? {} : { type }),
      ...(extension === undefined ? {} : { extension }),
    },
  }
}

type PersonValue = Person | Partial<Person> | Record<string, unknown>

export function validatePerson(value: unknown): Validation<PersonValue> {
  if (isMissing(value)) {
    return { ok: false, status: 'missing', issues: [issue('person', 'missing_value', 'Person value is missing.')] }
  }
  if (!isRecord(value)) {
    return {
      ok: false,
      status: 'invalid',
      issues: [issue('person', 'invalid_object', 'Person value must be an object.')],
    }
  }

  const issues: FormatIssue[] = []
  const name = stringMember('person', value, 'name', issues, { maxLength: 200 })
  const title = stringMember('person', value, 'title', issues, { maxLength: 50 })
  const firstName = stringMember('person', value, 'firstName', issues, { maxLength: 100 })
  const middleName = stringMember('person', value, 'middleName', issues, { maxLength: 100 })
  const lastName = stringMember('person', value, 'lastName', issues, { maxLength: 100 })
  const suffix = stringMember('person', value, 'suffix', issues, { maxLength: 50 })
  const hasName =
    name !== undefined || [title, firstName, middleName, lastName, suffix].some((part) => part !== undefined)
  if (!hasName && issues.length === 0) {
    issues.push(issue('person', 'missing_member', 'Person requires a name or at least one name component.'))
  }
  if (issues.length > 0) return { ok: false, status: statusForIssues(issues), issues }
  return { ok: true, value: value as PersonValue }
}

type OrganizationValue = Organization | Partial<Organization> | Record<string, unknown>

export function validateOrganization(value: unknown): Validation<OrganizationValue> {
  if (isMissing(value)) {
    return {
      ok: false,
      status: 'missing',
      issues: [issue('organization', 'missing_value', 'Organization value is missing.')],
    }
  }
  if (!isRecord(value)) {
    return {
      ok: false,
      status: 'invalid',
      issues: [issue('organization', 'invalid_object', 'Organization value must be an object.')],
    }
  }

  const issues: FormatIssue[] = []
  const name = stringMember('organization', value, 'name', issues, { required: true, maxLength: 200 })
  const legalName = stringMember('organization', value, 'legalName', issues, { maxLength: 200 })
  const domicile = stringMember('organization', value, 'domicile', issues, { maxLength: 100 })
  const entityType = stringMember('organization', value, 'entityType', issues, { maxLength: 100 })
  const entityId = stringMember('organization', value, 'entityId', issues, { maxLength: 100 })
  const taxId = stringMember('organization', value, 'taxId', issues, { maxLength: 100 })
  if (issues.length > 0) return { ok: false, status: statusForIssues(issues), issues }
  return {
    ok: true,
    value: {
      name: name as string,
      ...(legalName === undefined ? {} : { legalName }),
      ...(domicile === undefined ? {} : { domicile }),
      ...(entityType === undefined ? {} : { entityType }),
      ...(entityId === undefined ? {} : { entityId }),
      ...(taxId === undefined ? {} : { taxId }),
    },
  }
}

export type PartyIdentity = 'person' | 'organization'

export type PartyIdentityResolution = PartyIdentity | 'ambiguous' | undefined

/** A party checked against the identity it resolves to. */
export interface ValidatedParty {
  readonly value: Record<string, unknown>
  readonly identity: PartyIdentity
}

/**
 * Infers a party's identity from the members it carries. A member whose value
 * is `null` or `undefined` is not carried: form state often keeps a cleared
 * member as `undefined`.
 */
export function inferPartyIdentity(
  value: Record<string, unknown>,
  options: PartyFormatOptions,
): PartyIdentityResolution {
  if (options.partyType !== undefined) return options.partyType
  const hasOrganizationIdentity = [...ORG_KEYS].some((key) => !isMissing(value[key]))
  const hasPersonIdentity = [...PERSON_KEYS].some((key) => !isMissing(value[key]))
  if (hasOrganizationIdentity && hasPersonIdentity) return 'ambiguous'
  if (hasOrganizationIdentity) return 'organization'
  if (hasPersonIdentity) return 'person'
  return undefined
}

export function validateParty(value: unknown, options: PartyFormatOptions): Validation<ValidatedParty> {
  if (isMissing(value)) {
    return { ok: false, status: 'missing', issues: [issue('party', 'missing_value', 'Party value is missing.')] }
  }
  if (!isRecord(value)) {
    return {
      ok: false,
      status: 'invalid',
      issues: [issue('party', 'invalid_object', 'Party value must be an object.')],
    }
  }
  const identity = inferPartyIdentity(value, options)
  if (identity === undefined || identity === 'ambiguous') {
    return {
      ok: false,
      status: 'invalid',
      issues: [
        issue(
          'party',
          'ambiguous_identity',
          'Party identity is ambiguous; supply a person or organization member or partyType option.',
        ),
      ],
    }
  }
  const validation = identity === 'person' ? validatePerson(value) : validateOrganization(value)
  if (!validation.ok) {
    return {
      ok: false,
      status: validation.status,
      issues: validation.issues.map((item) => ({
        ...item,
        kind: 'party',
        path: item.path === undefined ? identity : `${identity}.${item.path}`,
      })),
    }
  }
  return { ok: true, value: { value, identity } }
}

export function formatAddress(
  address: NormalizedAddress,
  options: AddressFormatOptions,
  context: AddressLayoutContext,
): string {
  const countryCode = options.layoutCountry?.toUpperCase() ?? address.countryCode
  if (options.layout === 'generic') return genericAddress(address)
  const custom = Object.entries(options.countryLayouts ?? {}).find(
    ([country]) => country.toUpperCase() === countryCode,
  )?.[1]
  if (custom !== undefined) return custom(address, context)
  if (countryCode === undefined || COUNTRY_LAYOUTS[countryCode] === undefined) {
    throw new UnsupportedAddressLayoutError(address.country)
  }
  return COUNTRY_LAYOUTS[countryCode](address, context)
}

function genericAddress(address: NormalizedAddress): string {
  return [address.line1, address.line2, address.locality, address.region, address.postalCode, address.country]
    .filter((part): part is string => typeof part === 'string' && part.length > 0)
    .join(', ')
}

function countryAddress(parts: readonly (string | undefined)[]): string {
  return parts.filter((part): part is string => typeof part === 'string' && part.length > 0).join(', ')
}

const COUNTRY_LAYOUTS: Readonly<Record<string, (address: NormalizedAddress, context: AddressLayoutContext) => string>> =
  {
    US: (address) =>
      countryAddress([
        address.line1,
        address.line2,
        address.locality,
        `${address.region} ${address.postalCode}`,
        address.country,
      ]),
    GB: (address) =>
      countryAddress([
        address.line1,
        address.line2,
        address.locality,
        address.region,
        address.postalCode,
        address.country,
      ]),
    DE: (address) =>
      countryAddress([
        address.line1,
        address.line2,
        `${address.postalCode} ${address.locality}`,
        address.region,
        address.country,
      ]),
    FR: (address) =>
      countryAddress([
        address.line1,
        address.line2,
        `${address.postalCode} ${address.locality}`,
        address.region,
        address.country,
      ]),
    SA: (address) =>
      countryAddress([
        address.line1,
        address.line2,
        `${address.postalCode} ${address.locality}`,
        address.region,
        address.country,
      ]),
  }

/** The code a format fails with when the formatter lacks the provider it needs. */
export const MISSING_FORMAT_PROVIDER = 'missing_format_provider'

/** The code a phone style other than `e164` fails with for a number that is not valid in any numbering plan. */
export const INVALID_PHONE = 'invalid_phone'

/** The code `national` and `digits` fail with for a number outside the numbering plan `phone.region` names. */
export const PHONE_REGION_MISMATCH = 'phone_region_mismatch'

/** The entry point of the phone provider, which every phone style but `e164` needs. */
export const PHONE_PROVIDER_ENTRY_POINT = '@asterdoc/format/phone'

const PHONE_STYLES: readonly PhoneStyle[] = ['e164', 'international', 'national', 'digits']

function styledNumber(number: string, options: PhoneFormatOptions, provider: PhoneProvider | undefined): string {
  const style = options.style ?? 'e164'
  if (style === 'e164') return number
  if (!provider) {
    throw new FormatError('unsupported', 'phone', [
      issue(
        'phone',
        MISSING_FORMAT_PROVIDER,
        `Phone style "${style}" needs the phone provider: create the formatter with providers: { phone: phoneProvider } from ${PHONE_PROVIDER_ENTRY_POINT}.`,
      ),
    ])
  }
  const parsed = provider.parse(number)
  if (!parsed) {
    const about = aboutInput(
      number,
      (shown) => `${shown} is not a valid phone number in any numbering plan, so it cannot print as ${style}.`,
      false,
    )
    throw new FormatError('invalid', 'phone', [
      issue('phone', INVALID_PHONE, about.message, 'number', undefined, about.redactedMessage),
    ])
  }
  if (options.region !== undefined && (style === 'national' || style === 'digits')) {
    const expected = provider.callingCode(options.region)
    if (expected !== parsed.countryCallingCode) {
      const about = aboutInput(
        number,
        (shown) =>
          `${shown} has country calling code +${parsed.countryCallingCode}, but the box expects a number of region ${options.region}${expected === undefined ? '' : ` (+${expected})`}; printed as ${style} it would lose its calling code.`,
        false,
      )
      throw new FormatError('invalid', 'phone', [
        issue('phone', PHONE_REGION_MISMATCH, about.message, 'number', undefined, about.redactedMessage),
      ])
    }
  }
  if (style === 'international') return parsed.international
  if (style === 'national') return parsed.national
  return parsed.nationalNumber
}

export function formatPhone(
  phone: NormalizedPhone,
  options: PhoneFormatOptions,
  context: MessageContext,
  provider?: PhoneProvider,
): string {
  const number = styledNumber(phone.number, options, provider)
  if (phone.extension === undefined) return number
  const label = options.extensionLabel ?? resolveMessage(context, 'phone.extension')
  return `${number} ${label} ${phone.extension}`
}

function nameParts(value: Record<string, unknown>, keys: readonly string[]): string[] {
  return keys.map((key) => value[key]).filter((part): part is string => typeof part === 'string' && part.length > 0)
}

function familyFirst(value: Record<string, unknown>): string | undefined {
  if (nameParts(value, ['firstName', 'middleName', 'lastName']).length === 0) return undefined
  const [last] = nameParts(value, ['lastName'])
  const rest = nameParts(value, ['firstName', 'middleName', 'suffix']).join(' ')
  return last === undefined ? rest : rest ? `${last}, ${rest}` : last
}

export function formatPerson(person: PersonValue, options: PersonFormatOptions = {}): string {
  const value = person as Record<string, unknown>
  if (options.order === 'family-first') {
    const ordered = familyFirst(value)
    if (ordered !== undefined) return ordered
  }
  if (typeof value.name === 'string' && value.name.length > 0) return value.name
  return nameParts(value, ['title', 'firstName', 'middleName', 'lastName', 'suffix']).join(' ')
}

export function formatOrganization(organization: OrganizationValue, context: MessageContext): string {
  const value = organization as Record<string, unknown>
  const details: string[] = []
  if (typeof value.legalName === 'string' && value.legalName !== value.name)
    details.push(`${resolveMessage(context, 'organization.legalName')}: ${value.legalName}`)
  if (typeof value.entityType === 'string')
    details.push(`${resolveMessage(context, 'organization.entityType')}: ${value.entityType}`)
  if (typeof value.entityId === 'string')
    details.push(`${resolveMessage(context, 'organization.entityId')}: ${value.entityId}`)
  if (typeof value.taxId === 'string') details.push(`${resolveMessage(context, 'organization.taxId')}: ${value.taxId}`)
  if (typeof value.domicile === 'string')
    details.push(`${resolveMessage(context, 'organization.domicile')}: ${value.domicile}`)
  return details.length === 0 ? String(value.name) : `${String(value.name)} (${details.join(', ')})`
}

export function validateAddressOptions(options: AddressFormatOptions): void {
  if (options.layout !== undefined && options.layout !== 'country' && options.layout !== 'generic') {
    throw new Error('Address layout must be "country" or "generic".')
  }
  if (
    options.layoutCountry !== undefined &&
    (typeof options.layoutCountry !== 'string' || !/^[A-Z]{2}$/i.test(options.layoutCountry))
  ) {
    throw new Error('Address layoutCountry must be an ISO alpha-2 code.')
  }
  if (options.countryLayouts !== undefined) {
    if (!isRecord(options.countryLayouts)) throw new Error('Address countryLayouts must be an object.')
    for (const [country, formatter] of Object.entries(options.countryLayouts)) {
      if (!/^[A-Z]{2}$/.test(country.toUpperCase()) || typeof formatter !== 'function') {
        throw new Error('Address countryLayouts keys must be ISO alpha-2 codes with function values.')
      }
    }
  }
}

export function validatePhoneOptions(options: PhoneFormatOptions): void {
  if (
    options.extensionLabel !== undefined &&
    (typeof options.extensionLabel !== 'string' || options.extensionLabel.trim().length === 0)
  ) {
    throw new Error('Phone extensionLabel must be a non-empty string.')
  }
  if (options.style !== undefined && !PHONE_STYLES.includes(options.style)) {
    throw new Error('Phone style must be "e164", "international", "national", or "digits".')
  }
  if (options.region !== undefined && (typeof options.region !== 'string' || !/^[A-Z]{2}$/.test(options.region))) {
    throw new Error('Phone region must be an uppercase ISO 3166-1 alpha-2 code.')
  }
}

export function validatePersonOptions(options: PersonFormatOptions): void {
  if (options.order !== undefined && options.order !== 'given-first' && options.order !== 'family-first') {
    throw new Error('Person order must be "given-first" or "family-first".')
  }
}

export function validatePartyOptions(options: PartyFormatOptions): void {
  if (options.partyType !== undefined && options.partyType !== 'person' && options.partyType !== 'organization') {
    throw new Error('Party partyType must be "person" or "organization".')
  }
  if (options.person !== undefined) {
    if (!isRecord(options.person)) throw new Error('Party person options must be an object.')
    validatePersonOptions(options.person)
  }
}

/** Rejects contact options a formatter cannot act on. Organization takes none. */
export function validateContactOptions<K extends ContactFormatKind>(kind: K, options: FormatOptionsByKind[K]): void {
  if (kind === 'address') validateAddressOptions(options as AddressFormatOptions)
  if (kind === 'phone') validatePhoneOptions(options as PhoneFormatOptions)
  if (kind === 'person') validatePersonOptions(options as PersonFormatOptions)
  if (kind === 'party') validatePartyOptions(options as PartyFormatOptions)
}
