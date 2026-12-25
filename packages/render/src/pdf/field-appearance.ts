import type { FontMetrics } from './standard-font'

/** Why a value could not be written to its PDF form field, or drawn in it or in an overlay. */
export type PdfFieldFillReason = 'overflow' | 'comb-length' | 'missing-glyph' | 'unsupported-script' | 'unknown-option'

/** What a {@link PdfFieldFillError} reports beyond the field and the reason. */
export interface PdfFieldFillDetail {
  /** For `overflow`, the minimum font size in points; for `comb-length`, the number of comb boxes. */
  limit?: number
  /** For `missing-glyph`, the character no available font can draw. */
  character?: string
  /** For `unsupported-script`, the script that needs glyph shaping. */
  script?: string
  /** For `unknown-option`, the values the field can hold: the states of its buttons, or the values of its options. */
  options?: readonly string[]
  /** The artifact paths the field prints, as fill data names them, such as `fields.fullName`. */
  paths?: readonly string[]
}

/**
 * Thrown when a value cannot be written to a PDF form field, or cannot be drawn
 * faithfully in it or in a text overlay, naming the field, the artifact paths
 * it prints, and why.
 */
export class PdfFieldFillError extends Error {
  /** Fully qualified name of the PDF form field, or the overlay that failed. */
  readonly field: string
  readonly reason: PdfFieldFillReason
  readonly limit?: number
  readonly character?: string
  readonly script?: string
  /** For `unknown-option`, the values the field can hold. */
  readonly options?: readonly string[]
  /**
   * The artifact paths whose values the field prints, as fill data names
   * them: `fields.fullName`, `parties.client.lastName`. A template binding
   * gives each path its template reads. Absent when the text was not read
   * from artifact data, as for an overlay with fixed text.
   */
  readonly paths?: readonly string[]
  private readonly problem: string
  private readonly redactedProblem: string

  constructor(
    field: string,
    reason: PdfFieldFillReason,
    detail: PdfFieldFillDetail,
    message: string,
    redactedMessage = message,
  ) {
    const paths = detail.paths && detail.paths.length > 0 ? [...new Set(detail.paths)] : undefined
    super(`Cannot fill PDF field "${field}"${paths ? ` with ${paths.join(', ')}` : ''}: ${message}`)
    this.name = 'PdfFieldFillError'
    this.field = field
    this.reason = reason
    this.problem = message
    this.redactedProblem = redactedMessage
    if (detail.limit !== undefined) this.limit = detail.limit
    if (detail.character !== undefined) this.character = detail.character
    if (detail.script !== undefined) this.script = detail.script
    if (detail.options !== undefined) this.options = detail.options
    if (paths) this.paths = paths
  }

  /**
   * The same failure, naming the artifact paths the field prints, so that
   * whoever wrote the data can find the value that was refused.
   */
  withPaths(paths: readonly string[]): PdfFieldFillError {
    return this.copy(paths, this.problem)
  }

  /** The same failure without the refused value in its message, for a value that is sensitive. */
  withoutValue(): PdfFieldFillError {
    return this.copy(this.paths ?? [], this.redactedProblem)
  }

  private copy(paths: readonly string[], problem: string): PdfFieldFillError {
    const { limit, character, script, options } = this
    return new PdfFieldFillError(
      this.field,
      this.reason,
      {
        ...(limit !== undefined && { limit }),
        ...(character !== undefined && { character }),
        ...(script !== undefined && { script }),
        ...(options !== undefined && { options }),
        paths,
      },
      problem,
      this.redactedProblem,
    )
  }
}

/** Fonts that draw a value: their metrics, and the operators that show text in them. */
export interface DrawingFont extends FontMetrics {
  /**
   * The `Tf` and `Tj` operators that show `text` at `size`, a PDF number,
   * each run of characters in its own font. `names` gives the resource name a
   * font has where it differs from its own.
   */
  show(text: string, size: string, names?: ReadonlyMap<string, string>): string
}

/** Smallest size a value shrinks to before filling fails with an overflow error. */
export const MIN_FONT_SIZE = 6

/** Largest size automatic sizing chooses for a multiline field. */
const AUTO_MULTILINE_MAX = 12
const LINE_SPACING = 1.15
const SHRINK_STEP = 0.5

/** The parts of a field's default appearance (`/DA`) that filling honors. */
export interface DefaultAppearance {
  /** The font resource the field names, when it names one. */
  fontName?: string
  /** Declared font size; 0 means automatic sizing. */
  size: number
  /** The color operator and its operands, such as `0 g` or `0 0 0.5 rg`. */
  color: string
}

