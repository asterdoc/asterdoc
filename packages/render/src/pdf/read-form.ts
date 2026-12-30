import { parse as parseExpr, type Expr } from '@asterdoc/expr'
import { defaultFormatter } from '../default-formatter'
import {
  canonicalizeMasked,
  currencyFractionDigits,
  parseDatePattern,
  parseDatePatternText,
  parseMask,
  resolveAddressRegion,
  resolveCountry,
  resolveRegion,
  type MaskSlot,
  type ParsedDatePattern,
  type ParsedMask,
  type PlaceOutcome,
} from '@asterdoc/format'
import { phoneProvider } from '@asterdoc/format/phone'
import type {
  BinaryContent,
  Bindings,
  EnumOption,
  EnumOptionValue,
  Form,
  FormField,
  FormParty,
  Formatter,
  LayerBooleanFormat,
  LayerCountryFormat,
  LayerDateFormat,
  LayerFormat,
  LayerPhoneFormat,
  LayerRegionFormat,
  ValueFormat,
  ValuePart,
  ValueTextFormat,
} from '@asterdoc/types'
import { effectiveMask, validateFieldBindings } from '../text/field-formatter'
import {
  assertBindingFormats,
  fieldDefinition,
  bindingFields,
  parseBindings,
  borrowedBindingsProblem,
  resolveLayerBindings,
  splitPartIndex,
  templateSlotPart,
} from '../layer-bindings'
import type { BindingTemplate, BindingTemplatePiece, BindingTemplateSlot } from '../template/binding'
import { formatterFor, mergeFormats } from '../presentation'
import { bindingDeclaration } from '../parts/rules'
import { pathSegments } from '../path'
import { inferredPartyType } from '../party-type'
import { acroFields, buttonChoices, buttonState, isSelectedState, storedValue, type AcroField } from './acroform'
import { PdfLimitError } from './limits'
import { PdfEncryptedError, PdfModel } from './syntax'
import { byteString, decodeNameText, decodeTextString } from './text-string'

/** Why a PDF could not be read as the artifact's filled form. */
export type PdfExtractionErrorCode =
  | 'malformed_pdf'
  | 'no_form_fields'
  | 'not_matching'
  | 'no_pdf_layer'
  | 'layer_required'
  | 'layer_not_found'
  | 'not_pdf_layer'
  | 'unknown_bindings_source'

/** Extraction refused the input. `code` says which failure case applies. */
export class PdfExtractionError extends Error {
  readonly code: PdfExtractionErrorCode

  constructor(code: PdfExtractionErrorCode, message: string) {
    super(message)
    this.name = 'PdfExtractionError'
    this.code = code
  }
}

/**
 * What happened to one artifact path the layer's bindings target, or to a
 * value extraction adds from the artifact's declarations. `recovered` is read
 * from the PDF alone. `from_artifact` is a value the PDF does not hold in
 * full, completed from what the artifact declares, and its `reason` says what
 * was taken: a phone printed as its national number, with the field's
 * `countryCode` or the calling code assumed from the binding's
 * `phone.region` (then `lossy`), keeps its box as a source; a member no box
 * prints, such as a party's `id`, a `name` composed from its name parts or a
 * `legalName` that copies the name, has a source only when its box is bound
 * but empty.
 */
export type PdfExtractionStatus = 'recovered' | 'from_artifact' | 'empty' | 'not_recoverable' | 'unparseable'

/** One PDF field that carries a binding target, with the raw value read from it. */
export interface PdfExtractionSource {
  /** Fully qualified AcroForm field name. */
  field: string
  /** Raw PDF value: the text, the selected option, or a button state name. Absent when the field has none. */
  value?: string
}

/** One entry per artifact path the layer's bindings target. */
export interface PdfExtractionEntry {
  /** The binding target, as written in the layer's bindings. */
  path: string
  status: PdfExtractionStatus
  /** Every PDF field that carries this path. */
  sources: PdfExtractionSource[]
  /**
   * Why the value is not recoverable or could not be parsed, what was taken
   * from the artifact, or how a `recovered` value was read, such as a box
   * meant for a national number that states a full number with `+`.
   */
  reason?: string
  /**
   * Set on every `recovered` and `from_artifact` entry: true when the format
   * the value was printed with drops detail, or a part of it was assumed,
   * such as a phone's calling code from `phone.region`, so the value is the
   * person's answer but may not be exactly the one filled.
   */
  lossy?: boolean
  /**
   * Set when a `recovered` value came from a computed box that prints only a
   * projection of the underlying string (such as a `charAt(path, 0)` initial).
   */
  projection?: 'initial'
}

/** A PDF field that holds a value no binding covers. */
export interface PdfUnboundField {
  field: string
  type: 'text' | 'checkbox' | 'radio' | 'dropdown'
  value: string
}

export interface PdfExtractionReport {
  entries: PdfExtractionEntry[]
  unbound: PdfUnboundField[]
  /** Binding keys absent from the PDF when extracted with `allowMissingFields`. */
  missingFields?: string[]
}

/**
 * Partial artifact data in the fill payload shape. It holds recovered values
 * and the values completed from the artifact's declarations, never guesses;
 * the report marks each completed one `from_artifact`, and flags a lossy one.
 */
export interface PdfExtractedData {
  fields: Record<string, unknown>
  parties?: Record<string, unknown>
  annexes?: Record<string, unknown>
}

export interface PdfExtraction {
  data: PdfExtractedData
  report: PdfExtractionReport
}

export interface ExtractPdfDataOptions {
  /** The filled PDF. It is read, never modified. */
  pdf: BinaryContent
  /** The artifact whose layer produced the PDF. */
  form: Form
  /** The PDF layer's bindings: AcroForm field name to artifact path, as strings or binding objects. */
  bindings: Bindings
  /** The formatter the PDF was filled with. Defaults to the default formatter. */
  formatter?: Formatter
  /**
   * The format the PDF layer declares, applied over `formatter` as it was
   * when filling, with each binding's own format merged over it. With
   * `money.currencyDisplay: 'none'`, an amount is read in the currency its
   * field declares.
   */
  format?: LayerFormat
  /**
   * Extract the matching bindings even when the PDF lacks some bound AcroForm
   * fields (such as an official issuer PDF missing fields repaired in the
   * artifact's template). Still throws `not_matching` when none match.
   */
  allowMissingFields?: boolean
}

// ---------------------------------------------------------------------------
// Reading the PDF
// ---------------------------------------------------------------------------

interface FieldState {
  field: AcroField
  /** Raw text for text and dropdown fields, the state name for buttons. */
  raw?: string
  /** Exact decoded text string for text fields, even when whitespace-only. */
  exactRaw?: string
  label?: string
  /** Every selected dropdown value. */
  selected?: string[]
  /** For buttons: whether a non-Off state is set. */
  on?: boolean
}

function readField(model: PdfModel, field: AcroField): FieldState {
  if (field.type === 'checkbox' || field.type === 'radio') {
    const state = buttonState(model, field)
    if (state === undefined) return { field, on: false }
    const raw = decodeNameText(state)
    const label = buttonChoices(model, field).find((choice) => choice.state === state)?.label
    return { field, raw, on: isSelectedState(state), ...(label !== undefined && label !== raw && { label }) }
  }
  const value = storedValue(model, field)
  if (field.type === 'dropdown') {
    const selected = (Array.isArray(value) ? value : [value])
      .map((entry) => (typeof entry === 'string' ? decodeTextString(entry) : undefined))
      .filter((entry): entry is string => entry !== undefined && entry.trim() !== '')
    return { field, raw: selected.length > 0 ? selected.join(', ') : undefined, selected }
  }
  const decoded = typeof value === 'string' ? decodeTextString(value) : undefined
  const text = decoded !== undefined && decoded.trim() !== '' ? decoded : undefined
  const exactRaw = decoded !== undefined && decoded.length > 0 ? decoded : undefined
  return { field, raw: text, ...(exactRaw !== undefined && { exactRaw }) }
}

function assertReadablePdf(bytes: Uint8Array): void {
  const head = byteString(bytes.subarray(0, 1024))
  if (!head.includes('%PDF-')) {
    throw new PdfExtractionError('malformed_pdf', 'The input is not a PDF: it has no %PDF- header.')
  }
  // A cut-off incremental update still holds the earlier revision's marker, so
  // the file must end at its last one.
  const tail = byteString(bytes.subarray(Math.max(0, bytes.length - 2048)))
  const end = tail.lastIndexOf('%%EOF')
  if (end === -1 || !/^[\s\0]*$/.test(tail.slice(end + 5))) {
    throw new PdfExtractionError('malformed_pdf', 'The PDF is truncated: it does not end with an end-of-file marker.')
  }
}

