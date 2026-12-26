/**
 * Authoring check that the values an artifact can bind to a PDF form's text
 * fields fit their boxes.
 *
 * Filling fails when a value cannot fit its box at {@link MIN_FONT_SIZE}, or
 * has more characters than a comb field has boxes. This check finds those
 * failures before any data exists: for each binding to an AcroForm text field
 * it builds values the bound artifact field accepts and lays them out with the
 * same code filling uses.
 *
 * A text, email, uuid, or uri field is checked at its length bound: `maxLength`
 * characters, or the length its `pattern` bounds (a uuid without a pattern
 * takes its 36-character canonical form). Two values of that length are laid out:
 * - a typical value: each open position holds the next character of
 *   {@link TYPICAL_TEXT}; a position the pattern constrains holds the allowed
 *   character nearest the allowed characters' mean width. When it cannot fit,
 *   ordinary answers fail to fill: an error.
 * - the widest value: each position holds the widest character it may hold
 *   (the widest Latin letter or digit when open, `W` in Helvetica). When only
 *   this value cannot fit, unusual answers fail to fill: a warning.
 *
 * A `maxLength` within the `MaxLen` of a box that is not a comb, the box's own
 * or that of another box printing the same field (another row of a list), is
 * the PDF's limit, not the box's size, so the box fit is not checked: a given
 * value that does not fit is reported when it is given. Only a `maxLength`
 * above the box's own `MaxLen` is reported. A pattern, a mask, a template, or
 * a `maxLength` no `MaxLen` gives is checked as above.
 *
 * A split binding (`path:2`) takes the matching hyphen-separated part of the
 * pattern, or the whole value's bound when the pattern does not fix the parts.
 * Enum and multiselect fields write known option values, so they are checked
 * exactly: the option value widest in glyphs and the one longest in
 * characters, or for each selection size up to `max` (all of them without
 * `max`) the widest and the longest values joined with ", ". Under
 * `choice.display: label` the labels are measured instead, a multiselect's
 * joined as the formatter lists them. A boolean under `boolean` labels is
 * checked exactly at both labels. A phone under a `phone.style` is checked at
 * the longest number the style prints, every digit the widest digit: under
 * `national` and `digits` in `phone.region`'s plan when the field's
 * `countryCode` is the region's, else in any plan, since `phone.region`
 * refuses no number; in any plan under `international` and `e164`; a whole
 * phone adds the extension label and an extension of the longest length the
 * phone value allows. A binding's `part` prints plain digits, checked at the
 * most digits it holds, each the widest digit: a phone's `nationalNumber` and
 * `countryCode` in the plan of the field's `countryCode`, else in any plan;
 * money `units` by the field's `max`. A number, and money of one
 * `currency`, is checked at the text the formatter prints for the values its
 * `min` and `max` allow, with grouping separators, sign and fraction digits; a
 * number or money without `min` or `max` is a warning.
 * A template binding is checked at the text each combination of its blocks
 * prints: its own text around each placeholder's value. A template with a
 * computed placeholder, or with a value nothing is known about, is not
 * checked. More characters than a comb field has boxes is an error. More
 * characters than a field's `MaxLen` that is not a comb is a warning: filling
 * draws them, but a viewer may cut the value when it is edited.
 *
 * The font is the one filling would choose: the layer's declared font, then
 * the form's own font for the field, then Helvetica. A font supplied only at
 * render time is not known here.
 */

import {
  COUNTRY_CODES,
  countryName,
  displayRegion,
  monthNames,
  parseDatePattern,
  parseMask,
  subdivisionsOf,
  type DatePatternSlot,
  type MaskSlot,
} from '@asterdoc/format'
import type {
  BindingValue,
  Bindings,
  EnumOption,
  Form,
  FormField,
  Formatter,
  LayerFormat,
  StandardPdfFont,
  ValueFormat,
  ValuePart,
} from '@asterdoc/types'
import { acroFields, drawnText, textDrawing, type AcroField } from './acroform'
import { acroChainBoxes, chainMaxLength } from './chain-boxes'
import { drawableText } from './drawable-text'
import { PdfFontSet, type PdfFont } from './drawing-fonts'
import {
  chainPlacement,
  layoutFieldText,
  MIN_FONT_SIZE,
  PdfFieldFillError,
  type ChainBox,
  type FieldLayout,
} from './field-appearance'
import { analyzePattern, REFERENCE_REPERTOIRE, type CharSet } from './pattern-bounds'
import { bindingFonts, parseBinding, splitPartIndex, templateSlotPart, type PdfBindingPart } from '../layer-bindings'
import { fieldDefinition } from '../layer-bindings'
import { PdfModel } from './syntax'
import { widgetLayout } from './widget-box'
import { defaultFormatter } from '../default-formatter'
import { formatterFor, mergeFormats } from '../presentation'
import { pathSegments } from '../path'
import { bindingDeclaration } from '../parts/rules'
import { splitAmount } from '../parts/print'
import { effectiveMask, fieldDigits } from '../text/field-formatter'

/**
 * The text a typical value is made of: an English pangram with its word spaces,
 * repeated. It holds every lowercase letter, one capital, and spaces at about
 * the rate English prose has them, so its mean advance (456 units in Helvetica)
 * sits just above that of letter-frequency-weighted English text (441).
 */
export const TYPICAL_TEXT = 'The quick brown fox jumps over the lazy dog '

/** Why a binding may not fit its PDF text field. */
export type PdfBindingFitReason = 'overflow' | 'comb-length' | 'max-length' | 'unbounded'

/** One binding whose values may not fit the PDF text field it fills. */
export interface PdfBindingFitIssue {
  /** Fully qualified name of the PDF form field. */
  field: string
  /** The binding's text as the layer declares it: the string binding, or a binding object's `path` or `template`. */
  binding: string
  /** The artifact paths the binding reads, such as `fields.amountSource`. */
  paths: string[]
  /**
   * `error` when a typical value, an option value, or a value's length cannot
   * be filled; `warning` when only the widest value overflows, a value has
   * more characters than the field's `MaxLen`, or nothing bounds a number.
   */
  severity: 'error' | 'warning'
  reason: PdfBindingFitReason
  /** Which value failed: a typical one, or the widest. Absent for `unbounded`, and for free text over a field with a `MaxLen`. */
  value?: 'typical' | 'widest'
  /** For `overflow`, the minimum font size in points; for `comb-length`, the number of comb boxes; for `max-length`, the field's `MaxLen`. */
  limit?: number
  /** Characters in the widest value checked. */
  length?: number
  message: string
}

