import {
  INVALID_PHONE,
  redactedValue,
  MASK_MISMATCH,
  canonicalizeMasked,
  countryName,
  findSubdivision,
  isCountryCode,
  regionName,
  resolveAddressRegion,
  resolveCountry,
  resolveRegion,
  type PlaceCandidate,
  type PlaceFailure,
  type MaskInputForm,
  type PlaceIssueCode,
} from '@asterdoc/format'
import { phoneProvider } from '@asterdoc/format/phone'
import { regionsProvider as regions } from '@asterdoc/format/regions'
import type { EnumOption, Form, FormField } from '@asterdoc/types'
import type { ValidationError } from '@/types'
import { isSensitiveField } from '@/logic/shared/sensitive-values'
import { derivedDefinition } from '@/utils/definition-cache'

/** Whether input is a complete value or a value still being filled in. */
export type CanonicalizationMode = 'progressive' | 'complete'

export interface CanonicalizeOptions {
  /** The input locale: country names in it are accepted besides English names. */
  locale?: string
  /**
   * `progressive` accepts a masked prefix, as a draft in progress holds it;
   * `complete` refuses a masked value that does not fill its mask.
   */
  mode: CanonicalizationMode
  /**
   * How a partial masked value is written: `canonical` (the default) for
   * agents, API calls and stored data, `formatted` for an editor that shows
   * the mask's literals. A complete value is read in either form.
   */
  input?: MaskInputForm
  /** The path issues are reported at, such as `fields.homeAddress`. */
  path?: string
  /**
   * The value stored before this write. A patch to a `codes: true` address
   * is canonicalized merged over the stored address, so a new region is read
   * in the stored country and a new country is checked against the stored
   * region.
   */
  current?: unknown
  /**
   * Whether the value sits under a sensitive field. A refusal of a sensitive
   * input names it as `[redacted]` with its kind and length and offers no
   * candidates.
   */
  sensitive?: boolean
}

/** Why an input could not be stored as a canonical value, with what to choose from instead. */
/** The code a phone number fails with when it does not have its field's country calling code. */
export const PHONE_COUNTRY_CODE = 'phone_country_code'

export interface CanonicalizationIssue {
  code: PlaceIssueCode | typeof MASK_MISMATCH | typeof INVALID_PHONE | typeof PHONE_COUNTRY_CODE
  path: string
  message: string
  candidates: PlaceCandidate[]
}

export type CanonicalizeResult = { success: true; value: unknown } | { success: false; issues: CanonicalizationIssue[] }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function join(path: string, segment: string | number): string {
  return path === '' ? String(segment) : `${path}.${segment}`
}

function placeIssue(path: string, outcome: PlaceFailure, sensitive: boolean): CanonicalizationIssue {
  if (sensitive) return { code: outcome.code, path, message: outcome.redactedMessage, candidates: [] }
  return { code: outcome.code, path, message: outcome.message, candidates: [...outcome.candidates] }
}

/**
 * Whether a field, or a field nested in it, stores a canonical form (place
 * codes, a postal code in capital letters, or a masked value without its literals) or is checked against a
 * constraint the schema cannot state: a phone's country calling code, or takes
 * a phone number given with no country calling code.
 */
export function hasCanonicalValues(field: FormField): boolean {
  switch (field.type) {
    case 'text':
      return field.mask !== undefined
    case 'phone':
    case 'country':
    case 'region':
    case 'address':
      return true
    case 'enum':
    case 'multiselect':
      return field.enum.some((option) => typeof option.value === 'string' && option.value !== option.value.trim())
    case 'fieldset':
      return Object.values(field.fields).some(hasCanonicalValues)
    case 'list':
      return hasCanonicalValues(field.item)
    default:
      return false
  }
}

function withPostalCode(value: Record<string, unknown>): Record<string, unknown> {
  return typeof value.postalCode === 'string' ? { ...value, postalCode: value.postalCode.toUpperCase() } : value
}

function canonicalAddress(
  value: Record<string, unknown>,
  options: CanonicalizeOptions,
  path: string,
  issues: CanonicalizationIssue[],
  sensitive: boolean,
): Record<string, unknown> {
  const next = { ...value }
  let country: string | undefined
  if (typeof value.country === 'string') {
    const outcome = resolveCountry(value.country, { locale: options.locale, regions })
    if (outcome.ok) next.country = country = outcome.value
    else issues.push(placeIssue(join(path, 'country'), outcome, sensitive))
  }
  if (typeof value.region !== 'string') return next
  if (country === undefined) {
    if (typeof value.country !== 'string') {
      issues.push({
        code: 'needs_country',
        path: join(path, 'region'),
        message: 'A subdivision is stored as a code, which needs the address country.',
        candidates: [],
      })
    }
    return next
  }
  const outcome = resolveAddressRegion(value.region, country, regions)
  if (outcome.ok) next.region = outcome.value
  else issues.push(placeIssue(join(path, 'region'), outcome, sensitive))
  return next
}

