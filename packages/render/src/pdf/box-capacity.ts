import type { Form } from '@asterdoc/types'
import { TYPICAL_TEXT } from './binding-fit'
import { chainMaxLength, profileChainBoxes } from './chain-boxes'
import { drawableText } from './drawable-text'
import { measureRuns } from './drawing-fonts'
import {
  boxLines,
  chainPlacement,
  fieldTextSize,
  fitsAtSize,
  fitsChainAtSize,
  PdfFieldFillError,
  sizeFloor,
  type FieldLayout,
} from './field-appearance'
import type { FieldProfile, PdfPrintProfile } from './print-profile'
import { parseBindings, renderDataPath, type PdfBindingPart } from '../layer-bindings'
import { pathSegments } from '../path'
import { formValueResolver, type DeclaredValue } from '../template/values'

/**
 * How much usual text one PDF text box prints: the characters of
 * {@link TYPICAL_TEXT} that fit at the box's own font size and at the
 * minimum size, measured with the code filling draws with. A longer value
 * shrinks below the box's own size; one longer than `charactersAtMinimum`
 * does not fit, and a render refuses it.
 */
export interface PdfBoxCapacity {
  /** Fully qualified name of the AcroForm text field. */
  field: string
  /** Every data path the box prints, as fill data holds it without the `fields` root: `name`, `children[0].name`, `parties.buyer.lastName`. */
  paths: string[]
  /** The paths among `paths` that hold free text: the values whose length the filler chooses. */
  text: string[]
  /** True when a template binding prints the box: its own text and every value of `paths` share it. */
  template: boolean
  /** The size in points a short value draws at: the box's declared size, or the size automatic sizing gives it. */
  size: number
  /** Characters of usual text that print at `size`. */
  characters: number
  /** The smallest size in points that is easy to read in this box: 8, or the size a short value draws at when that is smaller. */
  readableSize: number
  /** Characters of usual text that print at `readableSize` or larger. */
  charactersReadable: number
  /** The size in points a value shrinks to before it does not fit. */
  minimumSize: number
  /** Characters of usual text that print at `minimumSize`. */
  charactersAtMinimum: number
  /** For a multi-line box or continuation chain, the total lines held at `size`. */
  lines?: number
  /** The field's `MaxLen`, which caps both counts. */
  maxLength?: number
  /** The field's comb boxes: it prints one character in each. */
  comb?: number
}

const CEILING = 20000
const READABLE_SIZE = 8
const TEXT_TYPES = new Set(['text', 'email', 'uri'])
const MEMBER_OWNERS = new Set(['address', 'person', 'organization', 'party', 'identification'])

function typical(length: number): string {
  return TYPICAL_TEXT.repeat(Math.ceil(length / TYPICAL_TEXT.length)).slice(0, length)
}

function largest(fits: (length: number) => boolean, known = 0): number {
  if (known < 1 && !fits(1)) return 0
  let low = Math.max(known, 1)
  let high = low * 2
  while (high <= CEILING && fits(high)) {
    low = high
    high *= 2
  }
  high = Math.min(high, CEILING + 1)
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2)
    if (fits(middle)) low = middle
    else high = middle
  }
  return low
}

function isFreeText(declared: DeclaredValue | undefined): boolean {
  if (declared?.source === 'field') {
    const field = declared.field as { type: string; mask?: string; pattern?: string }
    return TEXT_TYPES.has(field.type) && field.mask === undefined && field.pattern === undefined
  }
  return declared?.source === 'member' && declared.kind === 'text' && MEMBER_OWNERS.has(declared.owner.kind)
}

function sizeAt(layout: FieldLayout, text: string, font: Parameters<typeof fieldTextSize>[2]): number | undefined {
  try {
    return fieldTextSize(layout, text, font)
  } catch (error) {
    if (error instanceof PdfFieldFillError) return undefined
    throw error
  }
}

const tenths = (value: number) => Math.round(value * 10) / 10

function layoutCapacity(
  profile: PdfPrintProfile,
  field: FieldProfile,
  layout: FieldLayout,
): Omit<PdfBoxCapacity, 'field' | 'paths' | 'text' | 'template'> | undefined {
  const font = measureRuns(field.name, TYPICAL_TEXT, profile.faces)
  const size = sizeAt(layout, typical(1), font)
  if (size === undefined) return undefined
  const minimumSize = sizeFloor(layout)
  if (layout.comb !== undefined && layout.comb > 0 && !layout.multiline) {
    return {
      size: tenths(size),
      characters: layout.comb,
      readableSize: tenths(Math.max(minimumSize, Math.min(READABLE_SIZE, size))),
      charactersReadable: layout.comb,
      minimumSize,
      charactersAtMinimum: layout.comb,
      comb: layout.comb,
    }
  }
  const cap = field.maxLength ?? Number.POSITIVE_INFINITY
  const atSize = largest((length) => fitsAtSize(layout, typical(length), font, size))
  const readableSize = Math.max(minimumSize, Math.min(READABLE_SIZE, size))
  const atReadable = largest((length) => fitsAtSize(layout, typical(length), font, readableSize), atSize)
  const atMinimum = largest((length) => fitsAtSize(layout, typical(length), font, minimumSize), atReadable)
  return {
    size: tenths(size),
    characters: Math.min(atSize, cap),
    readableSize: tenths(readableSize),
    charactersReadable: Math.min(atReadable, cap),
    minimumSize,
    charactersAtMinimum: Math.min(atMinimum, cap),
    ...(layout.multiline && { lines: boxLines(layout, font, size) }),
    ...(field.maxLength !== undefined && { maxLength: field.maxLength }),
  }
}

