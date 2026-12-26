import type {
  BinaryContent,
  Bindings,
  Form,
  Formatter,
  LayerFormat,
  RendererExpressions,
  StandardPdfFont,
  ValuePart,
} from '@asterdoc/types'
import { defaultFormatter } from '../default-formatter'
import { requestExpressions } from '../template/context'
import { ArtifactFieldFormatError, withoutSensitiveValues } from '../text/field-formatter'
import {
  acroFields,
  buttonChoices,
  choiceDrawing,
  choiceOptions,
  drawnText,
  textDrawing,
  type AcroWidget,
  type ButtonChoice,
} from './acroform'
import { profileChainBoxes } from './chain-boxes'
import { drawableText } from './drawable-text'
import { measureRuns, measuringFaces, parseSupplied, type MeasuringFaces, type PdfFont } from './drawing-fonts'
import {
  chainPlacement,
  layoutFieldText,
  PdfFieldFillError,
  type DefaultAppearance,
  type FieldLayout,
} from './field-appearance'
import { assertSelectable, selectedState } from './field-value'
import { bindingFields, bindingFonts, PdfBindingKeyError } from '../layer-bindings'
import { assignedValue, layerValues, printFailure } from './render'
import { PdfModel } from './syntax'
import { widgetLayout } from './widget-box'

export interface FieldProfile {
  name: string
  type: 'text' | 'dropdown' | 'button' | 'other'
  flags: number
  /** The least `MaxLen` of its widgets, when they set one. */
  maxLength?: number
  options: Array<{ value: string; display: string }>
  choices: ButtonChoice[]
  /** Total AcroForm widgets belonging to the field. */
  widgetCount: number
  /** One per widget with a usable rectangle; how it draws a value follows from the value. */
  widgets: Array<Pick<AcroWidget, 'flags' | 'maxLength'> & { layout: FieldLayout & { appearance: DefaultAppearance } }>
  textLayouts: Array<FieldLayout & { appearance: DefaultAppearance }>
}

/**
 * What validation needs from one PDF layer to tell whether data prints, read
 * once when the form loads: each AcroForm field's boxes, sizes, comb and
 * multi-line settings, and the faces a value can be drawn in. It holds no PDF
 * model, so checking reads no file.
 */
export interface PdfPrintProfile {
  readonly form: Form
  readonly bindings?: Bindings
  readonly format?: LayerFormat
  readonly fields: ReadonlyMap<string, FieldProfile>
  readonly faces: MeasuringFaces
}

/** What {@link readPdfPrintProfile} reads. */
export interface ReadPdfPrintProfileOptions {
  template: BinaryContent
  /** Pre-parsed PDF model to reuse instead of parsing `template` again. */
  model?: PdfModel
  form: Form
  /** The layer's resolved bindings; without them fields fill by their id. */
  bindings?: Bindings
  format?: LayerFormat
  /** The TrueType font the layer declares. */
  layerFont?: PdfFont
  /** The standard font the layer declares. */
  standardFont?: StandardPdfFont
}

/**
 * Read a PDF layer's print profile.
 *
 * @throws {PdfFontError} when the layer's font cannot be used, naming its source.
 */
export async function readPdfPrintProfile({
  template,
  model: preloadedModel,
  form,
  bindings,
  format,
  layerFont,
  standardFont,
}: ReadPdfPrintProfileOptions): Promise<PdfPrintProfile> {
  const model = preloadedModel ?? (await PdfModel.load(template))
  const acro = acroFields(model)
  const fields = new Map<string, FieldProfile>()
  for (const field of acro?.fields ?? []) {
    const selects = field.type === 'checkbox' || field.type === 'radio'
    const type = field.type === 'text' || field.type === 'dropdown' ? field.type : selects ? 'button' : 'other'
    const widgets = field.widgets.flatMap((widget) => {
      const layout = widgetLayout(model, field, widget, textDrawing(widget))
      return layout ? [{ flags: widget.flags, maxLength: widget.maxLength, layout }] : []
    })
    fields.set(field.name, {
      name: field.name,
      type,
      flags: field.flags,
      ...(field.maxLength !== undefined && field.maxLength > 0 && { maxLength: field.maxLength }),
      options: type === 'dropdown' ? choiceOptions(model, field) : [],
      choices: selects ? buttonChoices(model, field) : [],
      widgetCount: field.widgets.length,
      widgets,
      textLayouts: widgets.map(({ layout }) => layout),
    })
  }
  const layer = layerValues({ form, bindings, formatter: defaultFormatter, format })
  const unmatched = layer.fills ? bindingFields(layer.parsed).filter((name) => !fields.has(name)) : []
  if (unmatched.length > 0) throw new PdfBindingKeyError(unmatched, [...fields.keys()])
  return {
    form,
    ...(bindings && { bindings }),
    ...(format && { format }),
    fields,
    faces: measuringFaces({
      ...(layerFont && { layer: parseSupplied(layerFont) }),
      ...(standardFont && { standard: standardFont }),
      fieldFonts: bindingFonts(bindings),
    }),
  }
}

/** A value a PDF layer cannot print, as a render of the same data would refuse it. */
export interface PdfPrintFailure {
  /** The AcroForm field, or undefined when the layer's values could not be read at all. */
  field?: string
  /** The artifact paths the field prints, as fill data names them: `fields.fullName`. */
  paths: readonly string[]
  /** What fails, without the field name. */
  message: string
  /** The error a render of the same data throws. */
  error: Error
}

