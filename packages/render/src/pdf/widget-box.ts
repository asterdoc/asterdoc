import type { AcroField, AcroWidget, TextDrawing } from './acroform'
import { parseDefaultAppearance, type DefaultAppearance, type FieldLayout } from './field-appearance'
import { rectangle } from './rectangle'
import { isName, type PdfDict, type PdfModel, type PdfValue } from './syntax'

type BorderStyle = 'S' | 'D' | 'B' | 'I' | 'U'

export interface WidgetBox {
  width: number
  height: number
  rotation: number
  background?: number[]
  border?: { color: number[]; width: number; style: BorderStyle; dash: number[] }
  caption?: string
}

const BORDER_STYLES: ReadonlySet<string> = new Set(['S', 'D', 'B', 'I', 'U'])
const DEFAULT_DASH = [3]
const COLOR_OPERATORS = new Map([
  [1, ['g', 'G']],
  [3, ['rg', 'RG']],
  [4, ['k', 'K']],
] as const)

const isNumber = (value: PdfValue | undefined): value is number => typeof value === 'number'

function numbers(model: PdfModel, value: PdfValue | undefined): number[] | undefined {
  const resolved = model.resolve(value)
  if (!Array.isArray(resolved)) return undefined
  const items = resolved.map((item) => model.resolve(item))
  return items.every(isNumber) ? items : undefined
}

function color(model: PdfModel, value: PdfValue | undefined): number[] | undefined {
  const components = numbers(model, value)
  return components && COLOR_OPERATORS.has(components.length as 1 | 3 | 4) ? components : undefined
}

function dashes(model: PdfModel, value: PdfValue | undefined): number[] {
  const lengths = numbers(model, value)
  return lengths?.every((length) => length >= 0) && lengths.some((length) => length > 0) ? lengths : DEFAULT_DASH
}

function borderSettings(model: PdfModel, widget: PdfDict): { width: number; style: BorderStyle; dash: number[] } {
  const style = model.dict(widget.entries.get('BS'))
  if (style) {
    const width = model.resolve(style.entries.get('W'))
    const name = model.resolve(style.entries.get('S'))
    return {
      width: isNumber(width) ? width : 1,
      style: isName(name) && BORDER_STYLES.has(name.value) ? (name.value as BorderStyle) : 'S',
      dash: dashes(model, style.entries.get('D')),
    }
  }
  const legacy = model.resolve(widget.entries.get('Border'))
  if (!Array.isArray(legacy)) return { width: 1, style: 'S', dash: DEFAULT_DASH }
  const width = model.resolve(legacy[2])
  const dashed = numbers(model, legacy[3])?.some((length) => length > 0) === true
  return { width: isNumber(width) ? width : 1, style: dashed ? 'D' : 'S', dash: dashes(model, legacy[3]) }
}

export function widgetBox(model: PdfModel, widget: AcroWidget): WidgetBox | undefined {
  const corners = rectangle(model, widget.dict.entries.get('Rect'))
  if (!corners) return undefined
  const [left, bottom, right, top] = corners
  const characteristics = model.dict(widget.dict.entries.get('MK'))
  const turn = model.resolve(characteristics?.entries.get('R'))
  const rotation = isNumber(turn) && turn % 90 === 0 ? ((turn % 360) + 360) % 360 : 0
  const sideways = rotation === 90 || rotation === 270
  const across = Math.max(1, right - left)
  const up = Math.max(1, top - bottom)
  const width = sideways ? up : across
  const height = sideways ? across : up
  const background = color(model, characteristics?.entries.get('BG'))
  const borderColor = color(model, characteristics?.entries.get('BC'))
  const settings = borderSettings(model, widget.dict)
  const caption = model.resolve(characteristics?.entries.get('CA'))
  return {
    width,
    height,
    rotation,
    ...(background && { background }),
    ...(borderColor &&
      settings.width > 0 && {
        border: { ...settings, color: borderColor, width: Math.min(settings.width, width / 2, height / 2) },
      }),
    ...(typeof caption === 'string' && caption !== '' && { caption }),
  }
}

