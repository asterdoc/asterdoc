import type { PdfFontSet } from './drawing-fonts'
import { layoutFieldText, parseDefaultAppearance, type DefaultAppearance, type FieldLayout } from './field-appearance'
import { isDict, isName, isRef, type PdfDict, type PdfRef, PdfModel, type PdfValue } from './syntax'
import { decodeTextString, encodeTextString } from './text-string'

/** What kind of control an AcroForm field is, read from its `/FT` and `/Ff`. */
export type PdfFieldType = 'text' | 'checkbox' | 'dropdown' | 'radio' | 'button' | 'signature' | 'unknown'

export interface AcroWidget {
  ref?: PdfRef
  dict: PdfDict
}

export interface AcroField {
  ref?: PdfRef
  dict: PdfDict
  name: string
  type: PdfFieldType
  flags: number
  widgets: AcroWidget[]
  /** Default appearance (`/DA`), inherited from ancestors or the AcroForm. */
  defaultAppearance?: string
  /** Quadding (`/Q`): 0 left, 1 centered, 2 right. */
  alignment: number
  /** Maximum length (`/MaxLen`), the box count of a comb field. */
  maxLength?: number
  /** Value (`/V`) inherited from an ancestor field dictionary, when the terminal field has none of its own. */
  inheritedValue?: PdfValue
}

/** Field flag bits (PDF 32000-1, tables 226, 228, and 230). */
const MULTILINE = 1 << 12
const COMBO = 1 << 17
const MULTI_SELECT = 1 << 21
const COMB = 1 << 24

function nameValue(value: PdfValue | undefined): string | undefined {
  if (typeof value === 'string') return value
  return isName(value) ? value.value : undefined
}

/** A text string entry (`/T`, `/V`, `/Opt`) as text; a name is taken as it stands. */
export function textValue(value: PdfValue | undefined): string | undefined {
  if (typeof value === 'string') return decodeTextString(value)
  return isName(value) ? value.value : undefined
}

/**
 * Classify a field from its (inherited) field type and flags: a `/Ch` field is
 * a dropdown, and a `/Btn` field is a push button, a radio group, or a checkbox
 * by its flag bits.
 */
export function classifyField(value: string | undefined, flags: number): PdfFieldType {
  if (value === 'Tx') return 'text'
  if (value === 'Ch') return 'dropdown'
  if (value === 'Sig') return 'signature'
  if (value !== 'Btn') return 'unknown'
  if ((flags & (1 << 16)) !== 0) return 'button'
  if ((flags & (1 << 15)) !== 0) return 'radio'
  return 'checkbox'
}

function widget(model: PdfModel, value: PdfValue): AcroWidget | undefined {
  const dict = model.dict(value)
  if (!dict) return undefined
  const subtype = dict.entries.get('Subtype')
  if (!isName(subtype) || subtype.value !== 'Widget') return undefined
  return { ref: isRef(value) ? value : undefined, dict }
}

/**
 * Whether an entry of a field's `/Kids` is a child field rather than one of
 * the field's own widget annotations. A kid that is not a widget, or that
 * carries its own name, type, or kids, is a field in its own right.
 */
export function isChildField(model: PdfModel, kid: PdfValue): boolean {
  const dict = model.dict(kid)
  return (
    widget(model, kid) === undefined ||
    dict?.entries.has('T') === true ||
    dict?.entries.has('FT') === true ||
    dict?.entries.has('Kids') === true
  )
}

/** A PDF's interactive form: its terminal fields and the AcroForm dictionary. */
export interface AcroForm {
  fields: AcroField[]
  acroForm: PdfDict
  acroRef?: PdfRef
  catalogRef?: PdfRef
}

/**
 * Walk the AcroForm field tree into terminal fields, with the inheritable
 * entries (`/FT`, `/Ff`, `/DA`, `/Q`, `/MaxLen`) resolved from their ancestors.
 * Returns `undefined` for a PDF with no AcroForm.
 */