/** Read the font size and color from a default appearance string. */
export function parseDefaultAppearance(value: string | undefined): DefaultAppearance {
  const tokens = (value ?? '').trim().split(/\s+/).filter(Boolean)
  let size = 0
  let fontName: string | undefined
  let color = '0 g'
  const operands = { g: 1, rg: 3, k: 4 } as const
  tokens.forEach((token, index) => {
    if (token === 'Tf') {
      const declared = Number(tokens[index - 1])
      size = Number.isFinite(declared) && declared > 0 ? declared : 0
      const name = tokens[index - 2]
      if (name?.startsWith('/')) fontName = name.slice(1)
    } else if (token in operands) {
      const count = operands[token as keyof typeof operands]
      const values = tokens.slice(index - count, index)
      if (values.length === count && values.every((item) => Number.isFinite(Number(item)))) {
        color = `${values.join(' ')} ${token}`
      }
    }
  })
  return { size, color, ...(fontName && { fontName }) }
}

/** Where and how a field draws its value. */
export interface FieldLayout {
  /** Fully qualified field name, used in errors. */
  field: string
  width: number
  height: number
  appearance: DefaultAppearance
  /** Quadding: 0 left, 1 centered, 2 right. */
  alignment: number
  /** How far the box's border reaches in from each edge, in points; the text stays inside it. */
  inset?: number
  /** Number of comb boxes, when the field is a comb field. */
  comb?: number
  multiline: boolean
}

const paddingX = (layout: FieldLayout) => Math.max(2, (layout.inset ?? 0) + 1)
const clearanceX = (layout: FieldLayout) => Math.max(1, (layout.inset ?? 0) + 0.5)
const paddingY = (layout: FieldLayout) => Math.max(1, layout.inset ?? 0)

/** Whether a box has any space for text inside its border and padding. */
export function hasTextArea(layout: FieldLayout): boolean {
  return layout.width > 2 * paddingX(layout) && layout.height > 2 * paddingY(layout)
}

const format = (value: number) => String(Number(value.toFixed(3)))

function show(font: DrawingFont, size: number, x: number, y: number, text: string): string {
  return `1 0 0 1 ${format(x)} ${format(y)} Tm\n${font.show(text, format(size))}`
}

function alignedX(layout: FieldLayout, lineWidth: number): number {
  const centered = (layout.width - lineWidth) / 2
  if (layout.alignment === 1) return centered
  const side = Math.min(paddingX(layout), centered)
  return layout.alignment === 2 ? layout.width - side - lineWidth : side
}

/** Baseline that centers one line of glyphs vertically in the field. */
function centeredBaseline(layout: FieldLayout, font: FontMetrics, size: number): number {
  const glyphHeight = ((font.ascent - font.descent) / 1000) * size
  return (layout.height - glyphHeight) / 2 - (font.descent / 1000) * size
}

function overflow(layout: FieldLayout, floor: number): never {
  throw new PdfFieldFillError(
    layout.field,
    'overflow',
    { limit: floor },
    `the value does not fit at the minimum size of ${format(floor)} pt`,
  )
}

/** Wrap text into lines no wider than `width` at `size`, breaking words only when one alone is too wide. */
function wrap(text: string, font: FontMetrics, size: number, width: number): string[] {
  const measure = (value: string) => (font.width(value) / 1000) * size
  const lines: string[] = []
  for (const paragraph of text.split(/\r\n|\r|\n/)) {
    let line = ''
    for (const word of paragraph.split(' ')) {
      const candidate = line ? `${line} ${word}` : word
      if (measure(candidate) <= width) {
        line = candidate
        continue
      }
      if (line) lines.push(line)
      let rest = word
      while (measure(rest) > width && [...rest].length > 1) {
        const characters = [...rest]
        let count = 1
        while (count < characters.length && measure(characters.slice(0, count + 1).join('')) <= width) count++
        lines.push(characters.slice(0, count).join(''))
        rest = characters.slice(count).join('')
      }
      line = rest
    }
    lines.push(line)
  }
  return lines
}

/** The smallest size a value may shrink to: the minimum, or the declared size when that is already smaller. */
export const sizeFloor = (layout: FieldLayout) =>
  layout.appearance.size ? Math.min(MIN_FONT_SIZE, layout.appearance.size) : MIN_FONT_SIZE

/**
 * The size for one line of glyphs: the declared size (or, when automatic, the
 * field height) reduced until a run `unitWidth` em wide fits `width`.
 */
function oneLineSize(layout: FieldLayout, font: FontMetrics, unitWidth: number, width: number): number {
  const heightFit = (layout.height - 2 * paddingY(layout)) / ((font.ascent - font.descent) / 1000)
  const widthFit = unitWidth > 0 ? width / unitWidth : Number.POSITIVE_INFINITY
  const size = Math.min(layout.appearance.size || Number.POSITIVE_INFINITY, heightFit, widthFit)
  const floor = sizeFloor(layout)
  if (size < floor) overflow(layout, floor)
  return size
}

/**
 * How many lines a multi-line box holds at `size`: the lines whose glyphs,
 * with the line spacing between them, fit the box's height. One for a
 * single-line box.
 */
export function boxLines(layout: FieldLayout, font: FontMetrics, size: number): number {
  if (!layout.multiline) return 1
  const glyphHeight = ((font.ascent - font.descent) / 1000) * size
  let lines = 0
  while (2 * paddingY(layout) + glyphHeight + lines * LINE_SPACING * size <= layout.height) lines++
  return lines
}