/** Options for {@link checkPdfBindingFit}. */
export interface CheckPdfBindingFitOptions {
  /** The PDF layer's bytes. */
  template: Uint8Array
  /** Pre-parsed PDF model to reuse instead of parsing `template` again. */
  model?: PdfModel
  form: Form
  /** The layer's bindings, strings or binding objects; without them, fields fill the PDF fields of the same name. */
  bindings?: Bindings
  /** The TrueType font the layer declares. */
  layerFont?: PdfFont
  /** The standard font the layer declares. */
  standardFont?: StandardPdfFont
  /** How the layer prints values, with each binding's own format merged over it. */
  format?: LayerFormat
  /** The formatter the layer is filled with, which prints labels. Defaults to the default formatter. */
  formatter?: Formatter
}

const TEXT_TYPES = new Set(['text', 'email', 'uuid', 'uri'])
const UUID_PATTERN = '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
const ANY: CharSet = { any: true }

/** The font a value is measured in: the metrics filling uses, and which characters it can draw. */
interface MeasuringFont {
  width(text: string): number
  covers(text: string): boolean
}

type ValueKind = 'typical' | 'widest'

/** The values one bound path accepts at its length bound, built for a font. */
interface BoundSource {
  path: string
  /** Every character the value may hold, used to choose the font. */
  probe: string
  /** What bounds the value, such as `maxLength 200`. */
  basis: string
  /**
   * The candidate with the most characters, when it can differ from the
   * widest: a comb holds characters, not width, so both are checked.
   */
  longest?: (font: MeasuringFont) => string
  /** True when the value is one of known option values, so typical and widest are one check. */
  exact: boolean
  /** The field's `maxLength`, when it and not a pattern or mask bounds the value. */
  maxLength?: number
  value(font: MeasuringFont, kind: ValueKind): string
}

type SourceAnalysis =
  | { kind: 'bounded'; source: BoundSource }
  | { kind: 'unbounded'; path: string; bound: string }
  | { kind: 'free'; path: string }
  | { kind: 'other' }

/** Longest widest value a message quotes in full. */
const SHOWN_LENGTH = 40
const format = (value: number) => String(Number(value.toFixed(3)))
const displayPath = (path: string) => `fields.${path}`

function widestCharacter(font: MeasuringFont, sets: CharSet[]): string {
  const pool = sets.some((item) => item.any)
    ? [...new Set([...REFERENCE_REPERTOIRE, ...sets.flatMap((item) => (item.any ? [] : item.chars))])]
    : [...new Set(sets.flatMap((item) => (item.any ? [] : item.chars)))]
  const drawable = pool.filter((character) => font.covers(character))
  const candidates = drawable.length > 0 ? drawable : pool
  return candidates.reduce(
    (best, character) => (measure(font, character) > measure(font, best) ? character : best),
    candidates[0] ?? 'W',
  )
}

/** The allowed character nearest the allowed characters' mean width, or the typical text's character when it is allowed. */
function typicalCharacter(font: MeasuringFont, set: CharSet, position: number): string {
  const sample = TYPICAL_TEXT[position % TYPICAL_TEXT.length]!
  if (set.any || set.chars.includes(sample)) return sample
  const drawable = set.chars.filter((character) => font.covers(character))
  const pool = drawable.length > 0 ? drawable : set.chars
  const mean = pool.reduce((total, character) => total + measure(font, character), 0) / pool.length
  return pool.reduce(
    (best, character) =>
      Math.abs(measure(font, character) - mean) < Math.abs(measure(font, best) - mean) ? character : best,
    pool[0]!,
  )
}

/** How a source's text prints after case: unchanged, or upper-cased in the effective locale. */
type Shown = (text: string) => string

const unchanged: Shown = (text) => text

/** A character set as printed: each character it allows, as case prints it. */
function shownSet(set: CharSet, shown: Shown): CharSet {
  return set.any ? set : { any: false, chars: [...new Set(set.chars.map(shown))] }
}

/**
 * The character a position takes, picked among the characters as they print
 * after case, so a character case lengthens (ß as SS) is measured as printed.
 */
function picker(
  font: MeasuringFont,
  kind: ValueKind,
  shown: Shown = unchanged,
): (set: CharSet, position: number) => string {
  return kind === 'widest'
    ? (set) => shown(widestCharacter(font, [shownSet(set, shown)]))
    : (set, position) => shown(typicalCharacter(font, shownSet(set, shown), position))
}

/** One set holding every character any of `sets` allows. */
function unionSet(sets: CharSet[]): CharSet {
  return sets.some((item) => item.any)
    ? ANY
    : { any: false, chars: [...new Set(sets.flatMap((item) => (item.any ? [] : item.chars)))] }
}

function measure(font: MeasuringFont, text: string): number {
  return font.covers(text) ? font.width(text) : 0
}

function probeOf(sets: CharSet[]): string {
  const chars = new Set(sets.flatMap((item) => (item.any ? REFERENCE_REPERTOIRE : item.chars)))
  return [...chars].join('')
}

function textSource(
  path: string,
  field: FormField & { maxLength?: number; pattern?: string },
  shown: Shown,
  part?: number,
): SourceAnalysis {
  const declared = field.pattern ?? (field.type === 'uuid' ? UUID_PATTERN : undefined)
  const analysis = declared === undefined ? undefined : analyzePattern(declared)
  const shapeFor = (font: MeasuringFont, kind: ValueKind) => {
    const width = (text: string) => measure(font, text)
    const pick = picker(font, kind, shown)
    return part === undefined ? analysis?.shape(width, pick) : analysis?.part(part, width, pick)
  }
  const lengthOnly: MeasuringFont = { width: (text) => text.length, covers: () => true }
  const shape = shapeFor(lengthOnly, 'widest')
  const maxLength = Math.min(field.maxLength ?? Infinity, shape?.maxLength ?? Infinity)
  if (maxLength === Infinity) return { kind: 'free', path }
  const sets = shape?.sets ?? analysis?.sets() ?? [ANY]
  const byPattern =
    shape !== undefined &&
    shape.value !== undefined &&
    (field.maxLength === undefined || shape.maxLength <= field.maxLength)
  const partLabel = part === undefined ? '' : ` (part ${part + 1})`
  const basis = byPattern ? `pattern ${declared}${partLabel}` : `maxLength ${field.maxLength}${partLabel}`
  return {
    kind: 'bounded',
    source: {
      path,
      probe: shown(probeOf(sets)),
      basis,
      exact: false,
      ...(!byPattern && maxLength === field.maxLength && { maxLength }),
      value(font, kind) {
        const measured = shapeFor(font, kind)
        if (byPattern && measured?.value !== undefined) return measured.value
        const pick = picker(font, kind, shown)
        const set = unionSet(sets)
        return Array.from({ length: maxLength }, (_, position) => pick(set, position)).join('')
      },
    },
  }
}