function boxCapacity(
  profile: PdfPrintProfile,
  name: string,
): Omit<PdfBoxCapacity, 'field' | 'paths' | 'text' | 'template'> | undefined {
  const field = profile.fields.get(name)
  if (!field || field.type !== 'text') return undefined
  const found = field.textLayouts.flatMap((layout) => layoutCapacity(profile, field, layout) ?? [])
  return found.reduce<(typeof found)[number] | undefined>(
    (least, capacity) =>
      least === undefined || capacity.charactersAtMinimum < least.charactersAtMinimum ? capacity : least,
    undefined,
  )
}

function chainCapacity(
  profile: PdfPrintProfile,
  names: readonly string[],
): Omit<PdfBoxCapacity, 'field' | 'paths' | 'text' | 'template'> | undefined {
  const fields = names.map((name) => profile.fields.get(name))
  if (fields.some((entry) => !entry)) return undefined
  let boxes
  try {
    boxes = profileChainBoxes(fields as FieldProfile[])
  } catch (error) {
    if (error instanceof PdfFieldFillError) return undefined
    throw error
  }
  const primary = fields[0]!
  const font = measureRuns(primary.name, TYPICAL_TEXT, profile.faces)
  const toDrawable = (raw: string) => drawableText(raw, (ch) => font.covers(ch))
  let size: number
  try {
    size = chainPlacement(boxes, typical(1), font, toDrawable).size
  } catch (error) {
    if (error instanceof PdfFieldFillError) return undefined
    throw error
  }
  const minimumSize = Math.min(...boxes.map((box) => sizeFloor(box.layout)))
  const readableSize = Math.max(minimumSize, Math.min(READABLE_SIZE, size))
  const atSize = largest((length) => fitsChainAtSize(boxes, typical(length), font, size, toDrawable))
  const atReadable = largest(
    (length) => fitsChainAtSize(boxes, typical(length), font, readableSize, toDrawable),
    atSize,
  )
  const atMinimum = largest(
    (length) => fitsChainAtSize(boxes, typical(length), font, minimumSize, toDrawable),
    atReadable,
  )
  const lines = boxes.reduce((sum, box) => sum + boxLines(box.layout, font, size), 0)
  const totalMaxLength = chainMaxLength(boxes)
  return {
    size: tenths(size),
    characters: atSize,
    readableSize: tenths(readableSize),
    charactersReadable: atReadable,
    minimumSize,
    charactersAtMinimum: atMinimum,
    lines,
    ...(totalMaxLength !== undefined && { maxLength: totalMaxLength }),
  }
}

interface BoxBinding {
  field: string
  continuesIn?: readonly string[]
  parts: PdfBindingPart[]
  template: boolean
}

function boxBindings(profile: PdfPrintProfile): BoxBinding[] {
  if (!profile.bindings) {
    return Object.entries(profile.form.fields ?? {})
      .filter(([, field]) => field.type !== 'fieldset')
      .map(([name]) => ({ field: name, parts: [{ source: name, path: name }], template: false }))
  }
  return parseBindings(profile.bindings).flatMap((binding): BoxBinding[] =>
    binding.part !== undefined || binding.parts.some((part) => part.qualifier !== undefined)
      ? []
      : [
          {
            field: binding.field,
            ...(binding.continuesIn !== undefined && { continuesIn: binding.continuesIn }),
            parts: binding.parts,
            template: binding.template !== undefined,
          },
        ],
  )
}

function declaredAt(form: Form, part: PdfBindingPart): DeclaredValue | undefined {
  return formValueResolver(form).describe(pathSegments(renderDataPath({ fields: {} }, part.source)))
}

const capacities = new WeakMap<PdfPrintProfile, PdfBoxCapacity[]>()

/**
 * How much usual text each PDF text box of a layer prints, for the boxes that
 * print free text: a text, email or uri field with no mask or pattern, or a
 * text member of an address, person, organization, party or identification.
 * A box that prints a part of a value, one split part, or an option test is
 * left out. A template binding gives one entry for the box, with every path
 * it prints. It reads no file: the print profile holds the boxes and fonts.
 */
export function pdfBoxCapacities(profile: PdfPrintProfile): PdfBoxCapacity[] {
  const known = capacities.get(profile)
  if (known) return known
  const found = boxBindings(profile).flatMap((binding): PdfBoxCapacity[] => {
    const text = binding.parts.filter((part) => isFreeText(declaredAt(profile.form, part))).map((part) => part.path)
    if (text.length === 0) return []
    const capacity =
      binding.continuesIn && binding.continuesIn.length > 0
        ? chainCapacity(profile, [binding.field, ...binding.continuesIn])
        : boxCapacity(profile, binding.field)
    if (!capacity) return []
    return [
      {
        field: binding.field,
        paths: [...new Set(binding.parts.map((part) => part.path))],
        text: [...new Set(text)],
        template: binding.template,
        ...capacity,
      },
    ]
  })
  capacities.set(profile, found)
  return found
}