export function borderInset({ border }: WidgetBox): number {
  if (!border) return 0
  return border.style === 'B' || border.style === 'I' ? 2 * border.width : border.width
}

const format = (value: number) => String(Number(value.toFixed(3)))
const operands = (...values: number[]) => values.map(format).join(' ')
const paint = (components: readonly number[], use: 'fill' | 'stroke') =>
  `${operands(...components)} ${COLOR_OPERATORS.get(components.length as 1 | 3 | 4)![use === 'fill' ? 0 : 1]}`

function shading({ width, height, background }: WidgetBox, border: NonNullable<WidgetBox['border']>): string[] {
  const outer = border.width
  const inner = 2 * border.width
  const topLeft = [outer, outer, outer, height - outer, width - outer, height - outer]
  const topLeftInner = [width - inner, height - inner, inner, height - inner, inner, inner]
  const bottomRight = [width - outer, height - outer, width - outer, outer, outer, outer]
  const bottomRightInner = [inner, inner, width - inner, inner, width - inner, height - inner]
  const polygon = (points: number[]) =>
    points.flatMap((_, index) =>
      index % 2 === 0 ? [`${operands(points[index]!, points[index + 1]!)} ${index === 0 ? 'm' : 'l'}`] : [],
    )
  const shadow = background && background.length !== 4 ? background.map((component) => component * 0.75) : [0.5]
  const [light, dark] = border.style === 'B' ? [[1], shadow] : [[0.5], [0.75]]
  return [
    paint(light!, 'fill'),
    ...polygon([...topLeft, ...topLeftInner]),
    'f',
    paint(dark!, 'fill'),
    ...polygon([...bottomRight, ...bottomRightInner]),
    'f',
  ]
}

export function boxOperators(box: WidgetBox, comb?: number): string {
  const { width, height, background, border } = box
  const lines: string[] = []
  if (background) lines.push(paint(background, 'fill'), `0 0 ${operands(width, height)} re f`)
  if (border) {
    if (border.style === 'B' || border.style === 'I') lines.push(...shading(box, border))
    lines.push(paint(border.color, 'stroke'), `${format(border.width)} w`)
    if (border.style === 'D') lines.push(`[${operands(...border.dash)}] 0 d`)
    const middle = border.width / 2
    if (border.style === 'U') lines.push(`${operands(0, middle)} m ${operands(width, middle)} l S`)
    else {
      lines.push(`${operands(middle, middle, width - border.width, height - border.width)} re S`)
      const cells = comb !== undefined && (border.style === 'S' || border.style === 'D') ? comb : 1
      for (let index = 1; index < cells; index++) {
        const x = (index * width) / cells
        lines.push(`${operands(x, 0)} m ${operands(x, height)} l S`)
      }
    }
  }
  return lines.length > 0 ? `q\n${lines.join('\n')}\nQ\n` : ''
}

export function rotationMatrix({ width, height, rotation }: WidgetBox): number[] | undefined {
  if (rotation === 90) return [0, 1, -1, 0, height, 0]
  if (rotation === 180) return [-1, 0, 0, -1, width, height]
  if (rotation === 270) return [0, -1, 1, 0, 0, width]
  return undefined
}

export function widgetLayout(
  model: PdfModel,
  field: AcroField,
  widget: AcroWidget,
  drawing: TextDrawing,
): (FieldLayout & { appearance: DefaultAppearance }) | undefined {
  const box = widgetBox(model, widget)
  if (!box) return undefined
  const inset = borderInset(box)
  return {
    field: field.name,
    width: box.width,
    height: box.height,
    appearance: parseDefaultAppearance(widget.defaultAppearance),
    alignment: widget.alignment,
    ...(inset > 0 && { inset }),
    comb: drawing.comb,
    multiline: drawing.multiline,
  }
}