const DIGITS: CharSet = { any: false, chars: [...'0123456789'] }

/** Every candidate is printed in full, so the widest is checked exactly. */
function widest(font: MeasuringFont, candidates: readonly string[]): string {
  return candidates.reduce(
    (best, candidate) => (measure(font, candidate) > measure(font, best) ? candidate : best),
    candidates[0] ?? '',
  )
}

function longestOf(candidates: readonly string[]): string {
  return candidates.reduce(
    (best, candidate) => ([...candidate].length > [...best].length ? candidate : best),
    candidates[0] ?? '',
  )
}

/**
 * Every printed value is known: the widest of `printedFor(font)` by glyph
 * width, and the longest by characters, are each checked.
 */
function listedSource(
  path: string,
  probe: readonly string[],
  basis: string,
  printedFor: (font: MeasuringFont) => readonly string[],
  shown: Shown,
): SourceAnalysis {
  if (probe.length === 0) return { kind: 'other' }
  const candidates = (font: MeasuringFont) => printedFor(font).map(shown)
  return {
    kind: 'bounded',
    source: {
      path,
      probe: shown(probe.join('')),
      basis,
      exact: true,
      value: (font) => widest(font, candidates(font)),
      longest: (font) => longestOf(candidates(font)),
    },
  }
}

/**
 * The selections of up to `count` options that print widest and longest: for
 * each size, the options widest by glyph width and the options longest by
 * characters, each printed as `join` prints them.
 */
function selections<T>(
  options: readonly T[],
  count: number,
  text: (option: T) => string,
  font: MeasuringFont,
  join: (chosen: T[]) => string,
): string[] {
  const byWidth = [...options].sort((left, right) => measure(font, text(right)) - measure(font, text(left)))
  const byLength = [...options].sort((left, right) => [...text(right)].length - [...text(left)].length)
  const printed: string[] = []
  for (let size = 1; size <= count; size++) printed.push(join(byWidth.slice(0, size)), join(byLength.slice(0, size)))
  return printed
}

function printed(result: ReturnType<Formatter['safeFormatEnum']>): string | undefined {
  return result.success ? result.value : undefined
}

function labelSource(
  path: string,
  field: FormField & { enum: readonly EnumOption[] },
  formatter: Formatter,
  shown: Shown,
): SourceAnalysis {
  const options = field.enum
  const labels = options.map((option) => printed(formatter.safeFormatEnum(option.value, { options })))
  if (labels.some((label) => label === undefined)) return { kind: 'other' }
  const byValue = new Map(options.map((option, index) => [option.value, labels[index]!]))
  if (field.type === 'enum')
    return listedSource(path, labels as string[], 'its option labels', () => labels as string[], shown)
  const count = Math.min(field.type === 'multiselect' ? (field.max ?? options.length) : 1, options.length)
  const join = (chosen: EnumOption[]) => {
    const values = chosen.map((option) => option.value)
    return (
      printed(formatter.safeFormatMultiselect(values, { options })) ??
      values.map((value) => byValue.get(value)!).join(', ')
    )
  }
  return listedSource(
    path,
    labels as string[],
    count === options.length ? 'all its option labels' : `up to ${count} of its option labels`,
    (font) =>
      selections(
        options,
        count,
        (option) => shown(byValue.get(option.value)!),
        font,
        (chosen) => shown(join(chosen)),
      ),
    shown,
  )
}

function booleanSource(
  path: string,
  format: ValueFormat | undefined,
  formatter: Formatter,
  shown: Shown,
): SourceAnalysis {
  if (format?.boolean?.trueLabel === undefined && format?.boolean?.falseLabel === undefined) return { kind: 'other' }
  const labels = [true, false].map((value) => printed(formatter.safeFormatBoolean(value, format.boolean)))
  if (labels.some((label) => label === undefined)) return { kind: 'other' }
  return listedSource(path, labels as string[], 'its boolean labels', () => labels as string[], shown)
}

const EXTENSION_MAX_LENGTH = 20

/** What a whole phone prints after its number at most: the formatter's extension label and the longest extension, every digit written 0. */
function extensionShape(formatter: Formatter): string | undefined {
  const sample = '+12025550123'
  const result = formatter.safeFormatPhone(
    { number: sample, extension: '0'.repeat(EXTENSION_MAX_LENGTH) },
    { style: 'e164' },
  )
  return result.success ? result.value.slice(sample.length).replace(/\d/g, '0') : undefined
}

/**
 * The `phone.region` whose plan bounds what a box prints: only when the
 * field's `countryCode` is that region's, so the field holds no number of
 * another plan. On a field that accepts every plan the region bounds nothing.
 */
function heldRegion(
  countryCode: string | undefined,
  format: ValueFormat | undefined,
  formatter: Formatter,
): string | undefined {
  const region = format?.phone?.region
  if (region === undefined || countryCode === undefined) return undefined
  return formatter.providers.phone?.callingCode(region) === countryCode ? region : undefined
}

/**
 * A phone under a style prints at most its plan's longest number: under
 * `national` and `digits`, `region`'s plan when the field's `countryCode` is
 * that region's, else any plan; any plan under `international` and `e164`,
 * which print the calling code. A whole phone adds its extension; a `number`
 * member does not.
 */
function phoneSource(
  path: string,
  countryCode: string | undefined,
  format: ValueFormat | undefined,
  formatter: Formatter,
  withExtension: boolean,
  shown: Shown,
): SourceAnalysis {
  const style = format?.phone?.style
  if (style === undefined) return { kind: 'other' }
  const region = style === 'national' || style === 'digits' ? heldRegion(countryCode, format, formatter) : undefined
  const number = style === 'e164' ? `+${'0'.repeat(15)}` : formatter.providers.phone?.longest(style, region)
  const extension = withExtension ? extensionShape(formatter) : ''
  if (!number || extension === undefined) return { kind: 'other' }
  const shape = `${number}${extension}`
  const plan =
    style === 'e164' ? 'any E.164 number' : region === undefined ? 'any numbering plan' : `the ${region} numbering plan`
  return {
    kind: 'bounded',
    source: {
      path,
      probe: shown(`${shape.replace(/0/g, '')}0123456789`),
      basis: `phone style ${style} for ${plan}${withExtension ? `, with an extension of ${EXTENSION_MAX_LENGTH} digits` : ''}`,
      exact: true,
      value: (font) => shown(shape).replace(/0/g, widestCharacter(font, [DIGITS])),
    },
  }
}

const FRACTION_PROBE = 3