export function acroFields(model: PdfModel): AcroForm | undefined {
  const catalog = model.catalog()
  if (!catalog || !isDict(catalog.value)) throw new Error('PDF catalog not found')
  const acroValue = catalog.value.entries.get('AcroForm')
  const acroForm = model.dict(acroValue)
  if (!acroForm) return undefined
  const roots = model.resolve(acroForm.entries.get('Fields'))
  const fields: AcroField[] = []

  const formAppearance = model.resolve(acroForm.entries.get('DA'))
  const formAlignment = model.resolve(acroForm.entries.get('Q'))

  interface Inherited {
    name?: string
    fieldType?: string
    flags?: number
    defaultAppearance?: string
    alignment?: number
    maxLength?: number
    value?: PdfValue
  }

  const visit = (value: PdfValue, inherited: Inherited = {}) => {
    const dict = model.dict(value)
    if (!dict) return
    const ownName = textValue(dict.entries.get('T'))
    const name = ownName ? (inherited.name ? `${inherited.name}.${ownName}` : ownName) : inherited.name
    const typeName = nameValue(dict.entries.get('FT')) ?? inherited.fieldType
    const flags =
      typeof dict.entries.get('Ff') === 'number' ? (dict.entries.get('Ff') as number) : (inherited.flags ?? 0)
    const ownAppearance = model.resolve(dict.entries.get('DA'))
    const ownAlignment = model.resolve(dict.entries.get('Q'))
    const ownMaxLength = model.resolve(dict.entries.get('MaxLen'))
    const ownValue = dict.entries.get('V')
    const settings: Inherited = {
      name,
      fieldType: typeName,
      flags,
      defaultAppearance: typeof ownAppearance === 'string' ? ownAppearance : inherited.defaultAppearance,
      alignment: typeof ownAlignment === 'number' ? ownAlignment : inherited.alignment,
      maxLength: typeof ownMaxLength === 'number' ? ownMaxLength : inherited.maxLength,
      value: ownValue !== undefined ? ownValue : inherited.value,
    }
    const kids = model.resolve(dict.entries.get('Kids'))
    const widgets = Array.isArray(kids)
      ? kids
          .filter((child) => !isChildField(model, child))
          .map((child) => widget(model, child))
          .filter((item): item is AcroWidget => item !== undefined)
      : []
    const childFields = Array.isArray(kids) ? kids.filter((child) => isChildField(model, child)) : []
    if (childFields.length > 0) {
      childFields.forEach((child) => visit(child, settings))
      return
    }
    if (!name) return
    const self = widget(model, value)
    fields.push({
      ref: isRef(value) ? value : undefined,
      dict,
      name,
      type: classifyField(typeName, flags),
      flags,
      widgets: self ? [self] : widgets,
      defaultAppearance:
        settings.defaultAppearance ?? (typeof formAppearance === 'string' ? formAppearance : undefined),
      alignment: settings.alignment ?? (typeof formAlignment === 'number' ? formAlignment : 0),
      maxLength: settings.maxLength,
      ...(ownValue === undefined && inherited.value !== undefined && { inheritedValue: inherited.value }),
    })
  }

  if (Array.isArray(roots)) roots.forEach((field) => visit(field))
  return {
    fields,
    acroForm,
    acroRef: isRef(acroValue) ? acroValue : undefined,
    catalogRef: { kind: 'ref', object: catalog.object, generation: catalog.generation },
  }
}

/** The on state of each widget of a radio group, in widget order, each one once. */
export function radioStates(model: PdfModel, field: AcroField): string[] {
  return [...new Set(field.widgets.map((widget) => onState(model, widget)))]
}

/**
 * Whether a radio group's stored `/V` can name one of its buttons. Some blank
 * forms store a value that no button has, and a viewer then shows no button
 * selected. `Off` passes, and so does the text of an `/Opt` entry, which some
 * writers store. A group with a button that declares no on state passes every
 * value, because its states are not known.
 */
export function isRadioValue(model: PdfModel, field: AcroField, value: string): boolean {
  if (value === 'Off') return true
  const states = field.widgets.map((widget) => declaredOnState(model, widget))
  if (states.length === 0 || states.some((state) => state === undefined || state === value)) return true
  return choiceOptions(model, field).some((option) => option.value === value || option.display === value)
}

/** The state of the first button that the page shows as selected. */
export function shownRadioState(model: PdfModel, field: AcroField): string | undefined {
  return field.widgets
    .map((item) => nameValue(model.resolve(item.dict.entries.get('AS'))))
    .find((state) => state !== undefined && state !== '' && state !== 'Off')
}

function declaredOnState(model: PdfModel, widget: AcroWidget): string | undefined {
  const appearance = model.dict(widget.dict.entries.get('AP'))
  const normal = model.dict(appearance?.entries.get('N'))
  return [...(normal?.entries.keys() ?? [])].find((name) => name !== 'Off')
}

function onState(model: PdfModel, widget: AcroWidget): string {
  return declaredOnState(model, widget) ?? 'Yes'
}

function updateWidgetState(model: PdfModel, widget: AcroWidget, state: string): void {
  widget.dict.entries.set('AS', { kind: 'name', value: state })
  if (widget.ref) model.markUpdated(widget.ref)
}