/** Where a value goes in its box: the size it draws at, and its lines. */
interface Placement {
  size: number
  lines: string[]
}

function combPlacement(layout: FieldLayout, boxes: number, text: string, font: FontMetrics): Placement {
  const characters = [...text]
  if (characters.length > boxes) {
    throw new PdfFieldFillError(
      layout.field,
      'comb-length',
      { limit: boxes },
      `the field has ${boxes} comb boxes, but the value has ${characters.length} characters`,
    )
  }
  const widest = Math.max(0, ...characters.map((character) => font.width(character) / 1000))
  return { size: oneLineSize(layout, font, widest, layout.width / boxes), lines: [text] }
}

/** The lines a multi-line box draws `text` in at `size`, or undefined when they do not fit it. */
function linesAt(layout: FieldLayout, text: string, font: FontMetrics, size: number): string[] | undefined {
  const available = layout.width - 2 * paddingX(layout)
  const lines = wrap(text, font, size, available)
  const fits =
    lines.every((line) => (font.width(line) / 1000) * size <= available) && lines.length <= boxLines(layout, font, size)
  return fits ? lines : undefined
}

function multilinePlacement(layout: FieldLayout, text: string, font: FontMetrics): Placement {
  const floor = sizeFloor(layout)
  const start = layout.appearance.size || AUTO_MULTILINE_MAX
  const candidates: number[] = []
  for (let size = start; size > floor; size -= SHRINK_STEP) candidates.push(size)
  candidates.push(floor)
  for (const size of candidates) {
    const lines = linesAt(layout, text, font, size)
    if (lines) return { size, lines }
  }
  return overflow(layout, floor)
}

function placement(layout: FieldLayout, text: string, font: FontMetrics): Placement {
  if (layout.comb !== undefined && layout.comb > 0 && !layout.multiline)
    return combPlacement(layout, layout.comb, text, font)
  if (layout.multiline) return multilinePlacement(layout, text, font)
  const line = text.replace(/\r\n|\r|\n/g, ' ')
  return {
    size: oneLineSize(layout, font, font.width(line) / 1000, layout.width - 2 * clearanceX(layout)),
    lines: [line],
  }
}

/**
 * The font size a value draws at in a field's box, as filling chooses it: the
 * declared size, or automatic sizing, shrunk until the value fits.
 *
 * @throws {PdfFieldFillError} when the value cannot fit at the minimum size,
 * or has more characters than a comb field has boxes.
 */
export function fieldTextSize(layout: FieldLayout, text: string, font: FontMetrics): number {
  return placement(layout, text, font).size
}

/**
 * Whether a value draws in a field's box at `size`: in a multi-line box, its
 * lines at that size fit the box; in any other box, filling draws it at that
 * size or larger.
 */
export function fitsAtSize(layout: FieldLayout, text: string, font: FontMetrics, size: number): boolean {
  if (layout.multiline) return linesAt(layout, text, font, size) !== undefined
  try {
    return placement(layout, text, font).size >= size
  } catch (error) {
    if (error instanceof PdfFieldFillError) return false
    throw error
  }
}

function drawCombed(layout: FieldLayout, boxes: number, { size, lines }: Placement, font: DrawingFont): string {
  const characters = [...lines[0]!]
  const cell = layout.width / boxes
  const unused = boxes - characters.length
  const first = layout.alignment === 1 ? Math.floor(unused / 2) : layout.alignment === 2 ? unused : 0
  const baseline = centeredBaseline(layout, font, size)
  return characters
    .map((character, index) => {
      const width = (font.width(character) / 1000) * size
      const x = (first + index) * cell + (cell - width) / 2
      return show(font, size, x, baseline, character)
    })
    .join('\n')
}

function drawLines(layout: FieldLayout, { size, lines }: Placement, font: DrawingFont): string {
  const firstBaseline = layout.height - paddingY(layout) - (font.ascent / 1000) * size
  return lines
    .map((line, index) =>
      show(
        font,
        size,
        alignedX(layout, (font.width(line) / 1000) * size),
        firstBaseline - index * LINE_SPACING * size,
        line,
      ),
    )
    .join('\n')
}

/**
 * Lay out a value inside a field's box and return the text operators that draw
 * it, honoring the field's declared size or automatic sizing, alignment, comb
 * boxes, and multiline wrapping. A value that cannot fit at the minimum size,
 * or that has more characters than a comb field has boxes, fails naming the field.
 */
export function layoutFieldText(layout: FieldLayout, text: string, font: DrawingFont): string {
  const placed = placement(layout, text, font)
  if (layout.comb !== undefined && layout.comb > 0 && !layout.multiline)
    return drawCombed(layout, layout.comb, placed, font)
  if (layout.multiline) return drawLines(layout, placed, font)
  const [line] = placed.lines
  const width = (font.width(line!) / 1000) * placed.size
  return show(font, placed.size, alignedX(layout, width), centeredBaseline(layout, font, placed.size), line!)
}