function amountCandidates(min: number, max: number, fraction: number): number[] {
  const values = new Set([min, max])
  for (let digits = 1; digits <= fraction; digits++) {
    const unit = 10 ** -digits
    for (const value of [max - unit, min + unit].map((amount) => Number(amount.toFixed(digits)))) {
      if (value >= min && value <= max) values.add(value)
    }
  }
  return [...values]
}

function widenDigits(font: MeasuringFont, text: string): string {
  const wide = widestCharacter(font, [DIGITS])
  return text.replace(/\d/g, (digit) => (measure(font, digit) < measure(font, wide) ? wide : digit))
}

function amountSource(
  path: string,
  field: FormField,
  format: ValueFormat | undefined,
  formatter: Formatter,
  shown: Shown,
): SourceAnalysis {
  if (field.type !== 'number' && field.type !== 'money') return { kind: 'other' }
  if (field.type === 'money' && field.currency === undefined) return { kind: 'other' }
  const { min, max } = field
  if (min === undefined || max === undefined) {
    return {
      kind: 'unbounded',
      path,
      bound: min === undefined && max === undefined ? 'min or max' : min === undefined ? 'min' : 'max',
    }
  }
  if (min > max) return { kind: 'other' }
  const fraction =
    field.type === 'number' && field.step !== undefined
      ? fieldDigits(field).defaultMaximumFractionDigits
      : FRACTION_PROBE
  const results = amountCandidates(min, max, fraction).map((amount) =>
    field.type === 'money'
      ? formatter.safeFormatMoney({ amount, currency: field.currency! }, format?.money)
      : formatter.safeFormatNumber(amount, fieldDigits(field)),
  )
  const texts = results.map(printed)
  if (texts.some((text) => text === undefined)) return { kind: 'other' }
  const values = [...new Set(texts as string[])]
  return listedSource(
    path,
    values,
    `min ${min} and max ${max}`,
    (font) => values.map((text) => widenDigits(font, text)),
    shown,
  )
}

function choiceSource(
  path: string,
  field: FormField,
  format: ValueFormat | undefined,
  formatter: Formatter,
  shown: Shown,
): SourceAnalysis {
  if (field.type === 'boolean') return booleanSource(path, format, formatter, shown)
  if (field.type === 'phone') return phoneSource(path, field.countryCode, format, formatter, true, shown)
  if (field.type !== 'enum' && field.type !== 'multiselect') return { kind: 'other' }
  if (format?.choice?.display === 'label') return labelSource(path, field, formatter, shown)
  const values = field.enum.map((option) => String(option.value))
  const count = field.type === 'multiselect' ? Math.min(field.max ?? values.length, values.length) : 1
  const basis =
    field.type === 'enum'
      ? 'its widest option value'
      : count === values.length
        ? 'all its option values'
        : `its ${count} widest option values`
  return listedSource(
    path,
    values,
    basis,
    (font) => selections(values, count, shown, font, (chosen) => chosen.map(shown).join(', ')),
    shown,
  )
}

const LETTERS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz']

/** The characters a mask position may print: its literal, or what its token allows, as case prints them. */
function slotSet(slot: MaskSlot, shown: Shown): CharSet {
  if (slot.kind === 'literal') return { any: false, chars: [shown(slot.char)] }
  const digits = DIGITS.any ? [] : DIGITS.chars
  return shownSet(
    { any: false, chars: slot.token === '#' ? digits : slot.token === '@' ? LETTERS : [...digits, ...LETTERS] },
    shown,
  )
}

function maskSource(path: string, mask: string, printed: boolean, shown: Shown, part?: number): SourceAnalysis {
  const parsed = parseMask(mask)
  const tokenSlots = parsed.slots.filter((slot) => slot.kind === 'token')
  let slots = printed ? parsed.slots : tokenSlots
  if (part !== undefined) {
    if (part >= parsed.groups.length) return { kind: 'other' }
    const start = parsed.groups.slice(0, part).reduce((total, count) => total + count, 0)
    slots = tokenSlots.slice(start, start + parsed.groups[part]!)
  }
  const sets = slots.map((slot) => slotSet(slot, shown))
  const partLabel = part === undefined ? '' : ` (group ${part + 1})`
  return {
    kind: 'bounded',
    source: {
      path,
      probe: probeOf(sets),
      basis: `mask ${mask}${printed || part !== undefined ? '' : ' without its literals'}${partLabel}`,
      exact: false,
      value(font, kind) {
        const pick = picker(font, kind)
        return sets.map((set, position) => pick(set, position)).join('')
      },
    },
  }
}

/** How a binding's printed text is cased: by the layer, per source, or by the binding, over the whole text. */
interface BindingCase {
  locale: string
  layer: boolean
  binding: boolean
}

const CASE_KEEPING_TYPES = new Set(['email', 'uri', 'uuid'])

/** How case prints a source of `type`: the binding's case applies to every source, the layer's to all but email, uri and uuid. */
function shownFor(casing: BindingCase, type: string): Shown {
  const upper = casing.binding || (casing.layer && !CASE_KEEPING_TYPES.has(type))
  return upper ? (text) => text.toLocaleUpperCase(casing.locale) : unchanged
}

interface BindingPrint<S = SourceAnalysis> {
  sources: S[]
  template: boolean
  text(values: readonly string[]): string
}

function printedText(print: BindingPrint<BoundSource>, value: (source: BoundSource) => string): string {
  return print.text(print.sources.map(value))
}

/** The most digits money `units` print: those of the field's `max`, rounded as parts round it; undefined when nothing bounds it. */
function unitDigits(field: FormField | undefined): number | undefined {
  if (field?.type !== 'money' || field.max === undefined || field.max < 0) return undefined
  return splitAmount(field.max).units.length
}

const MONTH_NUMBERS = Array.from({ length: 12 }, (_, index) => String(index + 1))
const DAY_NUMBERS = Array.from({ length: 31 }, (_, index) => String(index + 1))

function dateSlotText(
  slot: DatePatternSlot,
  font: MeasuringFont,
  locale: string,
  shown: Shown,
  mode: 'widest' | 'longest',
): string {
  if (slot.kind === 'literal') return shown(slot.text)
  switch (slot.token) {
    case 'YYYY':
      return widestCharacter(font, [DIGITS]).repeat(4)
    case 'YY':
    case 'MM':
    case 'DD':
      return widestCharacter(font, [DIGITS]).repeat(2)
    case 'M':
      return mode === 'widest' ? widest(font, MONTH_NUMBERS) : longestOf(MONTH_NUMBERS)
    case 'D':
      return mode === 'widest' ? widest(font, DAY_NUMBERS) : longestOf(DAY_NUMBERS)
    case 'MMMM': {
      const names = monthNames(locale, 'long').map(shown)
      return mode === 'widest' ? widest(font, names) : longestOf(names)
    }
    case 'MMM': {
      const names = monthNames(locale, 'short').map(shown)
      return mode === 'widest' ? widest(font, names) : longestOf(names)
    }
  }
}

