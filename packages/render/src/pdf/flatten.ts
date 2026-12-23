import type { BinaryContent } from '@asterdoc/types'
import {
  acroFields,
  buttonState,
  choiceDrawing,
  choiceOptions,
  declaredOnState,
  drawnText,
  isSelectedState,
  onState,
  storedValue,
  textDrawing,
  textValue,
  type AcroField,
  type AcroWidget,
  type DrawnValue,
} from './acroform'
import { PdfFontSet } from './drawing-fonts'
import { hasTextArea, PdfFieldFillError } from './field-appearance'
import { PdfLimitError } from './limits'
import { addPageResource, appendPageContent, documentPages, type PageRecord } from './page-tree'
import { rectangle } from './rectangle'
import { scanAppearance } from './scanner'
import { isDict, isName, isRef, type PdfDict, type PdfRef, PdfModel, type PdfValue } from './syntax'
import { drawMissingButtonState, drawTextAppearance, normalAppearance } from './widget-appearance'
import { widgetBox, widgetLayout } from './widget-box'
import { encodeLatin1, serializeNumber } from './writer'

/** Annotation flags a viewer honours by drawing nothing: Hidden (bit 2) and NoView (bit 6). */
const HIDDEN = 2
const NO_VIEW = 32

/** True when a viewer shows nothing for the widget, so flattening draws nothing for it either. */
function hidden(model: PdfModel, widget: AcroWidget): boolean {
  const flags = model.resolve(widget.dict.entries.get('F'))
  return typeof flags === 'number' && (flags & (HIDDEN | NO_VIEW)) !== 0
}

function widgetPage(model: PdfModel, pages: PageRecord[], widget: AcroWidget): PageRecord | undefined {
  const parent = widget.dict.entries.get('P')
  const named = isRef(parent) ? pages.find(({ record }) => record.object === parent.object) : undefined
  if (named || !widget.ref) return named
  return pages.find(({ record }) => {
    if (!isDict(record.value)) return false
    const annotations = model.resolve(record.value.entries.get('Annots'))
    return (
      Array.isArray(annotations) &&
      annotations.some((annotation) => isRef(annotation) && annotation.object === widget.ref!.object)
    )
  })
}

function removeWidgetAnnotation(model: PdfModel, page: PageRecord, widget: AcroWidget): void {
  if (!widget.ref || !isDict(page.record.value)) return
  const annotationsValue = page.record.value.entries.get('Annots')
  const annotations = model.resolve(annotationsValue)
  if (!Array.isArray(annotations)) return
  const filtered = annotations.filter((annotation) => !isRef(annotation) || annotation.object !== widget.ref!.object)
  if (filtered.length === annotations.length) return
  if (isRef(annotationsValue)) {
    const record = model.record(annotationsValue)
    if (record) {
      record.value = filtered
      model.markUpdated(record)
    }
  } else {
    page.record.value.entries.set('Annots', filtered)
    model.markUpdated(page.record)
  }
}

type Matrix = [number, number, number, number, number, number]
type Box = [number, number, number, number]

const UPRIGHT: Matrix = [1, 0, 0, 1, 0, 0]

function numbers(model: PdfModel, value: PdfValue | undefined, count: number): number[] | undefined {
  const items = model.resolve(value)
  if (!Array.isArray(items) || items.length !== count) return undefined
  const resolved = items.map((item) => model.resolve(item))
  return resolved.every((item): item is number => typeof item === 'number') ? resolved : undefined
}

function boundsAfter([a, b, c, d, e, f]: Matrix, [left, bottom, right, top]: Box): Box {
  const corners = [
    [left, bottom],
    [right, bottom],
    [left, top],
    [right, top],
  ].map(([x, y]) => [a * x! + c * y! + e, b * x! + d * y! + f] as const)
  const across = corners.map(([x]) => x)
  const up = corners.map(([, y]) => y)
  return [Math.min(...across), Math.min(...up), Math.max(...across), Math.max(...up)]
}

function placement(model: PdfModel, widget: AcroWidget, appearance: PdfRef): string | undefined {
  const place = rectangle(model, widget.dict.entries.get('Rect'))
  const entries = model.dict(appearance)?.entries
  const box = numbers(model, entries?.get('BBox'), 4) as Box | undefined
  if (!place || !box) return undefined
  const matrix = (numbers(model, entries?.get('Matrix'), 6) as Matrix | undefined) ?? UPRIGHT
  const drawn = boundsAfter(matrix, box)
  const width = drawn[2] - drawn[0]
  const height = drawn[3] - drawn[1]
  if (width === 0 || height === 0) return undefined
  const scaleX = (place[2] - place[0]) / width
  const scaleY = (place[3] - place[1]) / height
  if (scaleX === 0 || scaleY === 0) return undefined
  const transform = [scaleX, 0, 0, scaleY, place[0] - drawn[0] * scaleX, place[1] - drawn[1] * scaleY]
  return `${transform.map(serializeNumber).join(' ')} cm`
}

interface Drawing {
  fonts: PdfFontSet
  redraw: boolean
  resources?: PdfDict
}