const NATIONAL_NUMBER = /^\d{4,15}$/

/**
 * A phone number given with no country calling code, as the E.164 number of
 * the plan of `callingCode` (without `+`, such as `1`). Spaces, dots, dashes
 * and brackets are dropped. Returns `undefined` unless the result is a valid
 * number of that plan.
 *
 * @example
 * ```ts
 * completePhoneNumber('(503) 555-0162', '1') // '+15035550162'
 * completePhoneNumber('555-0162', '1') // undefined
 * ```
 */
export function completePhoneNumber(number: string, callingCode: string): string | undefined {
  const digits = number.replace(/[\s().-]/g, '')
  if (!NATIONAL_NUMBER.test(digits)) return undefined
  const parsed = phoneProvider.parse(`+${callingCode}${digits}`)
  return parsed?.countryCallingCode === callingCode ? parsed.number : undefined
}

function internationalPhone(value: Record<string, unknown>, callingCode: string | undefined): Record<string, unknown> {
  if (typeof value.number !== 'string' || callingCode === undefined) return value
  const number = completePhoneNumber(value.number, callingCode)
  return number === undefined ? value : { ...value, number }
}

function checkedPhone(
  countryCode: string,
  value: Record<string, unknown>,
  path: string,
  issues: CanonicalizationIssue[],
  sensitive: boolean,
): void {
  const { number } = value
  if (typeof number !== 'string') return
  const shown = sensitive ? redactedValue(number) : number
  const at = join(path, 'number')
  const parsed = phoneProvider.parse(number)
  if (!parsed) {
    issues.push({
      code: INVALID_PHONE,
      path: at,
      message: `${shown} is not a valid phone number of the +${countryCode} plan this field takes.`,
      candidates: [],
    })
  } else if (parsed.countryCallingCode !== countryCode) {
    issues.push({
      code: PHONE_COUNTRY_CODE,
      path: at,
      message: `${shown} has country calling code +${parsed.countryCallingCode}; this field takes only +${countryCode} numbers.`,
      candidates: [],
    })
  }
}

function storedOption(options: readonly EnumOption[], value: unknown): unknown {
  if (typeof value !== 'string' || options.some((option) => option.value === value)) return value
  const trimmed = value.trim()
  const matches = options.filter((option) => typeof option.value === 'string' && option.value.trim() === trimmed)
  return matches.length === 1 ? matches[0]!.value : value
}

function mergedOver(current: unknown, value: Record<string, unknown>): Record<string, unknown> {
  if (!isRecord(current)) return value
  const merged: Record<string, unknown> = { ...current }
  for (const [key, member] of Object.entries(value)) if (member !== undefined) merged[key] = member
  return merged
}

function canonicalize(
  field: FormField,
  value: unknown,
  options: CanonicalizeOptions,
  path: string,
  issues: CanonicalizationIssue[],
  inherited: boolean,
  current?: unknown,
): unknown {
  if (value === null || value === undefined || !hasCanonicalValues(field)) return value
  const sensitive = inherited || isSensitiveField(field)
  switch (field.type) {
    case 'text': {
      if (typeof value !== 'string' || field.mask === undefined) return value
      const read = canonicalizeMasked(field.mask, value, { mode: options.mode, input: options.input ?? 'canonical' })
      if (read.success) return read.value
      const message = sensitive ? read.redactedMessage : read.message
      issues.push({ code: MASK_MISMATCH, path, message, candidates: [] })
      return value
    }
    case 'country': {
      if (typeof value !== 'string') return value
      const outcome = resolveCountry(value, { locale: options.locale, regions })
      if (outcome.ok) return outcome.value
      issues.push(placeIssue(path, outcome, sensitive))
      return value
    }
    case 'region': {
      if (typeof value !== 'string') return value
      const outcome = resolveRegion(value, { country: field.country, regions })
      if (outcome.ok) return outcome.value
      issues.push(placeIssue(path, outcome, sensitive))
      return value
    }
    case 'enum':
      return storedOption(field.enum, value)
    case 'multiselect':
      return Array.isArray(value) ? value.map((item) => storedOption(field.enum, item)) : value
    case 'phone': {
      if (!isRecord(value)) return value
      const phone = internationalPhone(value, field.countryCode)
      if (field.countryCode !== undefined) checkedPhone(field.countryCode, phone, path, issues, sensitive)
      return phone
    }
    case 'address': {
      if (!isRecord(value)) return value
      const address = withPostalCode(value)
      return field.codes === true
        ? canonicalAddress(mergedOver(current, address), options, path, issues, sensitive)
        : address
    }
    case 'fieldset': {
      if (!isRecord(value)) return value
      const next = { ...value }
      const stored = isRecord(current) ? current : undefined
      for (const [key, child] of Object.entries(field.fields)) {
        if (Object.hasOwn(value, key))
          next[key] = canonicalize(child, value[key], options, join(path, key), issues, sensitive, stored?.[key])
      }
      return next
    }
    case 'list':
      return Array.isArray(value)
        ? value.map((item, index) => canonicalize(field.item, item, options, join(path, index), issues, sensitive))
        : value
    default:
      return value
  }
}