async function loadFormFields(
  bytes: BinaryContent,
): Promise<{ model: PdfModel; fields: AcroField[]; names: ReadonlySet<string> }> {
  assertReadablePdf(bytes)
  let model: PdfModel
  try {
    model = await PdfModel.load(bytes)
  } catch (error) {
    if (error instanceof PdfEncryptedError || error instanceof PdfLimitError) throw error
    throw new PdfExtractionError(
      'malformed_pdf',
      `The PDF could not be parsed: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  let fields: AcroField[]
  try {
    fields = acroFields(model)?.fields ?? []
  } catch (error) {
    if (error instanceof PdfLimitError) throw error
    throw new PdfExtractionError(
      'malformed_pdf',
      `The PDF could not be read: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  const fillable = fields.filter(
    (field) => field.type !== 'signature' && field.type !== 'button' && field.type !== 'unknown',
  )
  if (fillable.length === 0) {
    throw new PdfExtractionError(
      'no_form_fields',
      'The PDF has no AcroForm fields to read. Flattened and scanned documents need the hosted Asterdoc extraction service.',
    )
  }
  return { model, fields: fillable, names: new Set(fields.map((field) => field.name)) }
}

// ---------------------------------------------------------------------------
// Binding targets
// ---------------------------------------------------------------------------

type Target =
  /** A declared field, written with the formatter's text. */
  | { kind: 'field'; field: FormField }
  /** A member of a structured value or a party, written as its raw value; a phone's `number` as its phone style prints it. */
  | { kind: 'member'; type: 'number' | 'text' | 'phoneNumber'; place?: AddressPlace; countryCode?: string }
  /** Something extraction cannot write back: a computed value, an annex, a whole party. */
  | { kind: 'fixed'; reason: string }

type AddressPlace = { member: 'country' } | { member: 'region'; countryPath: string }

/** The member paths of structured values that hold numbers, as bindings write them. */
const numericMembers: Record<string, ReadonlySet<string>> = {
  money: new Set(['amount']),
  coordinate: new Set(['lat', 'lon']),
  bbox: new Set(['southWest.lat', 'southWest.lon', 'northEast.lat', 'northEast.lon']),
}

function targetFor(form: Form, path: string): Target {
  const segments = pathSegments(path)
  const [root, ...rest] = segments
  if (root === 'parties') {
    return rest.length >= 2 && !(rest.length === 2 && /^\d+$/.test(rest[1]!))
      ? { kind: 'member', type: 'text' }
      : { kind: 'fixed', reason: 'A whole party is written as formatted text; bind its parts to recover them.' }
  }
  if (root === 'defs') return { kind: 'fixed', reason: 'Computed values are derived from other data, not read back.' }
  if (root === 'annexes') return { kind: 'fixed', reason: 'Annexes are attachments, not form field values.' }
  let field = root ? form.fields?.[root] : undefined
  if (!field) return { kind: 'fixed', reason: 'The path is artifact metadata, not a data value.' }
  for (let index = 0; index < rest.length; index++) {
    const segment = rest[index]!
    if (field.type === 'list' && /^\d+$/.test(segment)) field = field.item
    else if (field.type === 'fieldset' && field.fields[segment]) field = field.fields[segment]!
    else {
      const member = rest.slice(index).join('.')
      if (field.type === 'phone' && member === 'number')
        return {
          kind: 'member',
          type: 'phoneNumber',
          ...(field.countryCode !== undefined && { countryCode: field.countryCode }),
        }
      const place: AddressPlace | undefined =
        field.type !== 'address'
          ? undefined
          : member === 'country'
            ? { member: 'country' }
            : member === 'region'
              ? { member: 'region', countryPath: [...segments.slice(0, index + 1), 'country'].join('.') }
              : undefined
      return {
        kind: 'member',
        type: numericMembers[field.type]?.has(member) ? 'number' : 'text',
        ...(place && { place }),
      }
    }
  }
  return { kind: 'field', field }
}

// ---------------------------------------------------------------------------
// Parsing values
// ---------------------------------------------------------------------------

type Parsed =
  | { ok: true; value: unknown; lossy: boolean; assumed?: string; note?: string }
  | { ok: false; reason: string; lost?: true }

const ok = (value: unknown, lossy = false): Parsed => ({ ok: true, value, lossy })
const fail = (reason: string): Parsed => ({ ok: false, reason })
const lost = (reason: string): Parsed => ({ ok: false, reason, lost: true })

function placeParsed(outcome: PlaceOutcome): Parsed {
  if (outcome.ok) return ok(outcome.value)
  const ambiguous =
    outcome.code === 'ambiguous_country' || outcome.code === 'ambiguous_region' || outcome.code === 'needs_country'
  return ambiguous ? lost(outcome.message) : fail(outcome.message)
}

function readCountry(raw: string, formatter: Formatter): Parsed {
  return placeParsed(resolveCountry(raw, { locale: formatter.locale, regions: formatter.providers.regions }))
}

const FULL_REGION_CODE = /^[A-Za-z]{2}-[A-Za-z0-9]{1,3}$/

function readAddressRegion(raw: string, country: string | undefined, formatter: Formatter): Parsed {
  const regions = formatter.providers.regions
  const text = raw.trim()
  if (country !== undefined) return placeParsed(resolveAddressRegion(text, country, regions))
  if (!FULL_REGION_CODE.test(text))
    return lost(
      'A subdivision name or short code is read in its address country; bind the address country to recover it.',
    )
  const full = placeParsed(resolveRegion(text, { regions }))
  return full.ok ? ok(String(full.value).slice(String(full.value).indexOf('-') + 1)) : full
}

function numberSymbols(locale: string): { group: string; decimal: string } {
  try {
    const parts = new Intl.NumberFormat(locale).formatToParts(12345.6)
    return {
      group: parts.find((part) => part.type === 'group')?.value ?? ',',
      decimal: parts.find((part) => part.type === 'decimal')?.value ?? '.',
    }
  } catch {
    return { group: ',', decimal: '.' }
  }
}

/** Whether separators split the digits as the locale groups them, with its own separator or with spaces. */
function isGrouped(digits: string, locale: string): boolean {
  const { group } = numberSymbols(locale)
  const spaced = (text: string) => text.split(group).join(' ').replace(/\s/g, ' ')
  const plain = spaced(digits).replaceAll(' ', '')
  if (!/^\d+$/.test(plain) || (digits.includes(group) && group.trim() !== '' && /\s/.test(digits))) return false
  const printed = new Intl.NumberFormat(locale, { useGrouping: true, maximumFractionDigits: 0 }).format(BigInt(plain))
  return spaced(printed) === spaced(digits)
}

/** An unsigned number in the locale's separators, and how many fraction digits it states. */
function parseDigits(text: string, locale: string): { value: number; fractionDigits: number } | undefined {
  const [units = '', fraction, ...rest] = text.split(numberSymbols(locale).decimal)
  if (rest.length > 0 || !(/^\d+$/.test(units) || isGrouped(units, locale))) return undefined
  if (fraction !== undefined && !/^\d+$/.test(fraction)) return undefined
  const value = Number(`${units.replace(/\D/g, '')}.${fraction ?? 0}`)
  return Number.isFinite(value) ? { value, fractionDigits: fraction?.length ?? 0 } : undefined
}

const PLAIN_NUMBER = /^[-+]?\d+(\.\d+)?$/

/**
 * A number in the locale's separators, or else a plain one with a decimal
 * point. The locale comes first: `1.234` is how German prints 1234.
 */
function parseNumber(raw: string, locale: string): number | undefined {
  const text = raw.trim().replace(/\u2212/g, '-')
  const [, sign, digits] = /^([-+]?)\s*(.*)$/s.exec(text)!
  const read = parseDigits(digits!, locale)?.value
  if (read === undefined) return PLAIN_NUMBER.test(text) ? Number(text) : undefined
  return sign === '-' && read !== 0 ? -read : read
}

/** A member such as a latitude, which fill writes as a plain number in every locale. */
function parseMemberNumber(raw: string, locale: string): number | undefined {
  const text = raw.trim()
  return PLAIN_NUMBER.test(text) ? Number(text) : parseNumber(text, locale)
}

function isoDate(year: number, month: number, day: number): string | undefined {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return undefined
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return undefined
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function numericDateOrder(locale: string): Array<'year' | 'month' | 'day'> {
  try {
    return new Intl.DateTimeFormat(locale, { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'UTC' })
      .formatToParts(new Date(Date.UTC(2000, 0, 2)))
      .map((part) => part.type)
      .filter((type): type is 'year' | 'month' | 'day' => type === 'year' || type === 'month' || type === 'day')
  } catch {
    return ['month', 'day', 'year']
  }
}

function monthIndex(token: string, locale: string): number | undefined {
  const needle = token.replace(/\.$/, '').toLocaleLowerCase(locale)
  const started: number[] = []
  for (const style of ['long', 'short'] as const) {
    const format = new Intl.DateTimeFormat(locale, { month: style, timeZone: 'UTC' })
    for (let month = 0; month < 12; month++) {
      const name = format
        .format(new Date(Date.UTC(2000, month, 1)))
        .replace(/\.$/, '')
        .toLocaleLowerCase(locale)
      if (name === needle) return month + 1
      if (style === 'long' && needle.length >= 3 && name.startsWith(needle)) started.push(month + 1)
    }
  }
  return started.length === 1 ? started[0] : undefined
}

function parsePatternDate(raw: string, date: LayerDateFormat, locale: string): Parsed {
  const pattern = date.pattern!
  const parts = parseDatePatternText(pattern, raw, locale)
  if (!parts) return fail(`The text is not a date written ${pattern}.`)
  if (parts.month === undefined || parts.day === undefined || (parts.year === undefined && parts.year2 === undefined)) {
    return lost('A date is joined back only from year, month and day.')
  }
  if (parts.year === undefined) {
    if (date.century === undefined) {
      return lost(
        'The PDF holds a two-digit year without a century; declare date.century (such as 2000) to read it back.',
      )
    }
    const value = isoDate(date.century + parts.year2!, parts.month, parts.day)
    return value === undefined ? fail(`The text is not a date written ${pattern}.`) : ok(value)
  }
  const value = isoDate(parts.year, parts.month, parts.day)
  return value === undefined ? fail(`The text is not a date written ${pattern}.`) : ok(value)
}

function parseDate(raw: string, locale: string): string | undefined {
  const text = raw.trim()
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (iso) return isoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]))

  const numeric = text.match(/^(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})$/)
  if (numeric) {
    const values = [Number(numeric[1]), Number(numeric[2]), Number(numeric[3])]
    const order = numericDateOrder(locale)
    if (order.length !== 3) return undefined
    const part = (type: 'year' | 'month' | 'day') => values[order.indexOf(type)]!
    const yearText = numeric[order.indexOf('year') + 1]!
    if (yearText.length !== 4) return undefined
    return isoDate(part('year'), part('month'), part('day'))
  }

  const tokens = text.split(/[\s,]+/).filter(Boolean)
  if (tokens.length !== 3) return undefined
  let month: number | undefined
  const numbers: string[] = []
  for (const token of tokens) {
    if (/^\d+\.?$/.test(token)) numbers.push(token.replace(/\.$/, ''))
    else if (month === undefined) month = monthIndex(token, locale)
    else return undefined
  }
  if (month === undefined || numbers.length !== 2) return undefined
  const year = numbers.find((value) => value.length === 4)
  const day = numbers.find((value) => value.length <= 2)
  if (!year || !day) return undefined
  return isoDate(Number(year), month, Number(day))
}

/**
 * Read a time of day: the one time that the formatter prints as this text, or
 * a clock time that a person typed. An hour of one digit without AM or PM is
 * taken only when the formatter prints 24 hours.
 */
function parseTime(raw: string, formatter: Formatter): { time: string; hasSeconds: boolean } | undefined {
  const plain = (text: string) => text.trim().toLowerCase()
  const printed = (time: string) => {
    const result = formatter.safeFormatTime(time)
    return result.success ? plain(result.value) : undefined
  }
  const text = plain(raw)
  const two = (value: number) => String(value).padStart(2, '0')
  const [hour, minutes, seconds] = text.match(/\d+/g) ?? []
  if (hour !== undefined && minutes !== undefined && printed('21:05:00') !== printed('21:06:00')) {
    const shown = Number(hour)
    const rest = `${minutes.padStart(2, '0')}:${seconds?.padStart(2, '0') ?? '00'}`
    const times = new Set([shown, shown % 12, (shown % 12) + 12].map((value) => `${two(value)}:${rest}`))
    const matches = [...times].filter((time) => printed(time) === text)
    if (matches.length === 1) return { time: matches[0]!, hasSeconds: seconds !== undefined }
    if (matches.length > 1) return undefined
  }
  const hourShown = Number(printed('21:05:00')?.match(/\d+/)?.[0] ?? 9)
  if (hourShown !== 21 && hourShown !== 9) return undefined
  const typed = text.match(/^(\d{1,2}):([0-5]\d)(?::([0-5]\d))?(?:\s*([ap])\.?\s*m\.?)?$/)
  if (!typed) return undefined
  const [, digits, minute, second, half] = typed
  const value = Number(digits)
  const isPossible = half ? value >= 1 && value <= 12 : value <= 23 && (digits!.length === 2 || hourShown === 21)
  if (!isPossible) return undefined
  const hours = half ? (value % 12) + (half === 'p' ? 12 : 0) : value
  return { time: `${two(hours)}:${minute}:${second ?? '00'}`, hasSeconds: second !== undefined }
}

/**
 * Match text to one option. PDF fill writes option values, so a value matches
 * before a label; a label or a case-insensitive match is taken only when no
 * value matches exactly.
 */
function matchOption(raw: string, options: readonly EnumOption[], formatter: Formatter): EnumOption | undefined {
  const label = (option: EnumOption) => {
    const result = formatter.safeFormatEnum(option.value, { options })
    return result.success ? result.value : (option.label ?? String(option.value))
  }
  const byValue = options.filter((option) => String(option.value) === raw)
  if (byValue.length === 1) return byValue[0]
  const byLabel = options.filter((option) => label(option) === raw)
  if (byLabel.length === 1) return byLabel[0]
  const folded = raw.trim().toLowerCase()
  const loose = options.filter(
    (option) => String(option.value).toLowerCase() === folded || label(option).toLowerCase() === folded,
  )
  return loose.length === 1 ? loose[0] : undefined
}

let currencyCodes: readonly string[] | undefined

function currencies(): readonly string[] {
  if (currencyCodes) return currencyCodes
  const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] }
  try {
    currencyCodes = intl.supportedValuesOf?.('currency') ?? []
  } catch {
    currencyCodes = []
  }
  if (currencyCodes.length === 0) currencyCodes = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'JPY', 'CHF', 'CNY', 'INR', 'MXN']
  return currencyCodes
}

/** The currency's code and its symbol in the locale, which each name that currency alone. */
function currencyMarks(currency: string, locale: string): string[] {
  const symbol = new Intl.NumberFormat(locale, { style: 'currency', currency })
    .formatToParts(0)
    .find((part) => part.type === 'currency')?.value
  return symbol === undefined || symbol === currency ? [currency] : [currency, symbol]
}

function withoutMark(text: string, marks: readonly string[]): string {
  for (const mark of marks) {
    const same = (part: string) => part.toUpperCase() === mark.toUpperCase()
    if (same(text.slice(0, mark.length))) return text.slice(mark.length).trim()
    if (same(text.slice(-mark.length))) return text.slice(0, -mark.length).trim()
  }
  return text
}

/**
 * An amount typed in a known currency: with or without the currency's symbol
 * or code, grouping separators and fraction digits. Text that could state
 * another amount, such as `78.400` or `1,50` where the comma groups
 * thousands, is refused rather than guessed.
 */
function parseTypedAmount(text: string, currency: string, locale: string): number | undefined {
  const marks = currencyMarks(currency, locale)
  const outer = withoutMark(text.replace(/\u2212/g, '-'), marks)
  const bracketed = /^\((.*)\)$/.exec(outer)
  const signed = bracketed ? undefined : /^([-+])(.*)$/.exec(outer)
  const digits = withoutMark((bracketed?.[1] ?? signed?.[2] ?? outer).trim(), marks)
  const read = parseDigits(digits, locale)
  if (read === undefined || read.fractionDigits > currencyFractionDigits(currency)) return undefined
  return read.value !== 0 && (bracketed || signed?.[1] === '-') ? -read.value : read.value
}

function parseMoney(raw: string, field: FormField, formatter: Formatter): Parsed {
  const text = raw.trim()
  const amountText = text.replace(/^[^\d(+\-\u2212]+|[^\d)]+$/g, '').replace(/^\((.*)\)$/, '-$1')
  const amount = parseNumber(amountText, formatter.locale)
  const printedIn = (currency: string) => {
    const result = amount === undefined ? undefined : formatter.safeFormatMoney({ amount, currency })
    return result?.success === true && result.value === text
  }
  // A field that declares its currency accepts no other, so only it is tried.
  const declared = field.type === 'money' ? field.currency : undefined
  if (declared !== undefined) {
    const read = printedIn(declared) ? amount : parseTypedAmount(text, declared, formatter.locale)
    return read === undefined
      ? fail(`The text is not clearly an amount in ${declared}, the currency the field declares.`)
      : ok({ amount: read, currency: declared })
  }
  if (amount === undefined) return fail('The value is not an amount of money.')
  const preferred = field.type === 'money' && field.default?.currency ? [field.default.currency] : []
  const matches = new Set<string>()
  for (const currency of [...preferred, ...currencies().filter((code) => !preferred.includes(code))]) {
    if (printedIn(currency)) matches.add(currency)
    if (matches.size > 1) break
  }
  if (matches.size === 1) return ok({ amount, currency: [...matches][0] })
  return fail(
    matches.size === 0
      ? 'The currency cannot be determined from the text; write the amount with its currency symbol, or bind the amount on its own.'
      : "The text matches more than one currency; declare the field's currency, or write the amount with its currency symbol.",
  )
}