/** What {@link pdfPrintFailures} checks: the form's data, as a render request carries it. */
export interface PdfPrintData {
  data: Record<string, unknown>
  /** The expression context binding templates read, as a render request carries it. */
  expressions?: RendererExpressions
  formatter?: Formatter
}

function failureOf(form: Form, raw: unknown, paths: readonly string[], field?: string): PdfPrintFailure | undefined {
  const error = withoutSensitiveValues(form, raw)
  if (error instanceof PdfFieldFillError) {
    const named = printFailure(form, error, paths)
    return { field: named.field, paths: named.paths ?? [], message: named.message, error: named }
  }
  if (error instanceof ArtifactFieldFormatError)
    return { ...(field && { field }), paths: [error.path], message: error.message, error }
  if (error instanceof Error) return { ...(field && { field }), paths, message: error.message, error }
  return undefined
}

/**
 * Each value of `data` that a render of this layer would refuse: a format the
 * value cannot take, a value no option or state of the field has, a character
 * no font of the layer can draw, a script that needs shaping, a value that does not fit its box at the minimum size, or
 * more characters than a comb field has boxes. It measures with the code
 * rendering draws with, and reads no file. An empty list means the data prints.
 */
export function pdfPrintFailures(
  profile: PdfPrintProfile,
  { data, expressions, formatter = defaultFormatter }: PdfPrintData,
): PdfPrintFailure[] {
  const layer = layerValues({ form: profile.form, bindings: profile.bindings, formatter, format: profile.format })
  let values: ReturnType<typeof layer.of>
  try {
    values = layer.of(data, requestExpressions(undefined, expressions))
  } catch (error) {
    const failure = failureOf(profile.form, error, [])
    if (failure) return [failure]
    throw error
  }
  const failures: PdfPrintFailure[] = []
  for (const bound of layer.bound) {
    const field = profile.fields.get(bound.field)
    try {
      const value = bound.value(values)
      if (!field || value === null || value === undefined) continue
      if (bound.continuesIn && bound.continuesIn.length > 0) {
        const chainFields = [
          field,
          ...bound.continuesIn
            .map((name) => profile.fields.get(name))
            .filter((entry): entry is FieldProfile => entry !== undefined),
        ]
        if (chainFields.length === bound.continuesIn.length + 1) {
          const boxes = profileChainBoxes(chainFields)
          const text = String(assignedValue('text', value))
          const font = measureRuns(field.name, text, profile.faces)
          chainPlacement(boxes, text, font, (raw) => drawableText(raw, (ch) => font.covers(ch)))
        }
        continue
      }
      if (field.type === 'other') continue
      if (field.type === 'button') {
        selectedState(field.name, field.choices, assignedValue('checkbox', value))
        continue
      }
      const assigned = assignedValue(field.type, value)
      if (field.type === 'dropdown') assertSelectable(field.name, field.flags, field.options, assigned)
      for (const widget of field.widgets) {
        const { text, multiline, comb } =
          field.type === 'text'
            ? drawnText(widget, String(assigned))
            : choiceDrawing(widget.flags, field.options, assigned).drawn
        const font = measureRuns(field.name, text, profile.faces)
        layoutFieldText({ ...widget.layout, multiline, comb }, font.text, font)
      }
    } catch (error) {
      const failure = failureOf(profile.form, error, bound.paths, bound.field)
      if (!failure) throw error
      failures.push(failure)
    }
  }
  return failures
}

/** A part of a value that a PDF layer binds and cannot print from the value given. */
export interface PdfPartFailure {
  /** The AcroForm field the part fills. */
  field: string
  /** The artifact path of the value, as fill data names it: `fields.phone`. */
  path: string
  /** The part the binding prints, such as a phone's `nationalNumber`. */
  part: ValuePart
  /** The code of the refusal, such as `invalid_phone`. */
  code: string
  /** What fails, as a render of the same data says it. */
  message: string
}

/** What {@link pdfPartFailures} checks: a layer's bindings and the form's data. */
export interface PdfPartData {
  form: Form
  /** The layer's resolved bindings. */
  bindings: Bindings
  format?: LayerFormat
  data: Record<string, unknown>
  formatter?: Formatter
}

/**
 * Each part of a value that the bindings print and a render would refuse,
 * such as the national number of a phone that no numbering plan accepts. It
 * uses the part logic a render uses, and reads no PDF file. Bindings that the
 * check of the artifact refuses give no failure: a render refuses them before
 * it reads a value.
 */
export function pdfPartFailures({
  form,
  bindings,
  format,
  data,
  formatter = defaultFormatter,
}: PdfPartData): PdfPartFailure[] {
  const layer = layerValues({ form, bindings, formatter, format })
  const parted = layer.bound.filter((bound) => bound.part !== undefined)
  if (parted.length === 0) return []
  let values: ReturnType<typeof layer.of>
  try {
    values = layer.of(data)
  } catch {
    return []
  }
  const failures: PdfPartFailure[] = []
  for (const bound of parted) {
    try {
      bound.value(values)
    } catch (raw) {
      const error = withoutSensitiveValues(form, raw)
      if (!(error instanceof ArtifactFieldFormatError)) throw raw
      const issue = error.issues[0]
      failures.push({
        field: bound.field,
        path: error.path,
        part: bound.part!,
        code: issue?.code ?? error.status,
        message: issue?.message ?? error.message,
      })
    }
  }
  return failures
}