/**
 * The canonical form of a field value: a `country` field's ISO 3166-1
 * alpha-2 code, a `region` field's full ISO 3166-2 code, a `codes: true`
 * address's country and region codes, any address's postal code in capital
 * letters, a masked `text` field's token
 * characters without the mask's literals, and the stored option of an `enum`
 * or `multiselect` value that equals exactly one option after trimming the
 * spaces at its ends (`"TX"` for the option `" TX"`), and a `phone` number
 * given with no country calling code under the field's `countryCode`,
 * when it is a valid number there, through `list` items and `fieldset` members. Every other value passes through untouched. An input
 * that does not name exactly one place fails with the outcome and its
 * candidates; a masked value that does not fit fails with `mask_mismatch`
 * and a message that names the expected shape. Canonicalizing a canonical
 * value returns it unchanged.
 */
export function canonicalizeFieldValue(
  field: FormField,
  value: unknown,
  options: CanonicalizeOptions,
): CanonicalizeResult {
  const issues: CanonicalizationIssue[] = []
  const canonical = canonicalize(
    field,
    value,
    options,
    options.path ?? '',
    issues,
    options.sensitive === true,
    options.current,
  )
  return issues.length > 0 ? { success: false, issues } : { success: true, value: canonical }
}

/** The members of an address that a `codes: true` address stores as codes. */
export type AddressCodeMember = 'country' | 'region'

/**
 * The canonical form of one member of a `codes: true` address: its country
 * as an alpha-2 code, or its region as the code after the dash, read in the
 * country of `owner`, the address the member is written into. A region with no
 * owner country fails with `needs_country`.
 */
export function canonicalizeAddressMember(
  member: AddressCodeMember,
  value: unknown,
  options: CanonicalizeOptions & { owner?: unknown },
): CanonicalizeResult {
  const path = options.path ?? member
  const sensitive = options.sensitive === true
  if (typeof value !== 'string') return { success: true, value }
  if (member === 'country') {
    const outcome = resolveCountry(value, { locale: options.locale, regions })
    if (!outcome.ok) return { success: false, issues: [placeIssue(path, outcome, sensitive)] }
    const storedRegion =
      isRecord(options.owner) && typeof options.owner.region === 'string' ? options.owner.region : undefined
    if (storedRegion !== undefined) {
      const region = resolveAddressRegion(storedRegion, outcome.value, regions)
      if (!region.ok)
        return {
          success: false,
          issues: [
            placeIssue(
              path.endsWith('country') ? `${path.slice(0, -'country'.length)}region` : path,
              region,
              sensitive,
            ),
          ],
        }
    }
    return { success: true, value: outcome.value }
  }
  const ownerCountry =
    isRecord(options.owner) && typeof options.owner.country === 'string' ? options.owner.country : undefined
  const country =
    ownerCountry === undefined ? undefined : resolveCountry(ownerCountry, { locale: options.locale, regions })
  if (!country?.ok) {
    return {
      success: false,
      issues: [
        {
          code: 'needs_country',
          path,
          message: 'A subdivision is stored as a code, which needs the address country.',
          candidates: [],
        },
      ],
    }
  }
  const outcome = resolveAddressRegion(value, country.value, regions)
  return outcome.ok
    ? { success: true, value: outcome.value }
    : { success: false, issues: [placeIssue(path, outcome, sensitive)] }
}

