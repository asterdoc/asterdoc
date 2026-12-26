import { assertTreeDepth } from './limits'
import { isDict, isName, isRef, type PdfDict, type PdfRef, PdfModel, type PdfValue } from './syntax'
import { decodeNameText, decodeTextString } from './text-string'

/** What kind of control an AcroForm field is, read from its `/FT` and `/Ff`. */
export type PdfFieldType = 'text' | 'checkbox' | 'dropdown' | 'radio' | 'button' | 'signature' | 'unknown'

interface AcroDictionary {
  ref?: PdfRef
  dict: PdfDict
}

/** One place a field shows its value, with the settings of the dictionary that declares it. */
export interface AcroWidget extends AcroDictionary {
  flags: number
  /** Default appearance (`/DA`), its own or inherited from its field, its ancestors or the AcroForm. */
  defaultAppearance?: string
  /** Quadding (`/Q`): 0 left, 1 centered, 2 right. */
  alignment: number
  /** Maximum length (`/MaxLen`), the box count of a comb. */
  maxLength?: number
  /** For a checkbox or radio button: the text its field's `/Opt` gives it. */
  optionText?: string
}

export interface AcroField extends AcroDictionary {
  holders: AcroDictionary[]
  name: string
  type: PdfFieldType
  flags: number
  widgets: AcroWidget[]
  /** The least `/MaxLen` of the field's dictionaries, which a value must keep to print in all of them. */
  maxLength?: number
  /** Value (`/V`) of an ancestor of the same field type, when the terminal field has none of its own. */
  inheritedValue?: PdfValue
  options?: PdfValue
}

/** Field flag bits (PDF 32000-1, tables 226, 228, and 230). */
const MULTILINE = 1 << 12
const PASSWORD = 1 << 13
const COMBO = 1 << 17
const EDIT = 1 << 18
const MULTI_SELECT = 1 << 21
const COMB = 1 << 24

function nameValue(value: PdfValue | undefined): string | undefined {
  if (typeof value === 'string') return value
  return isName(value) ? value.value : undefined
}

/** A text string entry (`/T`, `/V`, `/Opt`) as text. A name is not text. */
export function textValue(value: PdfValue | undefined): string | undefined {
  return typeof value === 'string' ? decodeTextString(value) : undefined
}

/**
 * Classify a field from its (inherited) field type and flags: a `/Ch` field is
 * a dropdown, and a `/Btn` field is a push button, a radio group, or a checkbox
 * by its flag bits. Checkboxes of one field with different on states are
 * alternatives, so the field is a radio group whatever its flags say.
 */
export function classifyField(value: string | undefined, flags: number, onStates = 1): PdfFieldType {
  if (value === 'Tx') return 'text'
  if (value === 'Ch') return 'dropdown'
  if (value === 'Sig') return 'signature'
  if (value !== 'Btn') return 'unknown'
  if ((flags & (1 << 16)) !== 0) return 'button'
  if ((flags & (1 << 15)) !== 0 || onStates > 1) return 'radio'
  return 'checkbox'
}

function widget(model: PdfModel, value: PdfValue): AcroDictionary | undefined {
  const dict = model.dict(value)
  if (!dict) return undefined
  const subtype = dict.entries.get('Subtype')
  if (!isName(subtype) || subtype.value !== 'Widget') return undefined
  return { ref: isRef(value) ? value : undefined, dict }
}

/**
 * Whether an entry of a field's `/Kids` is a child field rather than one of
 * the field's own widget annotations. A kid that is not a widget, or that
 * carries its own name or kids, is a field in its own right. A widget that only
 * repeats the field's type is still the field's.
 */
export function isChildField(model: PdfModel, kid: PdfValue): boolean {
  const dict = model.dict(kid)
  return widget(model, kid) === undefined || dict?.entries.has('T') === true || dict?.entries.has('Kids') === true
}

/** A PDF's interactive form: its terminal fields and the AcroForm dictionary. */
export interface AcroForm {
  fields: AcroField[]
  acroForm: PdfDict
  acroRef?: PdfRef
  catalogRef?: PdfRef
}

interface Inherited {
  name?: string
  fieldType?: string
  flags?: number
  defaultAppearance?: string
  alignment?: number
  maxLength?: number
  value?: { fieldType?: string; stored: PdfValue }
  options?: PdfValue
}

/**
 * Walk the AcroForm field tree into terminal fields, with the inheritable
 * entries (`/FT`, `/Ff`, `/DA`, `/Q`, `/MaxLen`, `/Opt`) resolved from their
 * ancestors. A `/V` comes from an ancestor of the same field type only: the
 * value of a group that is no field, as XFA forms have, is not its members'.
 * Dictionaries with the same full name and kind are one field, as PDF defines
 * it, with the widgets of all of them. Returns `undefined` for a PDF with no
 * AcroForm.
 */