function storedDrawing(model: PdfModel, field: AcroField, widget: AcroWidget): DrawnValue | undefined {
  const value = storedValue(model, field)
  if (field.type === 'text') {
    const text = textValue(value)
    return text ? drawnText(widget, text) : undefined
  }
  const items = (Array.isArray(value) ? value : [value]).flatMap((item) => textValue(model.resolve(item)) || [])
  if (items.length === 0) return undefined
  return choiceDrawing(widget.flags, choiceOptions(model, field), items.length === 1 ? items[0] : items).drawn
}

const withoutSpace = (text: string) => text.replace(/\s/g, '')

function hasFormatScript(model: PdfModel, field: AcroField, widget: AcroWidget): boolean {
  return [field.dict, widget.dict].some((dict) => model.dict(dict.entries.get('AA'))?.entries.has('F') === true)
}

type Shown = 'current' | 'blank' | 'outdated'

function shownBy(
  model: PdfModel,
  resources: PdfDict | undefined,
  field: AcroField,
  widget: AcroWidget,
  appearance: PdfRef,
  value: DrawnValue,
): Shown {
  try {
    const shown = scanAppearance(model, appearance, resources)
    if (shown.drawsMore || !shown.readable) return 'current'
    const text = withoutSpace(shown.text)
    if (text === '') return withoutSpace(value.text) === '' ? 'current' : 'blank'
    if (hasFormatScript(model, field, widget)) return 'current'
    const same =
      field.type === 'dropdown' && value.multiline
        ? value.text.split('\n').every((line) => text.includes(withoutSpace(line)))
        : text === withoutSpace(value.text)
    return same ? 'current' : 'outdated'
  } catch (error) {
    if (error instanceof PdfLimitError) throw error
    return 'current'
  }
}

function completeAppearance(model: PdfModel, drawing: Drawing, field: AcroField, widget: AcroWidget): void {
  const { fonts, redraw, resources } = drawing
  if (field.type === 'checkbox' || field.type === 'radio') {
    drawMissingButtonState(model, fonts, field, widget, shownState(model, field, widget) === onState(model, widget))
    return
  }
  if (field.type !== 'text' && field.type !== 'dropdown') return
  const present = normalAppearance(model, widget, undefined)
  if (present && !redraw) return
  const value = storedDrawing(model, field, widget)
  const stored = present && (value ? shownBy(model, resources, field, widget, present, value) : 'current')
  if (stored === 'current') return
  const box = widgetBox(model, widget)
  const layout = widgetLayout(model, field, widget, textDrawing(widget))
  const shown = value && layout && hasTextArea(layout) ? value : undefined
  if (!shown && !box?.background && !box?.border) return
  try {
    drawTextAppearance(model, fonts, field, widget, shown ?? { text: '', ...textDrawing(widget) })
  } catch (error) {
    if (stored !== 'outdated' || !(error instanceof PdfFieldFillError)) throw error
  }
}

function shownState(model: PdfModel, field: AcroField, widget: AcroWidget): string {
  const on = onState(model, widget)
  const own = model.resolve(widget.dict.entries.get('AS'))
  if (!isName(own)) return buttonState(model, field) === on ? on : 'Off'
  return declaredOnState(model, widget) === undefined && isSelectedState(own.value) ? on : own.value
}

/**
 * Burn AcroForm widget appearances into their pages and remove the interactive
 * form controls. A value the file brings no drawing for is drawn as filling
 * draws it. So is one whose drawing is blank or shows other text, in a file
 * that asks viewers to draw its values (`/NeedAppearances`). A drawing that
 * holds more than text, such as a barcode, always stays. A widget with no area
 * and one a viewer does not show (Hidden or NoView) are removed without being
 * drawn. PDFs without an AcroForm are returned unchanged.
 *
 * @throws {PdfFieldFillError} when a value with no drawing, or a blank one, cannot be drawn, naming its field.
 */
export async function flattenPdf(template: BinaryContent): Promise<Uint8Array> {
  const model = await PdfModel.load(template)
  const form = acroFields(model)
  if (!form) return new Uint8Array(template)

  const pages = documentPages(model)
  const fonts = PdfFontSet.create(model)
  const drawing: Drawing = {
    fonts,
    redraw: model.resolve(form.acroForm.entries.get('NeedAppearances')) === true,
    resources: model.dict(form.acroForm.entries.get('DR')),
  }
  let appearanceIndex = 0
  for (const field of form.fields) {
    for (const widget of field.widgets) {
      const page = widgetPage(model, pages, widget)
      if (!page) continue
      if (!hidden(model, widget)) {
        completeAppearance(model, drawing, field, widget)
        const appearance = normalAppearance(model, widget, shownState(model, field, widget))
        const transform = appearance && placement(model, widget, appearance)
        if (transform) {
          const name = addPageResource(model, page, 'XObject', `PdrA${appearanceIndex++}`, appearance)
          appendPageContent(
            model,
            page,
            model.addObject({ kind: 'dict', entries: new Map() }, encodeLatin1(`q\n${transform}\n/${name} Do\nQ`)),
          )
        }
      }
      removeWidgetAnnotation(model, page, widget)
    }
  }
  fonts.finish()

  const catalog = form.catalogRef ? model.record(form.catalogRef) : undefined
  if (catalog && isDict(catalog.value)) {
    catalog.value.entries.delete('AcroForm')
    model.markUpdated(catalog)
  }
  return model.save()
}