const composite = new Set([
  'address',
  'person',
  'organization',
  'identification',
  'coordinate',
  'bbox',
  'list',
  'fieldset',
])

/** Parse text written into one PDF field back into the field's type. */
interface Reader {
  formatter: Formatter
  date?: LayerDateFormat
  country?: LayerCountryFormat
  region?: LayerRegionFormat
  text?: ValueTextFormat
  /** Money printed with fewer fraction digits than its currency has. */
  fractionDigits?: number
  /** A family-first name order, which a single box cannot be split back from. */
  familyFirst: boolean
  /** Whether values of a type were printed in upper case, so their letter case is lost. */
  upper: (type: string) => boolean
  phone?: LayerPhoneFormat
  choice?: 'label' | 'value'
  boolean?: LayerBooleanFormat
}

function optionLabel(option: EnumOption, options: readonly EnumOption[], formatter: Formatter): string {
  const result = formatter.safeFormatEnum(option.value, { options })
  return result.success ? result.value : (option.label ?? String(option.value))
}

function sharedLabelReason(label: string): string {
  return `More than one option prints the label "${label}", so the value cannot be told apart.`
}

/** How a printed label is compared once it does not match exactly: without surrounding space, and without regard to case. */
function normalizedLabel(label: string): string {
  return label.trim().toLocaleLowerCase()
}

/**
 * The one candidate whose label is the text: an exact match first, then a
 * normalized one. More than one candidate at either step cannot be told apart.
 */
function matchLabelOf<T>(
  raw: string,
  candidates: readonly { value: T; label: string }[],
): { value: T } | { ambiguous: string } | undefined {
  for (const same of [
    (label: string) => label === raw,
    (label: string) => normalizedLabel(label) === normalizedLabel(raw),
  ]) {
    const matches = candidates.filter((candidate) => same(candidate.label))
    if (matches.length > 1) return { ambiguous: matches[0]!.label }
    if (matches.length === 1) return { value: matches[0]!.value }
  }
  return undefined
}

/** How text a layer printed in upper case reads, or undefined when its case is kept. */
type Shown = (text: string) => string

function shownAfterCase(reader: Reader, type: string): Shown | undefined {
  return reader.upper(type) ? (text) => text.toLocaleUpperCase(reader.formatter.locale) : undefined
}

/** Match text printed as an option value in upper case. Two values equal in upper case cannot be told apart. */
function matchCasedValue(text: string, options: readonly EnumOption[], shown: Shown): Parsed | undefined {
  const matches = options.filter((option) => shown(String(option.value)) === text)
  if (matches.length > 1)
    return lost(`More than one option prints "${text}" in upper case, so the value cannot be told apart.`)
  return matches.length === 1 ? ok(matches[0]!.value) : undefined
}

/** Match text printed as an option label to its option. Two options with that label cannot be told apart. */
function matchLabel(
  raw: string,
  options: readonly EnumOption[],
  formatter: Formatter,
  shown: Shown = (text) => text,
): Parsed | undefined {
  const match = matchLabelOf(
    raw,
    options.map((option) => ({ value: option.value, label: shown(optionLabel(option, options, formatter)) })),
  )
  if (!match) return undefined
  return 'ambiguous' in match ? lost(sharedLabelReason(match.ambiguous)) : ok(match.value)
}

const LIST_MARKERS = ['\u0001', '\u0002', '\u0003', '\u0004']

/** The separators the formatter's list joins labels with: two, three and four labels give every one. */
function listSeparators(formatter: Formatter): string[] {
  const options = LIST_MARKERS.map((label, index) => ({ value: index, label }))
  const separators = new Set<string>()
  for (let count = 2; count <= LIST_MARKERS.length; count++) {
    const result = formatter.safeFormatMultiselect(
      options.slice(0, count).map((option) => option.value),
      { options },
    )
    if (!result.success) continue
    let rest = result.value
    for (const marker of LIST_MARKERS.slice(0, count)) {
      const at = rest.indexOf(marker)
      if (at > 0) separators.add(rest.slice(0, at))
      rest = rest.slice(at + marker.length)
    }
  }
  return [...separators]
}

/**
 * Match text printed as a list of option labels. Every reading of the text
 * into labels and the list's separators is tried, and only one that the
 * formatter prints back exactly counts; more than one is ambiguous.
 */
function matchLabelList(
  raw: string,
  options: readonly EnumOption[],
  formatter: Formatter,
  shown: Shown = (text) => text,
): Parsed | undefined {
  const text = raw.trim()
  const labels = options.map((option) => shown(optionLabel(option, options, formatter)))
  const separators = listSeparators(formatter).map(shown)
  const readings = new Map<string, EnumOptionValue[]>()
  const visit = (position: number, chosen: number[]): void => {
    if (readings.size > 1) return
    labels.forEach((label, index) => {
      if (chosen.includes(index) || !label || !text.startsWith(label, position)) return
      const next = [...chosen, index]
      const end = position + label.length
      if (end === text.length) {
        const values = next.map((choice) => options[choice]!.value)
        const printed = formatter.safeFormatMultiselect(values, { options })
        if (printed.success && shown(printed.value) === text) readings.set(JSON.stringify(values), values)
        return
      }
      for (const separator of separators) {
        if (text.startsWith(separator, end)) visit(end + separator.length, next)
      }
    })
  }
  visit(0, [])
  if (readings.size > 1) return lost('The text reads as more than one selection, because options share a label.')
  const [values] = readings.values()
  return values ? ok(values) : undefined
}