function dateSource(path: string, pattern: string, formatter: Formatter, shown: Shown): SourceAnalysis {
  let parsed
  try {
    parsed = parseDatePattern(pattern)
  } catch {
    return { kind: 'other' }
  }
  const probe = parsed.slots
    .map((slot) => {
      if (slot.kind === 'literal') return shown(slot.text)
      if (slot.token === 'MMMM') return shown(monthNames(formatter.locale, 'long').join(''))
      if (slot.token === 'MMM') return shown(monthNames(formatter.locale, 'short').join(''))
      return '0123456789'
    })
    .join('')
  return {
    kind: 'bounded',
    source: {
      path,
      probe,
      basis: `date pattern ${parsed.source}`,
      exact: true,
      value: (font) => parsed.slots.map((slot) => dateSlotText(slot, font, formatter.locale, shown, 'widest')).join(''),
      longest: (font) =>
        parsed.slots.map((slot) => dateSlotText(slot, font, formatter.locale, shown, 'longest')).join(''),
    },
  }
}

/**
 * The most digits a part prints: fixed for money `cents`, and a +1 number's
 * `areaCode` and `subscriberNumber`; for `nationalNumber`, the longest number
 * of the field's `countryCode` plan (of `phone.region`'s plan when it is the
 * region's), else of any plan; the field's `max` for money `units`.
 */
function partDigits(
  form: Form,
  path: string,
  part: ValuePart,
  format: ValueFormat | undefined,
  formatter: Formatter,
): { digits: number; basis: string } | 'unbounded' | undefined {
  switch (part) {
    case 'cents':
      return { digits: 2, basis: 'its two-digit cents' }
    case 'areaCode':
      return { digits: 3, basis: 'its three-digit area code' }
    case 'subscriberNumber':
      return { digits: 7, basis: 'its seven-digit subscriber number' }
    case 'countryCode': {
      const fieldCode = phoneCountryCode(form, path)
      const region = heldRegion(fieldCode, format, formatter)
      if (region !== undefined)
        return { digits: fieldCode!.length, basis: `the country calling code of the ${region} numbering plan` }
      return fieldCode === undefined
        ? { digits: 3, basis: 'a country calling code of up to three digits' }
        : { digits: fieldCode.length, basis: `its countryCode ${fieldCode}` }
    }
    case 'extension':
      return { digits: EXTENSION_MAX_LENGTH, basis: `an extension of ${EXTENSION_MAX_LENGTH} digits` }
    case 'nationalNumber': {
      const phone = formatter.providers.phone
      const code = phoneCountryCode(form, path)
      const region = heldRegion(code, format, formatter)
      if (region !== undefined) {
        const longest = phone?.longest('digits', region)
        return longest
          ? { digits: longest.length, basis: `the longest national number of the ${region} numbering plan` }
          : undefined
      }
      const plan =
        code === undefined
          ? []
          : Object.keys(COUNTRY_CODES).filter((candidate) => phone?.callingCode(candidate) === code)
      if (plan.length > 0) {
        const digits = Math.max(...plan.map((candidate) => phone?.longest('digits', candidate).length ?? 0))
        if (digits > 0) return { digits, basis: `the longest national number of the +${code} numbering plan` }
      }
      const longest = phone?.longest('digits')
      return longest
        ? { digits: longest.length, basis: 'the longest national number of any numbering plan' }
        : undefined
    }
    case 'units': {
      const digits = unitDigits(fieldDefinition(form, path))
      return digits === undefined ? 'unbounded' : { digits, basis: 'the units of its max' }
    }
  }
}

function phoneCountryCode(form: Form, path: string): string | undefined {
  const field = fieldDefinition(form, path)
  return field?.type === 'phone' ? field.countryCode : undefined
}

/** A part prints plain digits: as many as the part holds at most, each the widest digit. */
function partSource(
  form: Form,
  path: string,
  part: ValuePart,
  format: ValueFormat | undefined,
  formatter: Formatter,
): SourceAnalysis {
  const bound = partDigits(form, path, part, format, formatter)
  if (bound === undefined) return { kind: 'other' }
  if (bound === 'unbounded') return { kind: 'unbounded', path, bound: 'max' }
  return {
    kind: 'bounded',
    source: {
      path,
      probe: '0123456789',
      basis: `part ${part}, ${bound.basis}`,
      exact: true,
      value: (font) => widestCharacter(font, [DIGITS]).repeat(bound.digits),
    },
  }
}

/** The phone field a `phone.number` member path reads, which prints as the phone's number. */
function phoneNumberMember(form: Form, path: string): FormField | undefined {
  if (!path.endsWith('.number')) return undefined
  const parent = fieldDefinition(form, path.slice(0, -'.number'.length))
  return parent?.type === 'phone' ? parent : undefined
}

function countrySource(path: string, display: 'code' | 'name', formatter: Formatter, shown: Shown): SourceAnalysis {
  const codes = Object.keys(COUNTRY_CODES)
  const printed = display === 'name' ? codes.map((code) => countryName(code, formatter.locale)) : codes
  return listedSource(
    path,
    printed,
    display === 'name' ? `every country name in ${formatter.locale}` : 'every country code',
    () => printed,
    shown,
  )
}

function regionSource(
  path: string,
  country: string | undefined,
  display: 'code' | 'name' | 'full',
  formatter: Formatter,
  shown: Shown,
): SourceAnalysis {
  const regions = formatter.providers.regions
  if (!regions) return { kind: 'other' }
  const pool = country === undefined ? regions.subdivisions : subdivisionsOf(country, regions)
  const printed = pool.map((subdivision) => displayRegion(subdivision.code, display, regions))
  const noun = { code: 'code', name: 'name', full: 'full code' }[display]
  return listedSource(
    path,
    printed,
    `every subdivision ${noun}${country === undefined ? '' : ` of ${country}`}`,
    () => printed,
    shown,
  )
}

function addressMemberSource(
  form: Form,
  path: string,
  format: ValueFormat | undefined,
  formatter: Formatter,
  shown: Shown,
): SourceAnalysis {
  const segments = pathSegments(path)
  const member = segments.at(-1)
  if (fieldDefinition(form, segments.slice(0, -1).join('.'))?.type !== 'address') return { kind: 'other' }
  if (member === 'country' && format?.country) return countrySource(path, format.country.display, formatter, shown)
  if (member === 'region' && format?.region)
    return regionSource(path, undefined, format.region.display, formatter, shown)
  return { kind: 'other' }
}