/** {@link canonicalizeFieldValue} over a record of field values keyed like `fields`. */
export function canonicalizeFieldValues(
  fields: Readonly<Record<string, FormField>> | undefined,
  values: unknown,
  options: CanonicalizeOptions,
): CanonicalizeResult {
  if (!fields || !isRecord(values)) return { success: true, value: values }
  const issues: CanonicalizationIssue[] = []
  const next: Record<string, unknown> = { ...values }
  const stored = isRecord(options.current) ? options.current : undefined
  for (const [key, field] of Object.entries(fields)) {
    if (Object.hasOwn(values, key))
      next[key] = canonicalize(
        field,
        values[key],
        options,
        join(options.path ?? '', key),
        issues,
        options.sensitive === true,
        stored?.[key],
      )
  }
  return issues.length > 0 ? { success: false, issues } : { success: true, value: next }
}

/** A canonicalization issue as a validation error that keeps its code and candidates. */
export function canonicalizationError(issue: CanonicalizationIssue): ValidationError {
  return { field: issue.path, message: issue.message, code: issue.code, candidates: issue.candidates }
}

function countryWords(code: unknown, locale: string | undefined): string | undefined {
  return isCountryCode(code) ? countryName(code, locale) : undefined
}

function regionWords(code: unknown, locale: string | undefined): string | undefined {
  const subdivision = typeof code === 'string' ? findSubdivision(code, regions) : undefined
  return subdivision ? `${regionName(subdivision)}, ${countryName(subdivision.country, locale)}` : undefined
}

function collectNames(
  field: FormField,
  value: unknown,
  path: string,
  locale: string | undefined,
  names: Record<string, string>,
): void {
  if (value === null || value === undefined || !hasCanonicalValues(field)) return
  const add = (at: string, words: string | undefined) => {
    if (words !== undefined) names[at] = words
  }
  switch (field.type) {
    case 'country':
      return add(path, countryWords(value, locale))
    case 'region':
      return add(path, regionWords(value, locale))
    case 'address': {
      if (!isRecord(value) || field.codes !== true) return
      add(join(path, 'country'), countryWords(value.country, locale))
      if (isCountryCode(value.country) && typeof value.region === 'string') {
        add(join(path, 'region'), regionWords(`${value.country}-${value.region}`, locale))
      }
      return
    }
    case 'fieldset':
      if (!isRecord(value)) return
      for (const [key, child] of Object.entries(field.fields))
        collectNames(child, value[key], join(path, key), locale, names)
      return
    case 'list':
      if (Array.isArray(value))
        value.forEach((item, index) => collectNames(field.item, item, join(path, index), locale, names))
      return
    default:
      return
  }
}

/**
 * The words for each stored country and region code in a form's field values,
 * keyed by path (`fields.homeAddress.region`): `Canada` for a country and
 * `Ontario, Canada` for a subdivision. An agent confirms a value with these
 * words, never with a bare code. Country names are in `locale` (English by
 * default); subdivision names are English.
 */
export function placeDisplayNames(
  fields: Readonly<Record<string, FormField>> | undefined,
  values: unknown,
  options: { locale?: string } = {},
): Record<string, string> {
  const names: Record<string, string> = {}
  if (!fields || !isRecord(values)) return names
  for (const [key, field] of Object.entries(fields))
    collectNames(field, values[key], join('fields', key), options.locale, names)
  return names
}

function hasMask(field: FormField): boolean {
  if (field.type === 'text') return field.mask !== undefined
  if (field.type === 'list') return hasMask(field.item)
  if (field.type === 'fieldset') return Object.values(field.fields).some(hasMask)
  return false
}

function relaxed(field: FormField): FormField {
  if (field.type === 'text' && field.mask !== undefined) {
    const { minLength: _minLength, maxLength: _maxLength, pattern: _pattern, ...rest } = field
    return rest
  }
  if (field.type === 'list') return { ...field, item: relaxed(field.item) as typeof field.item }
  if (field.type === 'fieldset')
    return {
      ...field,
      fields: Object.fromEntries(Object.entries(field.fields).map(([key, child]) => [key, relaxed(child)])),
    }
  return field
}

/**
 * The form a progressive write validates against: a masked text field keeps
 * its mask but not its `pattern`, `minLength` and `maxLength`, which apply to
 * the complete value only.
 */
export function progressiveForm<F extends Form>(form: F): F {
  const fields = form.fields ?? {}
  if (!Object.values(fields).some(hasMask)) return form
  return derivedDefinition(form, 'progressive-form', () => ({
    ...form,
    fields: Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, relaxed(field)])),
  }))
}