export function acroFields(model: PdfModel): AcroForm | undefined {
  const catalog = model.catalog()
  if (!catalog || !isDict(catalog.value)) throw new Error('PDF catalog not found')
  const acroValue = catalog.value.entries.get('AcroForm')
  const acroForm = model.dict(acroValue)
  if (!acroForm) return undefined
  const roots = model.resolve(acroForm.entries.get('Fields'))
  const fields = new Map<string, AcroField>()

  const formAppearance = model.resolve(acroForm.entries.get('DA'))
  const formAlignment = model.resolve(acroForm.entries.get('Q'))

  const add = (field: AcroField): void => {
    const key = `${field.type} ${field.name}`
    const first = fields.get(key)
    if (!first) {
      fields.set(key, field)
      return
    }
    first.holders.push(...field.holders)
    first.widgets.push(...field.widgets)
    if (field.maxLength !== undefined) first.maxLength = Math.min(first.maxLength ?? field.maxLength, field.maxLength)
    first.options ??= field.options
    first.inheritedValue ??= field.inheritedValue
  }

  const visited = new Set<PdfDict>()
  const visit = (value: PdfValue, inherited: Inherited, depth: number): void => {
    const dict = model.dict(value)
    if (!dict || visited.has(dict)) return
    assertTreeDepth(depth, 'form field tree')
    visited.add(dict)
    const ownName = textValue(model.resolve(dict.entries.get('T')))
    const name = ownName ? (inherited.name ? `${inherited.name}.${ownName}` : ownName) : inherited.name
    const typeName = nameValue(model.resolve(dict.entries.get('FT'))) ?? inherited.fieldType
    const ownFlags = model.resolve(dict.entries.get('Ff'))
    const flags = typeof ownFlags === 'number' ? ownFlags : (inherited.flags ?? 0)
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
      value: ownValue === undefined ? inherited.value : { fieldType: typeName, stored: ownValue },
      options: dict.entries.get('Opt') ?? inherited.options,
    }
    const resolvedKids = model.resolve(dict.entries.get('Kids'))
    const kids = Array.isArray(resolvedKids) ? resolvedKids : []
    const childFields = kids.filter((child) => isChildField(model, child))
    childFields.forEach((child) => visit(child, settings, depth + 1))
    const self = widget(model, value)
    const widgets = kids
      .filter((child) => !isChildField(model, child))
      .map((child) => widget(model, child))
      .filter((item): item is AcroDictionary => item !== undefined)
    if (!name || (childFields.length > 0 && widgets.length === 0)) return
    const own: AcroDictionary = { ref: isRef(value) ? value : undefined, dict }
    const optionTexts = typeName === 'Btn' ? model.resolve(dict.entries.get('Opt')) : undefined
    const shown = (item: AcroDictionary, index: number): AcroWidget => {
      const appearance = model.resolve(item.dict.entries.get('DA'))
      const alignment = model.resolve(item.dict.entries.get('Q'))
      const optionText = Array.isArray(optionTexts) ? textValue(model.resolve(optionTexts[index])) : undefined
      return {
        ...item,
        flags,
        defaultAppearance: [appearance, settings.defaultAppearance, formAppearance].find(
          (candidate): candidate is string => typeof candidate === 'string',
        ),
        alignment:
          [alignment, settings.alignment, formAlignment].find(
            (candidate): candidate is number => typeof candidate === 'number',
          ) ?? 0,
        maxLength: settings.maxLength,
        ...(optionText !== undefined && { optionText }),
      }
    }
    const inheritedValue =
      ownValue === undefined && typeName !== undefined && inherited.value?.fieldType === typeName
        ? inherited.value.stored
        : undefined
    add({
      ...own,
      holders: [own, ...widgets.filter((item) => item.dict.entries.has('V'))],
      name,
      type: classifyField(typeName, flags),
      flags,
      widgets: (self ? [self, ...widgets] : widgets).map(shown),
      maxLength: settings.maxLength,
      ...(settings.options !== undefined && { options: settings.options }),
      ...(inheritedValue !== undefined && { inheritedValue }),
    })
  }

  if (Array.isArray(roots)) roots.forEach((field) => visit(field, {}, 1))
  for (const field of fields.values())
    if (field.type === 'checkbox') field.type = classifyField('Btn', field.flags, declaredStates(model, field).size)
  return {
    fields: [...fields.values()],
    acroForm,
    acroRef: isRef(acroValue) ? acroValue : undefined,
    catalogRef: { kind: 'ref', object: catalog.object, generation: catalog.generation },
  }
}

function isFilled(model: PdfModel, type: PdfFieldType, value: PdfValue | undefined): boolean {
  if (type === 'checkbox' || type === 'radio') return isSelectedState(nameValue(value))
  if (type === 'signature') return value !== undefined && value !== null
  const items = type === 'dropdown' && Array.isArray(value) ? value : [value]
  return items.some((item) => (textValue(model.resolve(item)) ?? '').trim() !== '')
}

/** The value a field holds: the first of its dictionaries' values that is not empty. */
export function storedValue(model: PdfModel, field: AcroField): PdfValue | undefined {
  const own = field.holders
    .map((holder) => model.resolve(holder.dict.entries.get('V')))
    .filter((value) => value !== undefined)
  if (own.length === 0) return model.resolve(field.inheritedValue)
  return own.find((value) => isFilled(model, field.type, value)) ?? own[0]
}