/** What one binding path fills a text field with. */
function analyzeSource(
  form: Form,
  { path, qualifier }: PdfBindingPart,
  format: ValueFormat | undefined,
  formatter: Formatter,
  casing: BindingCase,
): SourceAnalysis {
  const field = fieldDefinition(form, path)
  if (!field) {
    if (qualifier !== undefined) return { kind: 'other' }
    const phone = phoneNumberMember(form, path)
    return phone?.type === 'phone'
      ? phoneSource(path, phone.countryCode, format, formatter, false, shownFor(casing, 'phone'))
      : addressMemberSource(form, path, format, formatter, shownFor(casing, 'address'))
  }
  const shown = shownFor(casing, field.type)
  if (qualifier === undefined && field.type === 'country')
    return countrySource(path, format?.country?.display ?? 'code', formatter, shown)
  if (qualifier === undefined && field.type === 'region')
    return regionSource(path, field.country, format?.region?.display ?? 'full', formatter, shown)
  if (qualifier === undefined && field.type === 'date' && format?.date?.pattern !== undefined)
    return dateSource(path, format.date.pattern, formatter, shown)
  if (qualifier !== undefined) {
    // A qualifier on a boolean, choice, or list field tests a value, which fills a checkbox.
    if (!TEXT_TYPES.has(field.type)) return { kind: 'other' }
    const part = splitPartIndex(qualifier)
    if (part === undefined) return { kind: 'other' }
    if (field.type === 'text' && field.mask !== undefined) return maskSource(path, field.mask, false, shown, part)
    return textSource(path, field as FormField & { maxLength?: number }, shown, part)
  }
  const mask = effectiveMask(field, format?.text)
  if (mask !== undefined) return maskSource(path, mask, true, shown)
  if (field.type === 'text' && field.mask !== undefined) return maskSource(path, field.mask, false, shown)
  if (TEXT_TYPES.has(field.type)) return textSource(path, field as FormField & { maxLength?: number }, shown)
  if (field.type === 'number' || field.type === 'money') return amountSource(path, field, format, formatter, shown)
  return choiceSource(path, field, format, formatter, shown)
}

/** The binding's text and each text it can print, or undefined when it is not checked. */
function analyzeBinding(
  form: Form,
  value: BindingValue,
  format: LayerFormat | undefined,
  formatter: Formatter,
): { binding: string; prints: BindingPrint[] } | undefined {
  const parsed = parseBinding(value)
  const effective = mergeFormats(format, parsed.format)
  const localized = formatterFor(formatter, effective)
  const bindingSets = parsed.format?.case !== undefined
  const casing: BindingCase = {
    locale: localized.locale,
    layer: !bindingSets && format?.case === 'upper',
    binding: bindingSets && parsed.format?.case === 'upper',
  }
  const partOrValue = (
    source: PdfBindingPart,
    part: ValuePart | undefined,
    sourceFormat: ValueFormat | undefined,
    sourceFormatter: Formatter,
  ): SourceAnalysis => {
    if (part === undefined) return analyzeSource(form, source, sourceFormat, sourceFormatter, casing)
    return bindingDeclaration(form, source.source)
      ? partSource(form, source.path, part, sourceFormat, sourceFormatter)
      : { kind: 'other' }
  }
  let prints: BindingPrint[]
  if (parsed.template) {
    const { variants } = parsed.template
    if (!variants) return undefined
    const own = casing.binding ? (text: string) => text.toLocaleUpperCase(casing.locale) : unchanged
    prints = variants.map((pieces) => {
      const sources = pieces.flatMap((piece): SourceAnalysis[] => {
        if ('text' in piece) return []
        const source = templateSlotPart(piece.slot.segments)
        if (!source) return [{ kind: 'other' }]
        const slotFormat = mergeFormats(effective, piece.slot.format)
        return [partOrValue(source, piece.slot.part, slotFormat, formatterFor(formatter, slotFormat))]
      })
      return {
        sources,
        template: true,
        text: (values) => {
          let next = 0
          return pieces.map((piece) => ('text' in piece ? own(piece.text) : values[next++])).join('')
        },
      }
    })
  } else {
    prints = [
      {
        sources: parsed.parts.map((source) => partOrValue(source, parsed.part, effective, localized)),
        template: false,
        text: (values) => values.join(''),
      },
    ]
  }
  if (prints.some((print) => print.sources.some((source) => source.kind === 'other'))) return undefined
  return { binding: parsed.path, prints }
}

function describe(layout: FieldLayout): string {
  return `${format(layout.width)} × ${format(layout.height)} pt box`
}

function printedValue(print: BindingPrint<BoundSource>, text: string, kind: ValueKind, adjective?: string): string {
  const { sources } = print
  const length = [...text].length
  const paths = sources.map((source) => displayPath(source.path))
  const shown = length <= SHOWN_LENGTH ? `: "${text}"` : ''
  const chosen = adjective ?? (sources.every((source) => source.exact) ? 'longest' : kind)
  return print.template
    ? `the ${chosen} text the template prints${paths.length > 0 ? ` from ${paths.join(', ')}` : ''} (${length} characters${shown})`
    : `the ${chosen} value ${paths[0]} accepts under ${sources[0]!.basis} (${length} characters${shown})`
}

function fitFailure(
  field: AcroField,
  binding: string,
  print: BindingPrint<BoundSource>,
  layout: FieldLayout,
  text: string,
  kind: ValueKind,
  error: PdfFieldFillError,
  chainCount?: number,
): PdfBindingFitIssue | undefined {
  if (error.reason !== 'overflow' && error.reason !== 'comb-length') return undefined
  const length = [...text].length
  const paths = print.sources.map((source) => displayPath(source.path))
  const what = printedValue(print, text, kind, error.reason === 'comb-length' ? 'longest' : undefined)
  const container = chainCount && chainCount > 1 ? `chain of ${chainCount} boxes` : describe(layout)
  const message =
    error.reason === 'comb-length'
      ? `${what} has more characters than the field's ${error.limit} comb boxes`
      : `${what} does not fit the ${container} at the minimum size of ${format(error.limit ?? MIN_FONT_SIZE)} pt` +
        (kind === 'widest' ? '; a typical value fits, but one made mostly of wide letters such as W does not' : '')
  return {
    field: field.name,
    binding,
    paths,
    severity: kind === 'typical' ? 'error' : 'warning',
    reason: error.reason,
    value: kind,
    ...(error.limit !== undefined && { limit: error.limit }),
    length,
    message,
  }
}