/** How a text field draws a value: wrapped over several lines, or one character per comb box. */
export interface TextDrawing {
  multiline: boolean
  comb?: number
}

export interface DrawnValue extends TextDrawing {
  text: string
}

/** How a text field draws the value it is given, from its flags and maximum length. */
export function textFieldDrawing(field: AcroField): TextDrawing {
  const multiline = (field.flags & MULTILINE) !== 0
  const comb =
    (field.flags & COMB) !== 0 && !multiline && field.maxLength !== undefined && field.maxLength > 0
      ? field.maxLength
      : undefined
  return comb === undefined ? { multiline } : { multiline, comb }
}

/**
 * The box one widget draws a value in: its size, default appearance, and
 * alignment, with the field's multiline and comb settings. Undefined when the
 * widget has no usable rectangle, so nothing is drawn in it.
 */
export function widgetLayout(
  model: PdfModel,
  field: AcroField,
  widget: AcroWidget,
  drawing: TextDrawing,
): (FieldLayout & { appearance: DefaultAppearance }) | undefined {
  const rawRect = model.resolve(widget.dict.entries.get('Rect'))
  if (!Array.isArray(rawRect) || rawRect.length !== 4 || !rawRect.every((item) => typeof item === 'number'))
    return undefined
  const [x1, y1, x2, y2] = rawRect as number[]
  const widgetAppearance = model.resolve(widget.dict.entries.get('DA'))
  const widgetAlignment = model.resolve(widget.dict.entries.get('Q'))
  return {
    field: field.name,
    width: Math.max(1, Math.abs(x2! - x1!)),
    height: Math.max(1, Math.abs(y2! - y1!)),
    appearance: parseDefaultAppearance(
      typeof widgetAppearance === 'string' ? widgetAppearance : field.defaultAppearance,
    ),
    alignment: typeof widgetAlignment === 'number' ? widgetAlignment : field.alignment,
    comb: drawing.comb,
    multiline: drawing.multiline,
  }
}

function textAppearance(
  model: PdfModel,
  fonts: PdfFontSet,
  field: AcroField,
  widget: AcroWidget,
  value: DrawnValue,
): void {
  const layout = widgetLayout(model, field, widget, value)
  if (!layout) return
  const { width, height, appearance } = layout
  const font = fonts.select(field.name, value.text)
  const text = layoutFieldText(layout, value.text, font)
  const stream = new TextEncoder().encode(
    `/Tx BMC\nq\n0 0 ${width} ${height} re W n\nBT\n${appearance.color}\n${text}\nET\nQ\nEMC`,
  )
  const appearanceRef = model.addObject(
    {
      kind: 'dict',
      entries: new Map<string, PdfValue>([
        ['Type', { kind: 'name', value: 'XObject' }],
        ['Subtype', { kind: 'name', value: 'Form' }],
        ['FormType', 1],
        ['BBox', [0, 0, width, height]],
        [
          'Resources',
          {
            kind: 'dict',
            entries: new Map<string, PdfValue>([
              [
                'Font',
                {
                  kind: 'dict',
                  entries: new Map<string, PdfValue>(font.resources(value.text)),
                },
              ],
            ]),
          },
        ],
      ]),
    },
    stream,
  )
  widget.dict.entries.set('AP', {
    kind: 'dict',
    entries: new Map<string, PdfValue>([['N', appearanceRef]]),
  })
  if (widget.ref) model.markUpdated(widget.ref)
}

/** Each option's export value and the text a viewer displays for it. */
export function choiceOptions(model: PdfModel, field: AcroField): Array<{ value: string; display: string }> {
  const options = model.resolve(field.dict.entries.get('Opt'))
  if (!Array.isArray(options)) return []
  return options.flatMap((option) => {
    const resolved = model.resolve(option)
    if (typeof resolved === 'string') {
      const text = decodeTextString(resolved)
      return [{ value: text, display: text }]
    }
    if (Array.isArray(resolved)) {
      const [exported, display] = resolved.map((item) => model.resolve(item))
      if (typeof exported === 'string') {
        const value = decodeTextString(exported)
        return [{ value, display: typeof display === 'string' ? decodeTextString(display) : value }]
      }
    }
    return []
  })
}

interface ChoiceSelection {
  multiSelect: boolean
  selected: string[]
  options: Array<{ value: string; display: string }>
  drawn: DrawnValue
}