function parseBooleanLabels(
  raw: string,
  labels: LayerBooleanFormat,
  formatter: Formatter,
  shown: Shown = (text) => text,
): Parsed {
  const printedYes = formatter.safeFormatBoolean(true, labels)
  const printedNo = formatter.safeFormatBoolean(false, labels)
  if (!printedYes.success || !printedNo.success) return fail('The boolean labels cannot be printed.')
  const yes = shown(printedYes.value)
  const no = shown(printedNo.value)
  if (yes === no) return lost(`True and false both print "${yes}", so the value cannot be told apart.`)
  const match = matchLabelOf(raw, [
    { value: true, label: yes },
    { value: false, label: no },
  ])
  if (!match) return fail(`The text is neither "${yes}" nor "${no}".`)
  return 'ambiguous' in match
    ? lost(`The text reads as both "${yes}" and "${no}", so the value cannot be told apart.`)
    : ok(match.value)
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** The extension label the formatter prints between a number and its extension. */
function extensionLabel(formatter: Formatter): string | undefined {
  const sample = '+12025550123'
  const result = formatter.safeFormatPhone({ number: sample, extension: '0' }, { style: 'e164' })
  return result.success ? result.value.slice(sample.length + 1, -2) : undefined
}

const E164 = /^\+[1-9]\d{1,14}$/

/** The marks a national number is commonly written with, which a box may hold around its digits. */
const PHONE_MARKS = /[\s().-]/g

/** Why a box meant for a national number is read as the full number it states. */
function statedInFull(number: string): string {
  return `The box holds ${number}, a full number with its country calling code, so it is read as written.`
}

/** Why a number the PDF holds without its calling code reads as a number of the layer's `phone.region`. */
function assumedFromRegion(region: string, code: string): string {
  return `The PDF holds the national number only; the country calling code +${code} is assumed from the layer's phone.region ${region}, so a number of another plan written without its code reads as a +${code} number.`
}

/**
 * Read a phone number printed in a phone style back into E.164. A number
 * printed `national` or `digits` is read in `phone.region`'s plan; on a field
 * without a `countryCode` that plan is assumed, so the value is marked so, and
 * text that is not a number of that plan is not recoverable.
 */
function parsePhoneNumber(text: string, phone: LayerPhoneFormat, countryCode: string | undefined): Parsed {
  const style = phone.style ?? 'e164'
  if (style === 'e164') {
    const number = text.replace(/[\s().-]/g, '')
    return E164.test(number) ? ok(number) : fail('The text is not an international phone number.')
  }
  if (style === 'international') {
    const parsed = text.startsWith('+') ? phoneProvider.parse(text) : undefined
    return parsed ? ok(parsed.number) : fail(`The text is not a valid phone number written ${style}.`)
  }
  if (text.startsWith('+')) {
    const full = phoneProvider.parse(text.replace(PHONE_MARKS, ''))
    return full
      ? { ok: true, value: full.number, lossy: false, note: statedInFull(full.number) }
      : fail(`The text is not a valid phone number written ${style}.`)
  }
  const { region } = phone
  const code = region === undefined ? undefined : phoneProvider.callingCode(region)
  if (region === undefined || code === undefined) {
    return lost(
      `A number printed as ${style} carries no country calling code; declare format.phone.region to read it back.`,
    )
  }
  const parsed = phoneProvider.parse(text, region)
  if (countryCode !== undefined)
    return parsed ? ok(parsed.number) : fail(`The text is not a valid phone number written ${style}.`)
  if (!parsed)
    return lost(
      `The text is not a valid ${style} number of the +${code} plan of phone.region ${region}, and the box prints no country calling code, so a number of another plan cannot be read back.`,
    )
  return { ok: true, value: parsed.number, lossy: true, assumed: assumedFromRegion(region, code) }
}

function parsePhone(raw: string, reader: Reader, countryCode: string | undefined): Parsed {
  const phone = reader.phone!
  const text = raw.trim()
  const label = extensionLabel(reader.formatter)
  const extension = label ? text.match(new RegExp(`^(.*\\S)\\s+${escapeRegExp(label)}\\s+(\\S.*)$`, 'u')) : null
  const number = parsePhoneNumber(extension ? extension[1]! : text, phone, countryCode)
  if (!number.ok) return number
  return { ...number, value: { number: number.value, ...(extension && { extension: extension[2] }) } }
}

const CASE_KEEPING_TYPES = new Set(['email', 'uri', 'uuid'])

function caseLost(reader: Reader, type: string, text: string): boolean {
  return reader.upper(type) && text.toLocaleLowerCase(reader.formatter.locale) !== text
}

/** A mask as a box printed it: its literals in the case the layer or binding printed them, its tokens as they are. */
function printedMask(mask: string, shown: Shown | undefined): ParsedMask {
  const parsed = parseMask(mask)
  if (!shown) return parsed
  const slots = parsed.slots.flatMap((slot): MaskSlot[] =>
    slot.kind === 'token' ? [slot] : [...shown(slot.char)].map((char) => ({ kind: 'literal', char })),
  )
  return { ...parsed, slots }
}

function parseText(raw: string, field: FormField, reader: Reader): Parsed {
  const printedWith = effectiveMask(field, reader.text)
  const own = field.type === 'text' ? field.mask : undefined
  let value = raw
  if (printedWith !== undefined) {
    const read = canonicalizeMasked(printedMask(printedWith, shownAfterCase(reader, field.type)), value)
    if (!read.success) return fail(read.message)
    value = read.value
  }
  if (own !== undefined) {
    const read = canonicalizeMasked(own, value)
    if (!read.success) return fail(read.message)
    value = read.value
  }
  return ok(value, caseLost(reader, field.type, value))
}

function parseFieldValue(raw: string, field: FormField, reader: Reader): Parsed {
  const { formatter } = reader
  if (composite.has(field.type)) {
    return fail(
      `A ${field.type} value written as one piece of text cannot be split back into its parts; bind its parts to recover it.`,
    )
  }
  switch (field.type) {
    case 'text':
    case 'email':
    case 'uuid':
    case 'uri':
      return parseText(raw, field, reader)
    case 'enum': {
      const shown = shownAfterCase(reader, field.type)
      const labelled = reader.choice === 'label' ? matchLabel(raw, field.enum, formatter, shown) : undefined
      if (labelled) return labelled
      const cased = shown && reader.choice !== 'label' ? matchCasedValue(raw.trim(), field.enum, shown) : undefined
      if (cased) return cased
      const option = matchOption(raw, field.enum, formatter)
      return option ? ok(option.value) : fail("The text matches none of the field's options.")
    }
    case 'multiselect': {
      const shown = shownAfterCase(reader, field.type)
      const labelled = reader.choice === 'label' ? matchLabelList(raw, field.enum, formatter, shown) : undefined
      if (labelled) return labelled
      // Fill joins the option values with ", "; a value may itself hold a comma.
      for (const parts of [raw.split(', '), raw.split(',')]) {
        const values = parts.map((part) => part.trim()).filter(Boolean)
        if (shown && reader.choice !== 'label') {
          const matched = values.map((value) => matchCasedValue(value, field.enum, shown))
          const ambiguous = matched.find((match) => match !== undefined && !match.ok)
          if (ambiguous) return ambiguous
          if (matched.every((match) => match?.ok))
            return ok(matched.map((match) => (match as { value: unknown }).value))
          continue
        }
        const options = values.map((value) => matchOption(value, field.enum, formatter))
        if (options.every((option) => option !== undefined)) return ok(options.map((option) => option!.value))
      }
      return fail("The selection includes a value that matches none of the field's options.")
    }
    case 'boolean': {
      if (reader.boolean && (reader.boolean.trueLabel !== undefined || reader.boolean.falseLabel !== undefined)) {
        return parseBooleanLabels(raw, reader.boolean, formatter, shownAfterCase(reader, field.type))
      }
      const text = raw.trim()
      const yes = formatter.safeFormatBoolean(true)
      const no = formatter.safeFormatBoolean(false)
      if (yes.success && text === yes.value) return ok(true)
      if (no.success && text === no.value) return ok(false)
      const folded = text.toLowerCase()
      if (folded === 'true' || folded === 'yes') return ok(true)
      if (folded === 'false' || folded === 'no') return ok(false)
      return fail('The text is not a yes or no value.')
    }
    case 'number':
    case 'rating': {
      const value = parseNumber(raw, formatter.locale)
      return value === undefined ? fail('The text is not a number.') : ok(value)
    }
    case 'percentage': {
      const value = parseNumber(raw.trim().replace(/\s*%$/, ''), formatter.locale)
      return value === undefined ? fail('The text is not a percentage.') : ok(value, field.precision !== undefined)
    }
    case 'money': {
      const parsed = parseMoney(raw, field, formatter)
      if (!parsed.ok || reader.fractionDigits === undefined) return parsed
      const { currency } = parsed.value as { currency: string }
      return ok(parsed.value, reader.fractionDigits < currencyFractionDigits(currency))
    }
    case 'date': {
      if (reader.date?.pattern !== undefined) {
        return parsePatternDate(raw, reader.date, formatter.locale)
      }
      const value = parseDate(raw, formatter.locale)
      return value === undefined ? fail('The text is not a date.') : ok(value)
    }
    case 'datetime': {
      const text = raw.trim()
      return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(text) &&
        !Number.isNaN(Date.parse(text))
        ? ok(text)
        : fail('Only an ISO 8601 date and time can be read back exactly.')
    }
    case 'time': {
      const read = parseTime(raw, formatter)
      return read === undefined ? fail('The text is not a time of day.') : ok(read.time, !read.hasSeconds)
    }
    case 'duration': {
      const text = raw.trim()
      return /^P(?!$)(\d+(\.\d+)?Y)?(\d+(\.\d+)?M)?(\d+(\.\d+)?W)?(\d+(\.\d+)?D)?(T(?=\d)(\d+(\.\d+)?H)?(\d+(\.\d+)?M)?(\d+(\.\d+)?S)?)?$/.test(
        text,
      )
        ? ok(text)
        : fail('Only an ISO 8601 duration can be read back exactly.')
    }
    case 'country':
      return readCountry(raw, formatter)
    case 'region':
      return placeParsed(
        resolveRegion(raw, {
          ...(field.country !== undefined && { country: field.country }),
          regions: formatter.providers.regions,
        }),
      )
    case 'phone': {
      if (reader.phone?.style !== undefined) return parsePhone(raw, reader, field.countryCode)
      const text = raw.trim().replace(/[\s().-]/g, '')
      return E164.test(text) ? ok({ number: text }) : fail('The text is not an international phone number.')
    }
  }
  return fail(`Values of type ${field.type} cannot be read back.`)
}

function parseTarget(raw: string, target: Target, reader: Reader): Parsed {
  if (target.kind === 'fixed') return fail(target.reason)
  if (target.kind === 'field') return parseFieldValue(raw, target.field, reader)
  if (target.type === 'number') {
    const value = parseMemberNumber(raw, reader.formatter.locale)
    return value === undefined ? fail('The text is not a number.') : ok(value)
  }
  if (target.type === 'phoneNumber' && reader.phone?.style !== undefined)
    return parsePhoneNumber(raw.trim(), reader.phone, target.countryCode)
  if (target.place?.member === 'country' && reader.country) return readCountry(raw, reader.formatter)
  return ok(raw, caseLost(reader, 'member', raw))
}

// ---------------------------------------------------------------------------
// Reversing bindings
// ---------------------------------------------------------------------------

type Reading =
  | { kind: 'value'; value: unknown; lossy: boolean; fromArtifact?: string; note?: string }
  | { kind: 'region'; raw: string; countryPath: string; formatter: Formatter }
  | { kind: 'empty' }
  | { kind: 'unparseable'; reason: string }
  | { kind: 'not_recoverable'; reason: string }

interface DateFragment {
  pattern: ParsedDatePattern
  century?: number
  locale: string
  raw?: string
}

interface PathWork {
  sources: PdfExtractionSource[]
  readings: Reading[]
  /** Split parts by one-based position. */
  parts: Map<number, string | undefined>
  /** Checkbox-map options by qualifier: true when checked. */
  options: Map<string, boolean>
  optionKind?: 'enum' | 'multiselect'
  /** The reader of the first split part's binding, which reads the joined parts. */
  partsReader?: Reader
  /** The text of each value part a binding prints, such as a phone's `nationalNumber`; undefined for a bound field with no text. */
  valueParts: Map<ValuePart, string | undefined>
  /** The kind of value the parts are pieces of. */
  partKind?: string
  /** The `phone.region` of each binding that prints a phone part other than `extension`. */
  partRegions: Set<string>
  /** Date pattern fragments collected across one or more bindings to a date path. */
  dateFragments: DateFragment[]
}

function readingOf(parsed: Parsed): Reading {
  if (parsed.ok)
    return parsed.assumed === undefined
      ? { kind: 'value', value: parsed.value, lossy: parsed.lossy, ...(parsed.note && { note: parsed.note }) }
      : { kind: 'value', value: parsed.value, lossy: true, fromArtifact: parsed.assumed }
  return parsed.lost
    ? { kind: 'not_recoverable', reason: parsed.reason }
    : { kind: 'unparseable', reason: parsed.reason }
}

function readRegions(readings: Reading[], countryOf: (path: string) => string | undefined): Reading[] {
  return readings.map((entry) =>
    entry.kind === 'region'
      ? readingOf(readAddressRegion(entry.raw, countryOf(entry.countryPath), entry.formatter))
      : entry,
  )
}

function source(state: FieldState | undefined, name: string): PdfExtractionSource {
  return state?.raw === undefined ? { field: name } : { field: name, value: state.raw }
}

/** A radio button or dropdown holds export values, never the labels a text box prints. */
function exportValues(reader: Reader): Reader {
  const { choice: _choice, boolean: _boolean, ...values } = reader
  return values
}

function holdsValue(state: FieldState): boolean {
  switch (state.field.type) {
    case 'checkbox':
      return state.on === true
    case 'radio':
      return state.on === true && state.raw !== undefined
    case 'dropdown':
      return state.selected !== undefined && state.selected.length > 0
    default:
      return state.raw !== undefined
  }
}

function readDirect(state: FieldState, target: Target, reader: Reader): Reading {
  if (!holdsValue(state)) return { kind: 'empty' }
  if (target.kind === 'fixed') return { kind: 'not_recoverable', reason: target.reason }
  const { field } = state
  if (field.type === 'checkbox' && target.kind === 'field' && target.field.type === 'boolean')
    return { kind: 'value', value: true, lossy: false }
  if (field.type === 'checkbox' || field.type === 'radio') {
    const parsed = parseTarget(state.raw!, target, exportValues(reader))
    const labelled =
      parsed.ok || state.label === undefined ? parsed : parseTarget(state.label, target, exportValues(reader))
    return readingOf(labelled.ok ? labelled : parsed)
  }
  if (field.type === 'dropdown') return readingOf(parseTarget(state.selected!.join(', '), target, exportValues(reader)))
  if (state.raw === undefined) return { kind: 'empty' }
  if (target.kind === 'field' && target.field.type === 'person' && reader.familyFirst) {
    return {
      kind: 'not_recoverable',
      reason:
        'The name is printed family-first in one box, which cannot be split back into its parts; bind the name parts by sub-path to read them back.',
    }
  }
  if (target.kind === 'field' && composite.has(target.field.type)) {
    return {
      kind: 'not_recoverable',
      reason: `A ${target.field.type} value written as one piece of text cannot be split back into its parts; bind its parts to recover it.`,
    }
  }
  if (target.kind === 'member' && target.place?.member === 'region' && reader.region) {
    return { kind: 'region', raw: state.raw, countryPath: target.place.countryPath, formatter: reader.formatter }
  }
  const parsed = parseTarget(state.raw, target, reader)
  return readingOf(parsed)
}

function sameValue(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

const notRecoverable = (reason: string): Reading => ({ kind: 'not_recoverable', reason })
const unparseable = (reason: string): Reading => ({ kind: 'unparseable', reason })
const recovered = (value: unknown): Reading => ({ kind: 'value', value, lossy: false })

function unboundParts(
  parts: ReadonlyMap<ValuePart, string | undefined>,
  needed: readonly ValuePart[],
  kind: string,
): Reading | undefined {
  const absent = needed.filter((part) => !parts.has(part))
  if (absent.length === 0) return undefined
  return notRecoverable(
    `A ${kind} is joined back only from all of ${needed.join(', ')}, and ${absent.join(', ')} ${absent.length === 1 ? 'is' : 'are'} not bound.`,
  )
}

const ISO_DATE_PARTS = /^(\d{4})-(\d{2})-(\d{2})$/

function readDateFragments(fragments: readonly DateFragment[], fullDates: readonly string[]): Reading | undefined {
  if (fragments.length === 0) return undefined
  const filled = fragments.filter((fragment) => fragment.raw !== undefined && fragment.raw.trim() !== '')
  if (filled.length === 0 && fullDates.length === 0) return { kind: 'empty' }

  let boundYear = fullDates.length > 0
  let boundMonth = fullDates.length > 0
  let boundDay = fullDates.length > 0
  const years = new Set<number>()
  const year2Entries: Array<{ year2: number; century?: number }> = []
  const months = new Set<number>()
  const days = new Set<number>()

  for (const full of fullDates) {
    const match = ISO_DATE_PARTS.exec(full)
    if (!match) continue
    years.add(Number(match[1]))
    months.add(Number(match[2]))
    days.add(Number(match[3]))
  }

  for (const fragment of fragments) {
    if (fragment.pattern.year !== undefined) boundYear = true
    if (fragment.pattern.month !== undefined) boundMonth = true
    if (fragment.pattern.day !== undefined) boundDay = true
    if (fragment.raw === undefined || fragment.raw.trim() === '') continue
    const parsed = parseDatePatternText(fragment.pattern, fragment.raw, fragment.locale)
    if (!parsed) return unparseable(`The text is not a date written ${fragment.pattern.source}.`)
    if (parsed.year !== undefined) years.add(parsed.year)
    if (parsed.year2 !== undefined) {
      year2Entries.push({
        year2: parsed.year2,
        ...(fragment.century !== undefined && { century: fragment.century }),
      })
    }
    if (parsed.month !== undefined) months.add(parsed.month)
    if (parsed.day !== undefined) days.add(parsed.day)
  }

  if (months.size > 1) return unparseable('The PDF fields that carry this date hold different months.')
  if (days.size > 1) return unparseable('The PDF fields that carry this date hold different days.')
  if (years.size > 1) return unparseable('The PDF fields that carry this date hold different years.')

  const distinctYear2 = new Set(year2Entries.map((entry) => entry.year2))
  if (distinctYear2.size > 1) return unparseable('The PDF fields that carry this date hold different years.')

  let resolvedYear: number | undefined
  let fromCentury: number | undefined
  let missingCentury = false

  if (years.size === 1) {
    const fullYear = [...years][0]!
    for (const entry of year2Entries) {
      if (
        (entry.century !== undefined && entry.century + entry.year2 !== fullYear) ||
        (entry.century === undefined && fullYear % 100 !== entry.year2)
      ) {
        return unparseable('The PDF fields that carry this date hold different years.')
      }
    }
    resolvedYear = fullYear
  } else if (year2Entries.length > 0) {
    const withCentury = year2Entries.filter((entry) => entry.century !== undefined)
    const centuryYears = new Set(withCentury.map((entry) => entry.century! + entry.year2))
    if (centuryYears.size > 1) return unparseable('The PDF fields that carry this date hold different years.')
    if (centuryYears.size === 1) {
      resolvedYear = [...centuryYears][0]!
      fromCentury = withCentury[0]!.century!
    } else {
      missingCentury = true
    }
  }

  const unbound = [...(!boundYear ? ['year'] : []), ...(!boundMonth ? ['month'] : []), ...(!boundDay ? ['day'] : [])]
  if (unbound.length > 0) {
    return notRecoverable(
      `A date is joined back only from year, month and day, and ${unbound.join(', ')} ${unbound.length === 1 ? 'is' : 'are'} not bound.`,
    )
  }

  if (missingCentury) {
    return notRecoverable(
      'The PDF holds a two-digit year without a century; declare date.century (such as 2000) to read it back.',
    )
  }

  const missing = [
    ...(resolvedYear === undefined ? ['year'] : []),
    ...(months.size === 0 ? ['month'] : []),
    ...(days.size === 0 ? ['day'] : []),
  ]
  if (missing.length > 0) {
    return unparseable(`The date is incomplete: ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} empty.`)
  }

  const month = [...months][0]!
  const day = [...days][0]!
  const value = isoDate(resolvedYear!, month, day)
  if (value === undefined) {
    return unparseable(
      fragments.length === 1
        ? `The text is not a date written ${fragments[0]!.pattern.source}.`
        : 'The date parts name no calendar date.',
    )
  }

  return fromCentury !== undefined
    ? {
        kind: 'value',
        value,
        lossy: false,
        fromArtifact: `The PDF holds a two-digit year; the century ${fromCentury} is taken from date.century.`,
      }
    : recovered(value)
}

function readMoneyParts(parts: ReadonlyMap<ValuePart, string | undefined>, target: Target): Reading {
  const problem = unboundParts(parts, ['units', 'cents'], 'money amount')
  if (problem) return problem
  const currency = target.kind === 'field' && target.field.type === 'money' ? target.field.currency : undefined
  if (currency === undefined)
    return notRecoverable("Money parts print no currency; declare the field's currency to read them back.")
  const units = parts.get('units')?.trim() ?? ''
  const cents = parts.get('cents')?.trim() ?? ''
  if (!/^\d+$/.test(units) || !/^\d{2}$/.test(cents))
    return unparseable('The money parts are not whole units and two digits of cents.')
  return recovered({ amount: Number(`${units}.${cents}`), currency })
}

type CallingCodeSource = { code: string; reason: string; region?: string }

/**
 * The country calling code a number printed as its national number is joined
 * with: the field's `countryCode`, else the code of the `phone.region` its
 * bindings are written in, which is assumed.
 */
function callingCodeSource(target: Target, regions: ReadonlySet<string>): CallingCodeSource | Reading | undefined {
  const declared = target.kind === 'field' && target.field.type === 'phone' ? target.field.countryCode : undefined
  if (declared !== undefined)
    return {
      code: declared,
      reason: `The PDF holds the national number only; the country calling code +${declared} is the field's declared countryCode.`,
    }
  const plans = new Map<string, string>()
  for (const region of regions) {
    const code = phoneProvider.callingCode(region)
    if (code !== undefined && !plans.has(code)) plans.set(code, region)
  }
  if (plans.size > 1)
    return notRecoverable(
      `The bindings of this number are written in different numbering plans (${[...plans.values()].join(', ')}), so its country calling code cannot be assumed.`,
    )
  const [plan] = plans
  return plan === undefined
    ? undefined
    : { code: plan[0], reason: assumedFromRegion(plan[1], plan[0]), region: plan[1] }
}

/**
 * Join a phone back from its parts. A part may hold the marks a national
 * number is written with (spaces, brackets, hyphens, dots), and a
 * `countryCode` part a leading `+`; they are read as their digits. A
 * `nationalNumber` part that states a full number, starting with `+`, is
 * read as written, and no calling code is taken from the field or assumed.
 */
function readPhoneParts(
  parts: ReadonlyMap<ValuePart, string | undefined>,
  source: CallingCodeSource | Reading | undefined,
): Reading {
  const split = parts.has('areaCode') && parts.has('subscriberNumber')
  if (!parts.has('nationalNumber') && !split) {
    return notRecoverable(
      "A phone number is joined back only from its nationalNumber, or a +1 number's areaCode and subscriberNumber, and neither is bound.",
    )
  }
  const text = (part: ValuePart) => {
    const written = (parts.get(part) ?? '').replace(PHONE_MARKS, '')
    return part === 'countryCode' ? written.replace(/^\+/, '') : written
  }
  const stated =
    parts.has('nationalNumber') && text('nationalNumber').startsWith('+') ? text('nationalNumber') : undefined
  const supplied = stated === undefined && !parts.has('countryCode') && !split ? source : undefined
  if (supplied !== undefined && 'kind' in supplied) return supplied
  if (stated === undefined && !parts.has('countryCode') && !split && supplied === undefined)
    return notRecoverable(
      "A phone number is joined back only with its countryCode, which is not bound, and neither the field's countryCode nor the binding's phone.region names one.",
    )
  const national = parts.has('nationalNumber')
    ? text('nationalNumber')
    : `${text('areaCode')}${text('subscriberNumber')}`
  const countryCode = parts.has('countryCode') ? text('countryCode') : (supplied?.code ?? '1')
  if (stated === undefined && (!/^\d{1,3}$/.test(countryCode) || !/^\d+$/.test(national)))
    return unparseable('The phone parts are not a country calling code and a national number in digits.')
  const parsed = phoneProvider.parse(stated ?? `+${countryCode}${national}`)
  if (supplied?.region !== undefined && parsed?.nationalNumber !== national)
    return notRecoverable(
      `${national} is not a valid number of the +${countryCode} plan of phone.region ${supplied.region}, and the PDF holds no country calling code, so a number of another plan cannot be read back.`,
    )
  if (!parsed) return unparseable(`${stated ?? `+${countryCode}${national}`} is not a valid phone number.`)
  const northAmerican = parsed.countryCallingCode === '1' && parsed.nationalNumber.length === 10
  const printed: Partial<Record<ValuePart, string | undefined>> = {
    countryCode: parsed.countryCallingCode,
    nationalNumber: stated === undefined ? parsed.nationalNumber : parsed.number,
    areaCode: northAmerican ? parsed.nationalNumber.slice(0, 3) : undefined,
    subscriberNumber: northAmerican ? parsed.nationalNumber.slice(3) : undefined,
  }
  const conflicts = (['countryCode', 'nationalNumber', 'areaCode', 'subscriberNumber'] as const).filter(
    (part) => text(part) !== '' && text(part) !== printed[part],
  )
  if (conflicts.length > 0) {
    return unparseable(
      `The phone parts do not agree: ${conflicts.join(' and ')} ${conflicts.length === 1 ? 'is' : 'are'} not what ${parsed.number} prints${!northAmerican && conflicts.some((part) => part === 'areaCode' || part === 'subscriberNumber') ? ', and areaCode and subscriberNumber exist only for +1 numbers' : ''}.`,
    )
  }
  const extension = parts.get('extension')?.trim() ?? ''
  const value = { number: parsed.number, ...(extension && { extension }) }
  if (stated !== undefined) return { kind: 'value', value, lossy: false, note: statedInFull(parsed.number) }
  return supplied
    ? { kind: 'value', value, lossy: supplied.region !== undefined, fromArtifact: supplied.reason }
    : recovered(value)
}

/**
 * Join value parts back into the value they are pieces of, only when every
 * part that holds it is bound: a money amount's units and cents, in the
 * currency its field declares; a phone's countryCode and nationalNumber, or a
 * +1 number's areaCode and subscriberNumber, with the extension when it is
 * bound.
 */
function readValueParts(work: PathWork, target: Target): Reading | undefined {
  const parts = work.valueParts
  if (parts.size === 0) return undefined
  if ([...parts.values()].every((text) => text === undefined || text.trim() === '')) return { kind: 'empty' }
  if (target.kind === 'fixed') return notRecoverable(target.reason)
  if (work.partKind === 'money') return readMoneyParts(parts, target)
  if (work.partKind === 'phone') return readPhoneParts(parts, callingCodeSource(target, work.partRegions))
  return notRecoverable(`A ${work.partKind ?? 'value'} has no parts to join back.`)
}

function resolvePath(
  work: PathWork,
  target: Target,
  reader: Reader,
): { status: PdfExtractionStatus; value?: unknown; reason?: string; lossy?: boolean } {
  const readings = [...work.readings]
  const joined = readValueParts(work, target)
  if (joined) readings.push(joined)
  if (work.dateFragments.length > 0) {
    const fullDates =
      target.kind === 'field' && target.field.type === 'date'
        ? readings
            .filter(
              (reading): reading is Extract<Reading, { kind: 'value' }> =>
                reading.kind === 'value' && typeof reading.value === 'string',
            )
            .map((reading) => reading.value as string)
        : []
    const assembled = readDateFragments(work.dateFragments, fullDates)
    if (assembled) readings.push(assembled)
  }

  if (work.parts.size > 0) {
    const positions = [...work.parts.keys()].sort((left, right) => left - right)
    const values = positions.map((position) => work.parts.get(position))
    const lastFilled = values.reduce<number>((last, value, index) => (value === undefined ? last : index), -1)
    if (lastFilled === -1) readings.push({ kind: 'empty' })
    else if (positions.some((position, index) => position !== index + 1)) {
      readings.push({
        kind: 'not_recoverable',
        reason: 'The split parts are not all bound, so the value cannot be joined back.',
      })
    } else if (values.slice(0, lastFilled).some((value) => value === undefined)) {
      readings.push({
        kind: 'unparseable',
        reason: 'A part before the last filled part is empty, so the parts cannot be joined in order.',
      })
    } else if (target.kind === 'field' && target.field.type === 'text' && target.field.mask !== undefined) {
      readings.push(
        maskGroupsReading(
          target.field.mask,
          positions.length,
          values.slice(0, lastFilled + 1) as string[],
          work.partsReader ?? reader,
        ),
      )
    } else {
      const parsed = parseTarget(values.slice(0, lastFilled + 1).join('-'), target, work.partsReader ?? reader)
      readings.push(readingOf(parsed))
    }
  }

  if (work.options.size > 0) {
    const checked = [...work.options].filter(([, on]) => on).map(([qualifier]) => qualifier)
    const declared =
      target.kind === 'field' && (target.field.type === 'enum' || target.field.type === 'multiselect')
        ? target.field.enum
        : []
    const valueOf = (qualifier: string) =>
      declared.find((option) => String(option.value) === qualifier)?.value ?? qualifier
    if (checked.length === 0) readings.push({ kind: 'empty' })
    else if (work.optionKind === 'multiselect')
      readings.push({ kind: 'value', value: checked.map(valueOf), lossy: false })
    else if (checked.length === 1) readings.push({ kind: 'value', value: valueOf(checked[0]!), lossy: false })
    else readings.push({ kind: 'unparseable', reason: 'More than one option is checked for a field that takes one.' })
  }

  const problems = readings.filter(
    (reading): reading is Extract<Reading, { kind: 'unparseable' }> => reading.kind === 'unparseable',
  )
  if (problems.length > 0) return { status: 'unparseable', reason: problems.map((problem) => problem.reason).join(' ') }
  const values = readings.filter((reading): reading is Extract<Reading, { kind: 'value' }> => reading.kind === 'value')
  if (values.length > 0) {
    const [first] = values
    if (values.every((reading) => sameValue(reading.value, first!.value))) {
      const read = values.filter((reading) => reading.fromArtifact === undefined)
      const note = read.find((reading) => reading.note !== undefined)?.note
      if (read.length > 0)
        return {
          status: 'recovered',
          value: first!.value,
          lossy: read.some((reading) => reading.lossy),
          ...(note && { reason: note }),
        }
      return {
        status: 'from_artifact',
        value: first!.value,
        reason: values[0]!.fromArtifact,
        lossy: values.some((reading) => reading.lossy),
      }
    }
    return { status: 'unparseable', reason: 'The PDF fields that carry this path hold different values.' }
  }
  const lost = readings.find(
    (reading): reading is Extract<Reading, { kind: 'not_recoverable' }> => reading.kind === 'not_recoverable',
  )
  if (lost) return { status: 'not_recoverable', reason: lost.reason }
  return { status: 'empty' }
}

function maskGroupsReading(mask: string, bound: number, values: readonly string[], reader: Reader): Reading {
  if (bound < parseMask(mask).groups.length) {
    return {
      kind: 'not_recoverable',
      reason: `Not every group of the mask ${mask} is bound, so the value cannot be joined back.`,
    }
  }
  const read = canonicalizeMasked(mask, values.join(''))
  return read.success
    ? { kind: 'value', value: read.value, lossy: caseLost(reader, 'text', read.value) }
    : { kind: 'unparseable', reason: read.message }
}

interface TemplateValue {
  slot: BindingTemplateSlot
  text: string
}

type TemplateSplit =
  | { kind: 'split'; values: TemplateValue[] }
  | { kind: 'ambiguous' }
  | { kind: 'mismatch' }
  | { kind: 'unreadable'; reason: string }

const sameLineBreaks = (text: string) => text.replace(/\r\n|\r/g, '\n')

function* templateSplits(
  pieces: readonly BindingTemplatePiece[],
  text: string,
  index: number,
  position: number,
  dead: Set<string>,
): Generator<TemplateValue[]> {
  const key = `${index}:${position}`
  if (dead.has(key)) return
  let found = false
  const piece = pieces[index]
  if (piece === undefined) {
    if (position === text.length) {
      found = true
      yield []
    }
  } else if ('text' in piece) {
    if (text.startsWith(piece.text, position)) {
      for (const rest of templateSplits(pieces, text, index + 1, position + piece.text.length, dead)) {
        found = true
        yield rest
      }
    }
  } else {
    const next = pieces[index + 1]
    const ends: number[] = []
    if (next === undefined) ends.push(text.length)
    else if ('text' in next)
      for (let at = text.indexOf(next.text, position); at !== -1; at = text.indexOf(next.text, at + 1)) ends.push(at)
    else for (let at = position; at <= text.length; at++) ends.push(at)
    for (const end of ends) {
      for (const rest of templateSplits(pieces, text, index + 1, end, dead)) {
        found = true
        yield end === position ? rest : [{ slot: piece.slot, text: text.slice(position, end) }, ...rest]
      }
    }
  }
  if (!found) dead.add(key)
}

function splitTemplateText(
  template: BindingTemplate,
  raw: string,
  own: ((text: string) => string) | undefined,
): TemplateSplit {
  if (!template.variants)
    return { kind: 'unreadable', reason: 'The template has more branches than extraction reads back.' }
  const slots = template.variants.flat().flatMap((piece) => ('slot' in piece ? [piece.slot] : []))
  if (slots.some((slot) => !slot.segments))
    return { kind: 'unreadable', reason: 'The template prints a computed value, which cannot be read back.' }
  const text = sameLineBreaks(raw)
  const found = new Map<string, TemplateValue[]>()
  for (const variant of template.variants) {
    const pieces = variant.map((piece): BindingTemplatePiece =>
      'text' in piece ? { text: sameLineBreaks(own ? own(piece.text) : piece.text) } : piece,
    )
    for (const values of templateSplits(pieces, text, 0, 0, new Set())) {
      found.set(
        JSON.stringify(values.map((value) => [value.slot.segments, value.slot.part ?? null, value.text])),
        values,
      )
      if (found.size > 1) return { kind: 'ambiguous' }
    }
  }
  const [values] = found.values()
  return values ? { kind: 'split', values } : { kind: 'mismatch' }
}

function setValue(root: Record<string, unknown>, segments: string[], value: unknown): void {
  let current: Record<string, unknown> | unknown[] = root
  for (let index = 0; index < segments.length - 1; index++) {
    const key = segments[index]!
    const nextIsIndex = /^\d+$/.test(segments[index + 1]!)
    const container = current as Record<string, unknown>
    if (container[key] === undefined || container[key] === null || typeof container[key] !== 'object') {
      container[key] = nextIsIndex ? [] : {}
    }
    current = container[key] as Record<string, unknown> | unknown[]
  }
  ;(current as Record<string, unknown>)[segments.at(-1)!] = value
}

function placeValue(data: PdfExtractedData, path: string, value: unknown): void {
  const segments = pathSegments(path)
  const [root, ...rest] = segments
  if (root === 'parties' && rest.length > 0) {
    data.parties ??= {}
    setValue(data.parties, rest, value)
    return
  }
  setValue(data.fields, segments, value)
}

const PERSON_NAME_PARTS = ['title', 'firstName', 'middleName', 'lastName', 'suffix'] as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A member of a party or a name field that no box prints, given a value from the artifact's declarations. */
interface Supplied {
  member: string
  value: string
  reason: string
}

type Plan = { supplied: Supplied[] } | { problem: string }

function entryAt(entries: readonly PdfExtractionEntry[], segments: readonly string[]): PdfExtractionEntry | undefined {
  return entries.find((entry) => sameValue(pathSegments(entry.path), segments))
}

function isUnder(entry: PdfExtractionEntry, segments: readonly string[]): boolean {
  const own = pathSegments(entry.path)
  return own.length > segments.length && segments.every((segment, index) => own[index] === segment)
}

type Unreadable = (member: string) => boolean

/**
 * The `name` a person or organization read from its member boxes needs, when
 * no box gives it: an organization takes the text of its legal name, and a
 * person's is composed from the name parts read. A name box that holds text
 * that cannot be read is never replaced.
 */
function planName(
  formatter: Formatter,
  value: Record<string, unknown>,
  organization: boolean,
  unreadable: Unreadable,
): Plan {
  if (typeof value.name === 'string') return { supplied: [] }
  if (unreadable('name')) return { problem: 'its name box holds text that cannot be read' }
  if (organization) {
    if (typeof value.legalName !== 'string') return { problem: 'no box gives its name or legal name' }
    return {
      supplied: [
        {
          member: 'name',
          value: value.legalName,
          reason: 'No box prints the name of this organization, so it takes the text of its legal name.',
        },
      ],
    }
  }
  const parts = PERSON_NAME_PARTS.filter((part) => typeof value[part] === 'string')
  if (parts.length === 0) return { problem: 'no box gives its name or a part of it' }
  const composed = formatter.safeFormatPerson(Object.fromEntries(parts.map((part) => [part, value[part]])))
  if (!composed.success) return { problem: 'its name parts do not print as a name' }
  return {
    supplied: [
      {
        member: 'name',
        value: composed.value,
        reason: `No box prints the full name, so it is composed from ${parts.join(', ')} as a person's name prints.`,
      },
    ],
  }
}

function unreadableIn(entries: readonly PdfExtractionEntry[], segments: readonly string[]): Unreadable {
  return (member) => {
    const status = entryAt(entries, [...segments, member])?.status
    return status === 'not_recoverable' || status === 'unparseable'
  }
}

/**
 * What one party read from its member boxes needs to be a party filling would
 * make: its `name`, for an organization a `legalName`, and its `id`.
 */
function planParty(
  entries: readonly PdfExtractionEntry[],
  formatter: Formatter,
  party: Record<string, unknown>,
  declared: FormParty,
  id: string,
  base: string,
): Plan {
  const unreadable = unreadableIn(entries, pathSegments(base))
  const allowed = declared.partyType ?? 'any'
  const organization = allowed === 'organization' || (allowed === 'any' && inferredPartyType(party) === 'organization')
  const named = planName(formatter, party, organization, unreadable)
  if ('problem' in named) return named
  const supplied = [...named.supplied]
  if (organization && inferredPartyType(party) === 'person') {
    if (unreadable('legalName')) return { problem: 'its legal name box holds text that cannot be read' }
    supplied.push({
      member: 'legalName',
      value: party.name as string,
      reason:
        'The role declares an organization, and no box gives its legal name or another organization member, so the legal name takes the text of its name.',
    })
  }
  if (party.id === undefined)
    supplied.push({
      member: 'id',
      value: id,
      reason: `Filling gives the party at this place of the role the id ${id}.`,
    })
  return { supplied }
}

function applyPlan(
  entries: PdfExtractionEntry[],
  target: Record<string, unknown>,
  base: string,
  supplied: readonly Supplied[],
): void {
  for (const { member, value, reason } of supplied) {
    target[member] = value
    const existing = entryAt(entries, [...pathSegments(base), member])
    const status = { status: 'from_artifact' as const, reason, lossy: false }
    if (existing) Object.assign(existing, status)
    else entries.push({ path: `${base}.${member}`, sources: [], ...status })
  }
}

function leaveOut(entries: PdfExtractionEntry[], segments: readonly string[], problem: string): void {
  for (const entry of entries) {
    if (!isUnder(entry, segments) || entry.status !== 'recovered') continue
    entry.status = 'not_recoverable'
    entry.reason = `The box is read, but the value it is part of is left out: ${problem}.`
    delete entry.lossy
  }
}

/**
 * Complete each party read from its member boxes, so the data holds parties
 * the artifact accepts: the type the role declares, a `name`, and the `id`
 * filling gives it, each added value marked `from_artifact`. A role with a
 * party that cannot be named is left out, and each of its member entries is
 * reported not recoverable.
 */
function rebuildParties(form: Form, data: PdfExtractedData, entries: PdfExtractionEntry[], formatter: Formatter): void {
  const parties = data.parties
  if (!parties) return
  for (const [role, value] of Object.entries(parties)) {
    const declared = form.parties?.[role]
    if (!declared) continue
    const many = (declared.max ?? 1) > 1
    if (many !== Array.isArray(value)) continue
    const list: unknown[] = many ? (value as unknown[]) : [value]
    const plans: Array<{ party: Record<string, unknown>; base: string; supplied: Supplied[] }> = []
    let problem: string | undefined
    for (const [index, party] of list.entries()) {
      const base = many ? `parties.${role}[${index}]` : `parties.${role}`
      if (!isRecord(party)) {
        problem = `${base} holds no value, so the parties after it cannot keep their places`
        break
      }
      const plan = planParty(entries, formatter, party, declared, `${role}-${index}`, base)
      if ('problem' in plan) {
        problem = `${base} cannot be named, as ${plan.problem}`
        break
      }
      plans.push({ party, base, supplied: plan.supplied })
    }
    if (problem === undefined) {
      for (const plan of plans) applyPlan(entries, plan.party, plan.base, plan.supplied)
      continue
    }
    leaveOut(entries, ['parties', role], problem)
    delete parties[role]
  }
  if (Object.keys(parties).length === 0) delete data.parties
}

/**
 * Complete each person and organization field read from its member boxes
 * with the `name` the field needs, marked `from_artifact`. One that cannot be
 * named is left out, and each of its member entries is reported not
 * recoverable.
 */
function rebuildNamedFields(
  fields: Record<string, FormField> | undefined,
  values: Record<string, unknown>,
  prefix: string,
  entries: PdfExtractionEntry[],
  formatter: Formatter,
): void {
  type Step = { problem: string } | { apply: () => void }
  const done: Step = { apply: () => {} }
  const stepOf = (field: FormField, value: unknown, base: string): Step => {
    if (field.type === 'fieldset' && isRecord(value))
      return { apply: () => rebuildNamedFields(field.fields, value, `${base}.`, entries, formatter) }
    if (field.type === 'list' && Array.isArray(value)) {
      const steps: Array<{ apply: () => void }> = []
      for (const [index, item] of value.entries()) {
        const step = stepOf(field.item, item, `${base}[${index}]`)
        if ('problem' in step) return step
        steps.push(step)
      }
      return { apply: () => steps.forEach((step) => step.apply()) }
    }
    if ((field.type !== 'person' && field.type !== 'organization') || !isRecord(value)) return done
    const plan = planName(formatter, value, field.type === 'organization', unreadableIn(entries, pathSegments(base)))
    if ('problem' in plan) return { problem: `${base} cannot be named, as ${plan.problem}` }
    return { apply: () => applyPlan(entries, value, base, plan.supplied) }
  }
  for (const [key, field] of Object.entries(fields ?? {})) {
    const base = `${prefix}${key}`
    const step = stepOf(field, values[key], base)
    if ('apply' in step) {
      step.apply()
      continue
    }
    leaveOut(entries, pathSegments(base), step.problem)
    delete values[key]
  }
}

interface DefFallback {
  kind: 'exact' | 'initial'
  path: string
}

interface DefBox {
  defName: string
  sources: PdfExtractionSource[]
  state: FieldState
  bindingReader: Reader
  lossy?: boolean
}

function isEmptyLiteral(node: Expr): boolean {
  return node.kind === 'NullLiteral' || (node.kind === 'StringLiteral' && node.value === '')
}

function unwrapEmptyGuard(node: Expr): Expr {
  let current = node
  while (current.kind === 'Conditional') {
    if (isEmptyLiteral(current.consequent)) {
      current = current.alternate
    } else if (isEmptyLiteral(current.alternate)) {
      current = current.consequent
    } else {
      break
    }
  }
  return current
}

function exprPath(node: Expr): string | undefined {
  if (node.kind === 'Identifier') return node.name
  if (node.kind === 'Member') {
    const base = exprPath(node.object)
    return base === undefined ? undefined : `${base}.${node.property}`
  }
  if (node.kind === 'Index' && node.index.kind === 'NumberLiteral' && /^\d+$/.test(node.index.value)) {
    const base = exprPath(node.object)
    return base === undefined ? undefined : `${base}[${node.index.value}]`
  }
  return undefined
}

function normalizeSourcePath(form: Form, rawPath: string, seen: Set<string>): DefFallback | undefined {
  if (rawPath.startsWith('fields.')) {
    const path = rawPath.slice('fields.'.length)
    return path ? { kind: 'exact', path } : undefined
  }
  if (rawPath.startsWith('parties.')) {
    return rawPath.length > 'parties.'.length ? { kind: 'exact', path: rawPath } : undefined
  }
  const refDef = rawPath.startsWith('defs.') ? rawPath.slice('defs.'.length) : rawPath
  if (form.defs?.[refDef]) return defSourceFallback(form, refDef, seen)
  return undefined
}

function defSourceFallback(form: Form, defName: string, seen = new Set<string>()): DefFallback | undefined {
  if (seen.has(defName)) return undefined
  seen.add(defName)
  const def = form.defs?.[defName]
  if (!def || typeof def.value !== 'string') return undefined
  const parsed = parseExpr(def.value)
  if (!parsed.ast) return undefined
  const inner = unwrapEmptyGuard(parsed.ast)
  if (
    inner.kind === 'Call' &&
    inner.callee === 'charAt' &&
    inner.args.length === 2 &&
    inner.args[1]!.kind === 'NumberLiteral' &&
    inner.args[1]!.value === '0'
  ) {
    const rawPath = exprPath(inner.args[0]!)
    if (!rawPath) return undefined
    const target = normalizeSourcePath(form, rawPath, seen)
    return target?.kind === 'exact' ? { kind: 'initial', path: target.path } : undefined
  }
  const rawPath = exprPath(inner)
  if (!rawPath) return undefined
  return normalizeSourcePath(form, rawPath, seen)
}

function isPlainStringTarget(target: Target): boolean {
  if (target.kind === 'member') return target.type === 'text' && target.place === undefined
  if (target.kind === 'field') return target.field.type === 'text' && target.field.mask === undefined
  return false
}

function recoverDefFallbacks(
  form: Form,
  defBoxes: readonly DefBox[],
  work: ReadonlyMap<string, PathWork>,
  data: PdfExtractedData,
  entries: PdfExtractionEntry[],
): void {
  type ExactCandidate = {
    reading: Extract<Reading, { kind: 'value' }>
    sources: PdfExtractionSource[]
  }
  type InitialCandidate = {
    value: string
    sources: PdfExtractionSource[]
  }
  const grouped = new Map<string, { exact: ExactCandidate[]; initial: InitialCandidate[] }>()

  for (const box of defBoxes) {
    const fallback = defSourceFallback(form, box.defName)
    if (!fallback || work.has(fallback.path)) continue
    const target = targetFor(form, fallback.path)
    if (target.kind === 'fixed') continue

    if (fallback.kind === 'initial') {
      if (!isPlainStringTarget(target) || box.state.field.type !== 'text' || box.state.raw === undefined) continue
      const trimmed = box.state.raw.trim()
      if (trimmed.length !== 1) continue
      const bucket = grouped.get(fallback.path) ?? { exact: [], initial: [] }
      bucket.initial.push({ value: trimmed, sources: box.sources })
      grouped.set(fallback.path, bucket)
      continue
    }

    const hasValue =
      box.state.field.type === 'checkbox' || box.state.field.type === 'radio'
        ? Boolean(box.state.on)
        : box.state.raw !== undefined
    if (!hasValue) continue
    const reading = readDirect(box.state, target, box.bindingReader)
    if (reading.kind !== 'value') continue
    const mergedReading = box.lossy
      ? {
          ...reading,
          lossy: true,
          note:
            reading.note ??
            'A space was inserted between continuation fields whose values had no whitespace at the boundary.',
        }
      : reading
    const bucket = grouped.get(fallback.path) ?? { exact: [], initial: [] }
    bucket.exact.push({ reading: mergedReading, sources: box.sources })
    grouped.set(fallback.path, bucket)
  }

  for (const [path, { exact, initial }] of grouped) {
    if (exact.length > 0) {
      const sources = exact.flatMap((candidate) => candidate.sources)
      const first = exact[0]!.reading
      if (!exact.every((candidate) => sameValue(candidate.reading.value, first.value))) {
        entries.push({
          path,
          status: 'unparseable',
          sources,
          reason: 'The PDF fields that carry this path hold different values.',
        })
        continue
      }
      placeValue(data, path, first.value)
      const direct = exact.filter((candidate) => candidate.reading.fromArtifact === undefined)
      const note = direct.find((candidate) => candidate.reading.note !== undefined)?.reading.note
      if (direct.length > 0) {
        entries.push({
          path,
          status: 'recovered',
          sources,
          lossy: direct.some((candidate) => candidate.reading.lossy),
          ...(note && { reason: note }),
        })
      } else {
        entries.push({
          path,
          status: 'from_artifact',
          sources,
          lossy: exact.some((candidate) => candidate.reading.lossy),
          ...(first.fromArtifact && { reason: first.fromArtifact }),
        })
      }
      continue
    }

    if (initial.length > 0) {
      const sources = initial.flatMap((candidate) => candidate.sources)
      const first = initial[0]!.value
      if (!initial.every((candidate) => sameValue(candidate.value, first))) {
        entries.push({
          path,
          status: 'unparseable',
          sources,
          reason: 'The PDF fields that carry this path hold different values.',
        })
        continue
      }
      placeValue(data, path, first)
      entries.push({
        path,
        status: 'recovered',
        sources,
        lossy: true,
        projection: 'initial',
        reason: 'Only the first character was printed by a computed box, so only the initial was recovered.',
      })
    }
  }
}

/**
 * Read a filled PDF back into artifact data through the layer's bindings.
 *
 * Only exact reversals are returned: direct fields, split fields, checkbox and
 * radio maps, and a template's values when the field's text splits into them
 * in exactly one way. A template's text that splits in several ways, or that
 * prints a computed value, is reported as not recoverable, and text that does
 * not parse into the field's type is reported with its raw value. Nothing is
 * validated here; pass the data to the normal fill path.
 *
 * @throws {PdfEncryptedError} when the PDF is encrypted.
 * @throws {PdfExtractionError} when the PDF or the layer choice cannot be read.
 */
export async function extractPdfData({
  pdf,
  form,
  bindings,
  formatter: filledWith = defaultFormatter,
  format,
  allowMissingFields = false,
}: ExtractPdfDataOptions): Promise<PdfExtraction> {
  const readers = new Map<string, Reader>()
  const readerFor = (bindingFormat?: ValueFormat): Reader => {
    const effective = mergeFormats(format, bindingFormat)
    const key = JSON.stringify([effective ?? {}, bindingFormat?.case !== undefined])
    let found = readers.get(key)
    if (!found) {
      const localized = formatterFor(filledWith, effective)
      const upper = effective?.case === 'upper'
      const wholeBox = bindingFormat?.case !== undefined
      found = {
        formatter: effective?.money ? localized.compose({ money: effective.money }) : localized,
        ...(effective?.date && { date: effective.date }),
        ...(effective?.country && { country: effective.country }),
        ...(effective?.region && { region: effective.region }),
        ...(effective?.phone && { phone: effective.phone }),
        ...(effective?.choice?.display && { choice: effective.choice.display }),
        ...(effective?.boolean && { boolean: effective.boolean }),
        ...(effective?.text && { text: effective.text }),
        ...(effective?.money?.fractionDigits !== undefined && { fractionDigits: effective.money.fractionDigits }),
        familyFirst: effective?.person?.order === 'family-first',
        upper: (type) => upper && (wholeBox || !CASE_KEEPING_TYPES.has(type)),
      }
      readers.set(key, found)
    }
    return found
  }
  const reader = readerFor()
  const parsed = parseBindings(bindings)
  const sources = parsed.flatMap(({ parts }) => parts.map((part) => part.source))
  validateFieldBindings(form, Object.fromEntries(sources.map((source, index) => [String(index), source])))
  assertBindingFormats(form, parsed)

  const { model, fields, names } = await loadFormFields(pdf)
  const states = new Map(fields.map((field) => [field.name, readField(model, field)]))

  // Fill refuses a binding with no PDF field, so a PDF that lacks one was not
  // filled from this layer.
  const bindingNames = bindingFields(parsed)
  const missing = bindingNames.filter((name) => !names.has(name))
  if (missing.length === bindingNames.length) {
    throw new PdfExtractionError(
      'not_matching',
      `None of the PDF's ${fields.length} form fields match the layer's ${bindingNames.length} bindings. Check that the PDF is this artifact's form.`,
    )
  }
  if (missing.length > 0 && !allowMissingFields) {
    throw new PdfExtractionError(
      'not_matching',
      `The PDF has no field for ${missing.length} of the layer's ${bindingNames.length} bindings: ${missing.join(', ')}. Check that the PDF is this artifact's form.`,
    )
  }

  const work = new Map<string, PathWork>()
  const defBoxes: DefBox[] = []
  const workFor = (path: string): PathWork => {
    let entry = work.get(path)
    if (!entry) {
      entry = {
        sources: [],
        readings: [],
        parts: new Map(),
        options: new Map(),
        valueParts: new Map(),
        partRegions: new Set(),
        dateFragments: [],
      }
      work.set(path, entry)
    }
    return entry
  }

  const addDateFragment = (entry: PathWork, date: LayerDateFormat, locale: string, raw: string | undefined): void => {
    entry.dateFragments.push({
      pattern: parseDatePattern(date.pattern!),
      ...(date.century !== undefined && { century: date.century }),
      locale,
      ...(raw !== undefined && { raw }),
    })
  }

  const addValuePart = (
    entry: PathWork,
    path: string,
    valuePart: ValuePart,
    text: string | undefined,
    region: string | undefined,
  ): void => {
    if (region !== undefined && valuePart !== 'extension') entry.partRegions.add(region)
    const earlier = entry.valueParts.get(valuePart)
    if (earlier !== undefined && text !== undefined && earlier !== text) {
      entry.readings.push(unparseable(`The PDF fields that carry the part ${valuePart} hold different values.`))
    }
    entry.partKind ??= bindingDeclaration(form, path)?.kind
    entry.valueParts.set(valuePart, earlier ?? text)
  }

  const markChainLossy = (reading: Reading, insertedSpace: boolean): Reading => {
    if (!insertedSpace || reading.kind !== 'value') return reading
    return {
      ...reading,
      lossy: true,
      note:
        reading.note ??
        'A space was inserted between continuation fields whose values had no whitespace at the boundary.',
    }
  }

  for (const { field: pdfName, continuesIn, parts, format: bindingFormat, part: valuePart, template } of parsed) {
    const isChain = continuesIn !== undefined && continuesIn.length > 0
    const chainNames = isChain ? [pdfName, ...continuesIn] : [pdfName]
    const presentNames = chainNames.filter((name) => names.has(name))
    const missingChainNames = chainNames.filter((name) => !names.has(name))
    if (allowMissingFields && presentNames.length === 0) continue
    const chainStates = chainNames.map((name) => ({ name, state: states.get(name) }))
    const primaryState = states.get(pdfName) ?? chainStates.find((item) => item.state !== undefined)?.state
    let state = primaryState
    let insertedSpace = false
    if (isChain && primaryState) {
      const nonEmpty = chainStates
        .map(({ state: entry }) => entry?.exactRaw ?? entry?.raw)
        .filter((raw): raw is string => typeof raw === 'string' && raw.length > 0)
      const combined = nonEmpty.reduce<string | undefined>((acc, part) => {
        if (acc === undefined) return part
        if (/\s$/.test(acc) || /^\s/.test(part)) return `${acc}${part}`
        insertedSpace = true
        return `${acc} ${part}`
      }, undefined)
      state = { ...primaryState, raw: combined !== undefined && combined.trim() !== '' ? combined : undefined }
    }
    const chainSources = chainStates.map((item) => source(item.state, item.name))
    const pushSources = (entry: PathWork): void => {
      for (const item of chainSources) entry.sources.push(item)
    }
    const missingChainReason =
      isChain && missingChainNames.length > 0 && state?.raw !== undefined
        ? `The PDF is missing continuation field${missingChainNames.length === 1 ? '' : 's'} ${missingChainNames.join(', ')}, so the full value cannot be recovered.`
        : undefined
    const bindingReader = readerFor(bindingFormat)

    if (template) {
      const entries = new Map(parts.map((part) => [part.path, workFor(part.path)]))
      for (const entry of entries.values()) pushSources(entry)
      const all = (reading: Reading): void => {
        for (const entry of entries.values()) entry.readings.push(reading)
      }
      if (missingChainReason !== undefined) {
        all(notRecoverable(missingChainReason))
        continue
      }
      if (state?.raw === undefined) {
        for (const slot of template.slots) {
          const part = templateSlotPart(slot.segments)
          if (!part || slot.part !== undefined) continue
          const slotTarget = targetFor(form, part.path)
          const slotReader = readerFor(mergeFormats(bindingFormat, slot.format))
          if (
            slotTarget.kind === 'field' &&
            slotTarget.field.type === 'date' &&
            slotReader.date?.pattern !== undefined
          ) {
            addDateFragment(entries.get(part.path)!, slotReader.date, slotReader.formatter.locale, undefined)
          }
        }
        all({ kind: 'empty' })
        continue
      }
      if (state.field.type !== 'text') {
        all(notRecoverable('A template fills a text field, and this PDF field is not one.'))
        continue
      }
      const own =
        bindingFormat?.case === 'upper'
          ? (text: string) => text.toLocaleUpperCase(bindingReader.formatter.locale)
          : undefined
      const split = splitTemplateText(template, state.raw, own)
      if (split.kind !== 'split') {
        all(
          split.kind === 'unreadable'
            ? notRecoverable(split.reason)
            : split.kind === 'ambiguous'
              ? notRecoverable(
                  "The field's text splits into the template's values in more than one way, and extraction does not guess.",
                )
              : unparseable("The field's text does not match the binding's template."),
        )
        continue
      }
      const read = new Set<string>()
      for (const { slot, text } of split.values) {
        const path = templateSlotPart(slot.segments)!.path
        const entry = entries.get(path)!
        read.add(path)
        if (slot.part !== undefined) {
          addValuePart(entry, path, slot.part, text, readerFor(mergeFormats(bindingFormat, slot.format)).phone?.region)
          continue
        }
        const slotTarget = targetFor(form, path)
        const slotReader = readerFor(mergeFormats(bindingFormat, slot.format))
        if (slotTarget.kind === 'field' && slotTarget.field.type === 'date' && slotReader.date?.pattern !== undefined) {
          addDateFragment(entry, slotReader.date, slotReader.formatter.locale, text)
          continue
        }
        entry.readings.push(
          markChainLossy(readDirect({ field: state.field, raw: text }, slotTarget, slotReader), insertedSpace),
        )
      }
      for (const [path, entry] of entries) if (!read.has(path)) entry.readings.push({ kind: 'empty' })
      continue
    }

    const { path, qualifier } = parts[0]!
    const entry = workFor(path)
    pushSources(entry)
    if (missingChainReason !== undefined) {
      entry.readings.push(notRecoverable(missingChainReason))
      continue
    }
    if (valuePart !== undefined) {
      addValuePart(entry, path, valuePart, state?.raw, bindingReader.phone?.region)
      continue
    }
    const target = targetFor(form, path)
    const fieldType = target.kind === 'field' ? target.field.type : undefined
    const isPart =
      qualifier !== undefined &&
      fieldType !== 'boolean' &&
      fieldType !== 'enum' &&
      fieldType !== 'multiselect' &&
      splitPartIndex(qualifier) !== undefined
    if (!state) {
      if (isPart) entry.parts.set(Number(qualifier), undefined)
      else if (
        qualifier === undefined &&
        target.kind === 'field' &&
        target.field.type === 'date' &&
        bindingReader.date?.pattern !== undefined
      ) {
        addDateFragment(entry, bindingReader.date, bindingReader.formatter.locale, undefined)
      } else entry.readings.push({ kind: 'empty' })
      continue
    }

    if (qualifier === undefined) {
      if (path.startsWith('defs.')) {
        defBoxes.push({
          defName: path.slice(5),
          sources: chainSources,
          state,
          bindingReader,
          ...(insertedSpace ? { lossy: true } : {}),
        })
      }
      if (target.kind === 'field' && target.field.type === 'date' && bindingReader.date?.pattern !== undefined) {
        addDateFragment(entry, bindingReader.date, bindingReader.formatter.locale, state.raw)
        continue
      }
      entry.readings.push(markChainLossy(readDirect(state, target, bindingReader), insertedSpace))
      continue
    }

    if (fieldType === 'boolean') {
      entry.readings.push(readDirect(state, target, bindingReader))
    } else if (fieldType === 'enum' || fieldType === 'multiselect') {
      entry.optionKind = fieldType
      entry.options.set(
        qualifier,
        state.field.type === 'checkbox' || state.field.type === 'radio' ? Boolean(state.on) : state.raw !== undefined,
      )
    } else if (isPart) {
      entry.partsReader ??= bindingReader
      entry.parts.set(Number(qualifier), state.raw)
    } else {
      entry.readings.push(
        state.raw === undefined
          ? { kind: 'empty' }
          : { kind: 'not_recoverable', reason: `The qualifier "${qualifier}" has no reverse mapping for this field.` },
      )
    }
  }

  const data: PdfExtractedData = { fields: {} }
  const entries: PdfExtractionEntry[] = []
  const resolvedPaths = new Map<string, ReturnType<typeof resolvePath>>()
  const resolve = (path: string, entry: PathWork) => {
    let resolved = resolvedPaths.get(path)
    if (!resolved) {
      resolved = resolvePath(entry, targetFor(form, path), reader)
      resolvedPaths.set(path, resolved)
    }
    return resolved
  }
  const countryOf = (path: string): string | undefined => {
    const entry = work.get(path)
    const resolved = entry && !entry.readings.some((item) => item.kind === 'region') ? resolve(path, entry) : undefined
    if (resolved?.status !== 'recovered' || typeof resolved.value !== 'string') return undefined
    const country = resolveCountry(resolved.value, {
      locale: reader.formatter.locale,
      regions: reader.formatter.providers.regions,
    })
    return country.ok ? country.value : undefined
  }
  for (const entry of work.values()) entry.readings = readRegions(entry.readings, countryOf)
  for (const [path, entry] of work) {
    const resolved = resolve(path, entry)
    const holds = resolved.status === 'recovered' || resolved.status === 'from_artifact'
    if (holds) placeValue(data, path, resolved.value)
    entries.push({
      path,
      status: resolved.status,
      sources: entry.sources,
      ...(resolved.reason ? { reason: resolved.reason } : {}),
      ...(holds && { lossy: resolved.lossy ?? false }),
    })
  }

  recoverDefFallbacks(form, defBoxes, work, data, entries)

  rebuildParties(form, data, entries, filledWith)
  rebuildNamedFields(form.fields, data.fields, '', entries, filledWith)

  const boundNames = new Set(bindingNames)
  const unbound: PdfUnboundField[] = []
  for (const state of states.values()) {
    if (boundNames.has(state.field.name)) continue
    const type = state.field.type
    if (type !== 'text' && type !== 'checkbox' && type !== 'radio' && type !== 'dropdown') continue
    const hasValue = type === 'checkbox' || type === 'radio' ? state.on : state.raw !== undefined
    if (hasValue && state.raw !== undefined) unbound.push({ field: state.field.name, type, value: state.raw })
  }

  return { data, report: { entries, unbound, ...(missing.length > 0 && { missingFields: missing }) } }
}

/** A PDF layer as the artifact declares it. */
interface PdfLayerSpec {
  mimeType?: string
  bindings?: Bindings
  bindingsFrom?: string
  format?: LayerFormat
}

/**
 * Choose the PDF layer to read against: the named one, or the only PDF layer.
 * Returns its key, resolved bindings, and declared format.
 */
export function selectPdfExtractionLayer(
  layers: Record<string, PdfLayerSpec> | undefined,
  requested?: string,
): { key: string; bindings: Bindings; format?: LayerFormat } {
  const all = layers ?? {}
  const pdfKeys = Object.keys(all).filter((key) => all[key]?.mimeType?.toLowerCase() === 'application/pdf')
  let key = requested
  if (key !== undefined) {
    const layer = all[key]
    if (!layer) {
      throw new PdfExtractionError(
        'layer_not_found',
        `Layer "${key}" not found. PDF layers: ${pdfKeys.join(', ') || '(none)'}.`,
      )
    }
    if (layer.mimeType?.toLowerCase() !== 'application/pdf') {
      throw new PdfExtractionError(
        'not_pdf_layer',
        `Layer "${key}" is ${layer.mimeType ?? 'not a PDF'}. PDF layers: ${pdfKeys.join(', ') || '(none)'}.`,
      )
    }
  } else if (pdfKeys.length === 0) {
    throw new PdfExtractionError(
      'no_pdf_layer',
      `The artifact has no PDF layer to read against. Layers: ${Object.keys(all).join(', ') || '(none)'}.`,
    )
  } else if (pdfKeys.length > 1) {
    throw new PdfExtractionError(
      'layer_required',
      `The artifact has several PDF layers; name one: ${pdfKeys.join(', ')}.`,
    )
  } else {
    key = pdfKeys[0]!
  }
  const layer = all[key]!
  const problem = borrowedBindingsProblem(all, layer)
  if (problem !== undefined) {
    throw new PdfExtractionError(
      Object.hasOwn(all, layer.bindingsFrom!) ? 'not_matching' : 'unknown_bindings_source',
      `${problem}.`,
    )
  }
  const bindings = resolveLayerBindings(all, layer)
  if (!bindings || Object.keys(bindings).length === 0) {
    throw new PdfExtractionError(
      'not_matching',
      `Layer "${key}" has no bindings, so no PDF field maps to the artifact.`,
    )
  }
  // The format is the layer's own: a layer reusing another's bindings declares its own.
  return { key, bindings, ...(layer.format && { format: layer.format }) }
}

/** A layer format whose printed labels read-back cannot tell apart. */
export interface PdfLabelCollision {
  /** The PDF field the binding fills, or the field id a layer without bindings fills by. */
  field: string
  /** The artifact path whose labels collide. */
  path: string
  message: string
}

/** Options for {@link findPdfLabelCollisions}. */
export interface FindPdfLabelCollisionsOptions {
  form: Form
  /** The layer's bindings; without them, each field fills the PDF field of its own name. */
  bindings?: Bindings
  /** The layer's format, with each binding's own format merged over it. */
  format?: LayerFormat
  /** The formatter the layer is filled with. Defaults to the default formatter. */
  formatter?: Formatter
}

function labelCollisions(
  field: FormField,
  path: string,
  format: ValueFormat | undefined,
  formatter: Formatter,
): string[] {
  const upper = format?.case === 'upper' ? (text: string) => text.toLocaleUpperCase(formatter.locale) : undefined
  if ((field.type === 'enum' || field.type === 'multiselect') && format?.choice?.display !== 'label' && upper) {
    const byValue = new Map<string, EnumOptionValue[]>()
    for (const option of field.enum)
      byValue.set(upper(String(option.value)), [...(byValue.get(upper(String(option.value))) ?? []), option.value])
    return [...byValue.entries()]
      .filter(([, values]) => values.length > 1)
      .map(
        ([printed, values]) =>
          `options ${values.map((value) => JSON.stringify(value)).join(', ')} of ${path} all print "${printed}" in upper case, so reading the PDF back cannot tell them apart`,
      )
  }
  if ((field.type === 'enum' || field.type === 'multiselect') && format?.choice?.display === 'label') {
    const byLabel = new Map<string, { label: string; values: EnumOptionValue[] }>()
    for (const option of field.enum) {
      const label = optionLabel(option, field.enum, formatter)
      const key = normalizedLabel(upper ? upper(label) : label)
      const group = byLabel.get(key) ?? { label, values: [] }
      group.values.push(option.value)
      byLabel.set(key, group)
    }
    return [...byLabel.values()]
      .filter(({ values }) => values.length > 1)
      .map(
        ({ label, values }) =>
          `options ${values.map((value) => JSON.stringify(value)).join(', ')} of ${path} all print the label "${label}", apart from space and case, so reading the PDF back cannot tell them apart`,
      )
  }
  if (
    field.type === 'boolean' &&
    format?.boolean &&
    (format.boolean.trueLabel !== undefined || format.boolean.falseLabel !== undefined)
  ) {
    const yes = formatter.safeFormatBoolean(true, format.boolean)
    const no = formatter.safeFormatBoolean(false, format.boolean)
    const key = (label: string) => normalizedLabel(upper ? upper(label) : label)
    if (yes.success && no.success && key(yes.value) === key(no.value)) {
      return [
        `true and false of ${path} print "${yes.value}" and "${no.value}", equal apart from space and case, so reading the PDF back cannot tell them apart`,
      ]
    }
  }
  return []
}

/**
 * Find the labels a PDF layer prints that read-back cannot tell apart: two
 * options of one choice field that print the same label under
 * `choice.display: label`, or `boolean` labels equal for true and false.
 * Filling still works; extraction reports such a value as not recoverable.
 */
export function findPdfLabelCollisions({
  form,
  bindings,
  format,
  formatter = defaultFormatter,
}: FindPdfLabelCollisionsOptions): PdfLabelCollision[] {
  const targets = bindings
    ? parseBindings(bindings).flatMap(({ field, parts, format: bindingFormat, template }) => {
        if (!template)
          return parts[0]!.qualifier === undefined
            ? [{ field, path: parts[0]!.path, format: mergeFormats(format, bindingFormat) }]
            : []
        const slots = new Map<string, { field: string; path: string; format: ValueFormat | undefined }>()
        for (const piece of (template.variants ?? []).flat()) {
          if ('text' in piece || piece.slot.part !== undefined) continue
          const part = templateSlotPart(piece.slot.segments)
          if (!part) continue
          const slotFormat = mergeFormats(format, bindingFormat, piece.slot.format)
          slots.set(JSON.stringify([part.path, slotFormat ?? {}]), { field, path: part.path, format: slotFormat })
        }
        return [...slots.values()]
      })
    : Object.keys(form.fields ?? {}).map((name) => ({ field: name, path: name, format }))
  return targets.flatMap((target) => {
    const field = fieldDefinition(form, target.path)
    if (!field) return []
    return labelCollisions(field, `fields.${target.path}`, target.format, formatterFor(formatter, target.format)).map(
      (message) => ({ field: target.field, path: `fields.${target.path}`, message }),
    )
  })
}