function maxLengthFailure(
  field: AcroField,
  binding: string,
  print: BindingPrint<BoundSource>,
  text: string,
  kind: ValueKind,
  maxLength: number,
  chainCount?: number,
): PdfBindingFitIssue {
  const length = [...text].length
  const owner = chainCount && chainCount > 1 ? `the ${chainCount}-box chain's combined MaxLen` : "the field's MaxLen"
  return {
    field: field.name,
    binding,
    paths: print.sources.map((source) => displayPath(source.path)),
    severity: 'warning',
    reason: 'max-length',
    value: kind,
    limit: maxLength,
    length,
    message: `${printedValue(print, text, kind, 'longest')} has more characters than ${owner} of ${maxLength}; filling draws them all, but a viewer may cut the value when it is edited`,
  }
}

/**
 * Free text with no `maxLength` or pattern: the box's size is not a limit of
 * the data, so a value that does not fit is reported when it is given. Only
 * the field's own `MaxLen`, or its comb boxes, is a limit the data can state.
 */
function freeTextLimit(
  field: AcroField,
  binding: string,
  free: readonly { path: string }[],
  comb: number | undefined,
  maxLength: number | undefined,
  chainCount?: number,
): PdfBindingFitIssue | undefined {
  if (maxLength === undefined || maxLength <= 0) return undefined
  const paths = [...new Set(free.map((source) => displayPath(source.path)))]
  const subject = `${paths.join(', ')} has no maxLength or pattern`
  const owner = chainCount && chainCount > 1 ? `the ${chainCount}-box chain's combined MaxLen` : "the field's MaxLen"
  return comb === undefined
    ? {
        field: field.name,
        binding,
        paths,
        severity: 'warning',
        reason: 'max-length',
        limit: maxLength,
        message: `${subject}, so a value can have more characters than ${owner} of ${maxLength}`,
      }
    : {
        field: field.name,
        binding,
        paths,
        severity: 'warning',
        reason: 'comb-length',
        limit: comb,
        message: `${subject}, so a value can have more characters than the field's ${comb} comb boxes`,
      }
}

/**
 * Check that every value the artifact accepts for a binding to a PDF text
 * field can be filled: that it fits the box at the minimum font size, and
 * that it has no more characters than a comb field has boxes. A number or
 * an amount with nothing bounding its length is a warning. Free text with no
 * `maxLength` or pattern, and text bounded only by a `maxLength` within the
 * `MaxLen` of a box that prints it and is not a comb, is not checked against
 * the box, because the box's size is not a limit of the data; it is a warning
 * only when it can have more characters than the field's `MaxLen` or comb
 * boxes. A PDF without an AcroForm has nothing to check.
 *
 * @throws {PdfFontError} when the layer's font cannot be read.
 * @throws {PdfBindingSyntaxError} when a binding cannot be parsed.
 */
export async function checkPdfBindingFit({
  template,
  model: preloadedModel,
  form,
  bindings,
  layerFont,
  standardFont,
  format,
  formatter = defaultFormatter,
}: CheckPdfBindingFitOptions): Promise<PdfBindingFitIssue[]> {
  const model = preloadedModel ?? (await PdfModel.load(template))
  const acro = acroFields(model)
  if (!acro) return []
  const fonts = PdfFontSet.create(model, {
    layerFont,
    ...(standardFont && { standard: standardFont }),
    fieldFonts: bindingFonts(bindings),
  })
  const byName = new Map(acro.fields.map((field) => [field.name, field]))
  const entries: [string, BindingValue][] = bindings
    ? Object.entries(bindings)
    : Object.entries(form.fields ?? {})
        .filter(([, field]) => field.type !== 'fieldset')
        .map(([name]) => [name, name])

  const targets = entries.flatMap(([name, value]) => {
    const field = byName.get(name)
    if (!field || field.type !== 'text') return []
    const parsed = parseBinding(value)
    const analysis = analyzeBinding(form, value, format, formatter)
    if (!analysis) return []
    let validChain: ChainBox[] | undefined
    if (parsed.continuesIn && parsed.continuesIn.length > 0) {
      const chainFields = [
        field,
        ...parsed.continuesIn
          .map((target) => byName.get(target))
          .filter((item): item is AcroField => item !== undefined),
      ]
      if (chainFields.length !== parsed.continuesIn.length + 1) return []
      try {
        validChain = acroChainBoxes(model, chainFields)
      } catch (error) {
        if (error instanceof PdfFieldFillError) return []
        throw error
      }
    }
    return [{ field, ...(validChain && { validChain }), ...analysis }]
  })
  const limits = pdfLimits(targets)

  const issues: PdfBindingFitIssue[] = []
  for (const { field, validChain, binding, prints } of targets) {
    const layouts = field.widgets
      .map((widget) => widgetLayout(model, field, widget, textDrawing(widget)))
      .filter((layout): layout is NonNullable<typeof layout> => layout !== undefined)
    if (layouts.length === 0) continue
    const comb = validChain ? undefined : fewestCombBoxes(field)

    const sources = prints.flatMap((print) => print.sources)
    const unbounded = sources.filter(
      (source): source is Extract<SourceAnalysis, { kind: 'unbounded' }> => source.kind === 'unbounded',
    )
    if (unbounded.length > 0) {
      const paths = [...new Set(unbounded.map((source) => displayPath(source.path)))]
      issues.push({
        field: field.name,
        binding,
        paths,
        severity: 'warning',
        reason: 'unbounded',
        message: `${paths.join(', ')} has no ${unbounded[0]!.bound} that bounds its length, so a long value can fail to fill the ${validChain ? `chain of ${validChain.length} boxes` : describe(layouts[0]!)}${comb ? ` with ${comb} comb boxes` : ''}`,
      })
      continue
    }
    const free = sources.filter((source): source is Extract<SourceAnalysis, { kind: 'free' }> => source.kind === 'free')
    if (free.length > 0) {
      const issue = validChain
        ? freeTextLimit(field, binding, free, undefined, chainMaxLength(validChain), validChain.length)
        : freeTextLimit(field, binding, free, comb, field.maxLength)
      if (issue) issues.push(issue)
      continue
    }

    const bounded = prints.map((print): BindingPrint<BoundSource> => ({
      ...print,
      sources: print.sources.map((source) => (source as Extract<SourceAnalysis, { kind: 'bounded' }>).source),
    }))
    const failed = (): PdfBindingFitIssue | undefined => {
      for (const print of bounded) {
        if (validChain) {
          const issue = checkChainLayout(fonts, field, validChain, binding, print, limits)
          if (issue) return issue
          continue
        }
        for (const layout of layouts) {
          const issue = checkLayout(fonts, field, binding, print, layout, limits)
          if (issue) return issue
        }
      }
      return undefined
    }
    const issue = failed()
    if (issue) issues.push(issue)
  }
  return issues
}