/** The text a choice field shows for `value`, and how it draws it, given its options and flags. */
export function choiceDrawing(
  flags: number,
  options: ReadonlyArray<{ value: string; display: string }>,
  value: unknown,
): { multiSelect: boolean; selected: string[]; drawn: DrawnValue } {
  const multiSelect = (flags & MULTI_SELECT) !== 0
  const selected = multiSelect && Array.isArray(value) ? value.map(String) : [String(value)]
  const shown = selected.map((item) => options.find((option) => option.value === item)?.display ?? item)
  const listBox = (flags & COMBO) === 0
  return { multiSelect, selected, drawn: { text: listBox ? shown.join('\n') : shown.join(', '), multiline: listBox } }
}

function choiceSelection(model: PdfModel, field: AcroField, value: unknown): ChoiceSelection {
  const options = choiceOptions(model, field)
  return { ...choiceDrawing(field.flags, options, value), options }
}

function setChoiceValue(model: PdfModel, fonts: PdfFontSet, field: AcroField, value: unknown): void {
  const { multiSelect, selected, options, drawn } = choiceSelection(model, field, value)
  const stored = selected.map(encodeTextString)
  field.dict.entries.set('V', multiSelect && stored.length !== 1 ? stored : (stored[0] ?? ''))
  const indices = selected.map((item) => options.findIndex((option) => option.value === item))
  if (indices.length > 0 && indices.every((index) => index >= 0)) {
    field.dict.entries.set(
      'I',
      [...new Set(indices)].sort((left, right) => left - right),
    )
  } else field.dict.entries.delete('I')
  field.widgets.forEach((widget) => textAppearance(model, fonts, field, widget, drawn))
}

function setTextValue(model: PdfModel, fonts: PdfFontSet, field: AcroField, value: unknown): void {
  const text = String(value)
  field.dict.entries.set('V', encodeTextString(text))
  field.widgets.forEach((widget) => textAppearance(model, fonts, field, widget, { text, ...textFieldDrawing(field) }))
}

export function drawnFieldText(model: PdfModel, field: AcroField, value: unknown): string | undefined {
  if (field.type === 'text') return String(value)
  if (field.type === 'dropdown') return choiceSelection(model, field, value).drawn.text
  return undefined
}

export function fieldFontNames(model: PdfModel, field: AcroField): Array<string | undefined> {
  if (field.type !== 'text' && field.type !== 'dropdown') return []
  const drawing = textFieldDrawing(field)
  const names = field.widgets.flatMap((widget) => {
    const layout = widgetLayout(model, field, widget, drawing)
    return layout ? [layout.appearance.fontName] : []
  })
  return [...new Set(names)]
}

/** Whether an AcroForm field in `model` already holds a non-empty value. */
export function hasAcroFieldValue(model: PdfModel, field: AcroField): boolean {
  const raw = model.resolve(field.dict.entries.get('V') ?? field.inheritedValue)
  if (field.type === 'signature') return raw !== undefined && raw !== null
  if (field.type === 'checkbox' || field.type === 'radio') {
    const value = nameValue(raw)
    const stored = value !== undefined && (field.type === 'checkbox' || isRadioValue(model, field, value))
    if (stored && value !== '' && value !== 'Off') return true
    return field.widgets.some((item) => {
      const state = nameValue(model.resolve(item.dict.entries.get('AS')))
      return state !== undefined && state !== '' && state !== 'Off'
    })
  }
  if (field.type === 'dropdown') {
    const items = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw]
    return items.some((entry) => {
      const text = textValue(model.resolve(entry))
      return text !== undefined && text.trim() !== ''
    })
  }
  if (field.type === 'text') {
    const text = textValue(raw)
    return text !== undefined && text.trim() !== ''
  }
  return false
}

export function setAcroFieldValue(model: PdfModel, fonts: PdfFontSet, field: AcroField, value: unknown): void {
  if (field.type === 'text') setTextValue(model, fonts, field, value)
  else if (field.type === 'dropdown') setChoiceValue(model, fonts, field, value)
  else if (field.type === 'checkbox') {
    const checked = Boolean(value)
    const state = checked ? onState(model, field.widgets[0] ?? { dict: field.dict }) : 'Off'
    field.dict.entries.set('V', { kind: 'name', value: state })
    field.widgets.forEach((item) => updateWidgetState(model, item, checked ? onState(model, item) : 'Off'))
  } else if (field.type === 'radio') {
    const selected = String(value)
    field.dict.entries.set('V', { kind: 'name', value: selected })
    field.widgets.forEach((item) =>
      updateWidgetState(model, item, onState(model, item) === selected ? selected : 'Off'),
    )
  } else return
  if (field.ref) model.markUpdated(field.ref)
}