const DEFAULT_ON_STATE = 'Yes'

/** The state that turns one checkbox or radio widget on, when its appearance names one. */
export function declaredOnState(model: PdfModel, item: AcroWidget): string | undefined {
  const normal = model.resolve(model.dict(item.dict.entries.get('AP'))?.entries.get('N'))
  return isDict(normal) ? [...normal.entries.keys()].find((name) => name !== 'Off') : undefined
}

function declaredStates(model: PdfModel, field: AcroField): Set<string> {
  return new Set(field.widgets.flatMap((item) => declaredOnState(model, item) ?? []))
}

export function onState(model: PdfModel, item: AcroWidget): string {
  return declaredOnState(model, item) ?? DEFAULT_ON_STATE
}

/** One value a checkbox or radio group can take. */
export interface ButtonChoice {
  /** The on state, as the file names it. */
  state: string
  /** The on state as text. */
  value: string
  /** The text the field's `/Opt` gives the state, or `value` when it gives none. */
  label: string
}

/** The states of a checkbox or radio group, each once, in the order of its widgets. */
export function buttonChoices(model: PdfModel, field: AcroField): ButtonChoice[] {
  const labels = new Map<string, Set<string | undefined>>()
  for (const item of field.widgets) {
    const state = onState(model, item)
    labels.set(state, (labels.get(state) ?? new Set()).add(item.optionText))
  }
  if (labels.size === 0) labels.set(DEFAULT_ON_STATE, new Set())
  return [...labels].map(([state, texts]) => {
    const value = decodeNameText(state)
    const [text] = texts
    return { state, value, label: texts.size === 1 && text ? text : value }
  })
}

/** The choice `text` names by its state, or by an `/Opt` text that no other choice has. */
export function namedChoice(choices: readonly ButtonChoice[], text: string): ButtonChoice | undefined {
  const named = choices.find((choice) => choice.value === text)
  if (named) return named
  const labelled = choices.filter((choice) => choice.label === text)
  return labelled.length === 1 ? labelled[0] : undefined
}

function storedState(model: PdfModel, field: AcroField): string | undefined {
  const stored = storedValue(model, field)
  const state = nameValue(stored)
  if (!isSelectedState(state)) return undefined
  const choices = buttonChoices(model, field)
  if (choices.some((choice) => choice.state === state)) return state
  const named = namedChoice(choices, typeof stored === 'string' ? decodeTextString(stored) : decodeNameText(state))
  if (named) return named.state
  const known = field.widgets.length > 0 && field.widgets.every((item) => declaredOnState(model, item) !== undefined)
  return known ? undefined : state
}

/**
 * The state a checkbox or radio group holds: the one its stored value names,
 * else the first widget the page shows as selected.
 */
export function buttonState(model: PdfModel, field: AcroField): string | undefined {
  const named = storedState(model, field)
  if (named !== undefined) return named
  const shown = field.widgets.map((item) => nameValue(model.resolve(item.dict.entries.get('AS')))).find(isSelectedState)
  return shown ?? (nameValue(storedValue(model, field)) === 'Off' ? 'Off' : undefined)
}

export function isSelectedState(state: string | undefined): state is string {
  return state !== undefined && state !== '' && state !== 'Off'
}

/** How a text field draws a value: wrapped over several lines, or one character per comb box. */
export interface TextDrawing {
  multiline: boolean
  comb?: number
}

export interface DrawnValue extends TextDrawing {
  text: string
}

type TextSettings = Pick<AcroWidget, 'flags' | 'maxLength'>

/** How a widget of a text field draws the value it is given, from its flags and maximum length. */
export function textDrawing({ flags, maxLength }: TextSettings): TextDrawing {
  const multiline = (flags & MULTILINE) !== 0
  const combed = (flags & COMB) !== 0 && !multiline && maxLength !== undefined && maxLength > 0
  return combed ? { multiline, comb: maxLength } : { multiline }
}

/** Whether a text field's flags mark it as a password field. */
export function isPasswordField(flags: number): boolean {
  return (flags & PASSWORD) !== 0
}

/** The text a widget of a text field shows for `text`, and how it draws it: a password shows as asterisks. */
export function drawnText(settings: TextSettings, text: string): DrawnValue {
  const shown = !isPasswordField(settings.flags) ? text : '*'.repeat([...text].length)
  return { text: shown, ...textDrawing(settings) }
}

/** Each option's export value and the text a viewer displays for it. */
export function choiceOptions(model: PdfModel, field: AcroField): Array<{ value: string; display: string }> {
  const options = model.resolve(field.options)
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

export function takesOnlyOptions(flags: number, options: readonly unknown[]): boolean {
  return options.length > 0 && (flags & (COMBO | EDIT)) !== (COMBO | EDIT)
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

/** Whether an AcroForm field in `model` already holds a non-empty value. */
export function hasAcroFieldValue(model: PdfModel, field: AcroField): boolean {
  if (field.type === 'checkbox' || field.type === 'radio') return isSelectedState(buttonState(model, field))
  if (field.type === 'button' || field.type === 'unknown') return false
  return isFilled(model, field.type, storedValue(model, field))
}