/** A list row's path as its definition's: `dependents[2].familyName` and `dependents.2.familyName` as `dependents.[].familyName`. */
const definitionKey = (path: string) =>
  pathSegments(path)
    .map((segment) => (/^\d+$/.test(segment) ? '[]' : segment))
    .join('.')

function fewestCombBoxes(field: AcroField): number | undefined {
  const combs = field.widgets.flatMap((widget) => textDrawing(widget).comb ?? [])
  return combs.length > 0 ? Math.min(...combs) : undefined
}

/** The one value a binding prints alone, with no template text around it. */
function soleSource<S>(print: BindingPrint<S>): S | undefined {
  return !print.template && print.sources.length === 1 ? print.sources[0] : undefined
}

/**
 * For each field definition, the largest `MaxLen` of a box that is not a comb
 * and prints it alone: a list field takes the boxes of all its rows.
 */
function pdfLimits(
  targets: readonly { field: AcroField; validChain?: readonly ChainBox[]; prints: BindingPrint[] }[],
): Map<string, number> {
  const limits = new Map<string, number>()
  for (const { field, validChain, prints } of targets) {
    const own = validChain ? chainMaxLength(validChain) : field.maxLength
    if (own === undefined || own <= 0 || (!validChain && fewestCombBoxes(field) !== undefined) || prints.length !== 1)
      continue
    const source = soleSource(prints[0]!)
    if (source?.kind !== 'bounded' || source.source.maxLength === undefined) continue
    const key = definitionKey(source.source.path)
    limits.set(key, Math.max(limits.get(key) ?? 0, own))
  }
  return limits
}

/**
 * True when the value's only limit is a `maxLength` the PDF itself gives: it
 * is within the `MaxLen` of this box, or of a box that prints the same field
 * (another row of a list). That is the PDF's limit, not the box's size, so
 * the box fit is not checked, as for free text: a given value that does not
 * fit is reported when it is given. A `maxLength` above this box's own
 * `MaxLen` is a `max-length` warning.
 */
function boundByMaxLen(
  field: AcroField,
  print: BindingPrint<BoundSource>,
  layout: FieldLayout,
  limits: ReadonlyMap<string, number>,
): boolean {
  const source = soleSource(print)
  if (source?.maxLength === undefined || layout.comb !== undefined) return false
  if (field.maxLength !== undefined && field.maxLength > 0) return true
  return source.maxLength <= (limits.get(definitionKey(source.path)) ?? 0)
}

function checkLayout(
  fonts: PdfFontSet,
  field: AcroField,
  binding: string,
  print: BindingPrint<BoundSource>,
  layout: FieldLayout & { appearance: { fontName?: string } },
  limits: ReadonlyMap<string, number>,
): PdfBindingFitIssue | undefined {
  const { sources } = print
  let chosen: MeasuringFont
  try {
    const probe = print.text(sources.map((source) => source.probe))
    chosen = fonts.select(field.name, probe)
  } catch (error) {
    // Characters no font can draw are a font question, not a fit question.
    if (error instanceof PdfFieldFillError) return undefined
    throw error
  }
  const exact = sources.every((source) => source.exact)
  const ownLimit = boundByMaxLen(field, print, layout, limits)
  const checks: { kind: ValueKind; text: string }[] = [
    { kind: 'typical', text: printedText(print, (source) => source.value(chosen, 'typical')) },
    ...(exact
      ? []
      : [{ kind: 'widest' as const, text: printedText(print, (source) => source.value(chosen, 'widest')) }]),
  ]
  if (sources.some((source) => source.longest)) {
    checks.push({
      kind: exact ? 'typical' : 'widest',
      text: printedText(print, (source) => source.longest?.(chosen) ?? source.value(chosen, 'widest')),
    })
  }
  for (const { kind, text } of ownLimit ? [] : checks) {
    try {
      const font = fonts.select(field.name, drawnText(field, text).text)
      layoutFieldText(layout, font.text, font)
    } catch (error) {
      if (!(error instanceof PdfFieldFillError)) throw error
      return fitFailure(field, binding, print, layout, text, kind, error)
    }
  }
  const maxLength = field.maxLength
  if (layout.comb !== undefined || maxLength === undefined || maxLength <= 0) return undefined
  const longest = checks.reduce(
    (best, check) => ([...check.text].length > [...best.text].length ? check : best),
    checks[0]!,
  )
  return [...longest.text].length > maxLength
    ? maxLengthFailure(field, binding, print, longest.text, longest.kind, maxLength)
    : undefined
}

function checkChainLayout(
  fonts: PdfFontSet,
  field: AcroField,
  boxes: readonly ChainBox[],
  binding: string,
  print: BindingPrint<BoundSource>,
  limits: ReadonlyMap<string, number>,
): PdfBindingFitIssue | undefined {
  const { sources } = print
  const primaryLayout = boxes[0]!.layout
  let chosen: MeasuringFont
  try {
    const probe = print.text(sources.map((source) => source.probe))
    chosen = fonts.select(field.name, probe)
  } catch (error) {
    if (error instanceof PdfFieldFillError) return undefined
    throw error
  }
  const exact = sources.every((source) => source.exact)
  const totalMaxLength = chainMaxLength(boxes)
  const sole = soleSource(print)
  const ownLimit =
    sole?.maxLength !== undefined &&
    (totalMaxLength !== undefined || sole.maxLength <= (limits.get(definitionKey(sole.path)) ?? 0))
  const checks: { kind: ValueKind; text: string }[] = [
    { kind: 'typical', text: printedText(print, (source) => source.value(chosen, 'typical')) },
    ...(exact
      ? []
      : [{ kind: 'widest' as const, text: printedText(print, (source) => source.value(chosen, 'widest')) }]),
  ]
  if (sources.some((source) => source.longest)) {
    checks.push({
      kind: exact ? 'typical' : 'widest',
      text: printedText(print, (source) => source.longest?.(chosen) ?? source.value(chosen, 'widest')),
    })
  }
  for (const { kind, text } of ownLimit ? [] : checks) {
    try {
      const font = fonts.select(field.name, text)
      chainPlacement(boxes, text, font, (raw) => drawableText(raw, (ch) => font.covers(ch)))
    } catch (error) {
      if (!(error instanceof PdfFieldFillError)) throw error
      return fitFailure(field, binding, print, primaryLayout, text, kind, error, boxes.length)
    }
  }
  if (totalMaxLength === undefined || totalMaxLength <= 0) return undefined
  const longest = checks.reduce(
    (best, check) => ([...check.text].length > [...best.text].length ? check : best),
    checks[0]!,
  )
  return [...longest.text].length > totalMaxLength
    ? maxLengthFailure(field, binding, print, longest.text, longest.kind, totalMaxLength, boxes.length)
    : undefined
}
