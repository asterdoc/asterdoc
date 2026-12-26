import { onState, type AcroField, type AcroWidget, type DrawnValue } from './acroform'
import type { PdfFontSet } from './drawing-fonts'
import { layoutFieldLinesAtSize, layoutFieldText, type DefaultAppearance } from './field-appearance'
import { isRef, type PdfModel, type PdfRef, type PdfValue } from './syntax'
import { borderInset, boxOperators, rotationMatrix, widgetBox, widgetLayout, type WidgetBox } from './widget-box'
import { encodeLatin1 } from './writer'

const name = (value: string): PdfValue => ({ kind: 'name', value })

function appearanceStream(
  model: PdfModel,
  box: WidgetBox,
  fonts: ReadonlyArray<[string, PdfValue]>,
  operators: string,
): PdfRef {
  const matrix = rotationMatrix(box)
  return model.addObject(
    {
      kind: 'dict',
      entries: new Map<string, PdfValue>([
        ['Type', name('XObject')],
        ['Subtype', name('Form')],
        ['FormType', 1],
        ['BBox', [0, 0, box.width, box.height]],
        ...(matrix ? [['Matrix', matrix] as [string, PdfValue]] : []),
        [
          'Resources',
          { kind: 'dict', entries: new Map<string, PdfValue>([['Font', { kind: 'dict', entries: new Map(fonts) }]]) },
        ],
      ]),
    },
    encodeLatin1(operators),
  )
}

export function drawTextAppearance(
  model: PdfModel,
  fonts: PdfFontSet,
  field: AcroField,
  widget: AcroWidget,
  value: DrawnValue,
  fixed?: { size: number; lines: readonly string[] },
): void {
  const layout = widgetLayout(model, field, widget, value)
  const box = widgetBox(model, widget)
  if (!layout || !box) return
  const font = fonts.select(field.name, value.text)
  const text =
    fixed !== undefined
      ? layoutFieldLinesAtSize(layout, fixed.lines, font, fixed.size)
      : value.text === ''
        ? ''
        : layoutFieldText(layout, font.text, font)
  const inset = box.border?.width ?? 0
  const clip = `${inset} ${inset} ${box.width - 2 * inset} ${box.height - 2 * inset} re W n`
  const drawn = `/Tx BMC\nq\n${clip}\nBT\n${layout.appearance.color}\n${text}\nET\nQ\nEMC`
  const appearance = appearanceStream(model, box, font.resources(), `${boxOperators(box, layout.comb)}${drawn}`)
  widget.dict.entries.set('AP', { kind: 'dict', entries: new Map<string, PdfValue>([['N', appearance]]) })
  if (widget.ref) model.markUpdated(widget.ref)
}

const MARKS: Readonly<Record<string, { width: number; bottom: number; top: number }>> = {
  '4': { width: 846, bottom: -14, top: 705 },
  '8': { width: 677, bottom: -14, top: 705 },
  H: { width: 816, bottom: -14, top: 705 },
  l: { width: 791, bottom: -14, top: 705 },
  n: { width: 761, bottom: 0, top: 692 },
  u: { width: 788, bottom: -14, top: 705 },
}
const CHECK = '4'
const DISC = 'l'

const format = (value: number) => String(Number(value.toFixed(3)))

function markOperators(field: AcroField, box: WidgetBox, appearance: DefaultAppearance): string {
  const character =
    box.caption !== undefined && box.caption in MARKS ? box.caption : field.type === 'radio' ? DISC : CHECK
  const mark = MARKS[character]!
  const height = mark.top - mark.bottom
  const room = Math.max(1, Math.min(box.width, box.height) - 2 * Math.max(1, borderInset(box)))
  const fitted = (room * 1000) / Math.max(mark.width, height)
  const size = Math.min(appearance.size || fitted, fitted)
  const x = (box.width - (mark.width / 1000) * size) / 2
  const y = (box.height - ((mark.top + mark.bottom) / 1000) * size) / 2
  return `q\nBT\n${appearance.color}\n/ZaDb ${format(size)} Tf\n${format(x)} ${format(y)} Td\n(${character}) Tj\nET\nQ`
}

export function drawMissingButtonState(
  model: PdfModel,
  fonts: PdfFontSet,
  field: AcroField,
  widget: AcroWidget,
  selected: boolean,
): void {
  const state = selected ? onState(model, widget) : 'Off'
  const appearance = model.dict(widget.dict.entries.get('AP'))
  const normal = appearance?.entries.get('N')
  const states = model.record(normal)?.stream ? undefined : model.dict(normal)
  if (model.record(states?.entries.get(state))?.stream) return
  const box = widgetBox(model, widget)
  const layout = widgetLayout(model, field, widget, { multiline: false })
  if (!box || !layout || (!selected && !box.background && !box.border)) return
  const drawing = appearanceStream(
    model,
    box,
    selected ? [['ZaDb', fonts.zapfDingbats()]] : [],
    `${boxOperators(box)}${selected ? markOperators(field, box, layout.appearance) : ''}`,
  )
  widget.dict.entries.set('AP', {
    kind: 'dict',
    entries: new Map<string, PdfValue>([
      ...(appearance?.entries ?? []),
      ['N', { kind: 'dict', entries: new Map([...(states?.entries ?? []), [state, drawing]]) }],
    ]),
  })
  if (widget.ref) model.markUpdated(widget.ref)
}

export function normalAppearance(model: PdfModel, widget: AcroWidget, state: string | undefined): PdfRef | undefined {
  const normal = model.dict(widget.dict.entries.get('AP'))?.entries.get('N')
  if (isRef(normal) && model.record(normal)?.stream) return normal
  const states = model.dict(normal)
  const drawing = states?.entries.get(state ?? 'Off') ?? states?.entries.get('Off')
  return isRef(drawing) && model.record(drawing)?.stream ? drawing : undefined
}
