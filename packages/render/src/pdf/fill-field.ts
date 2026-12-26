import {
  buttonChoices,
  choiceDrawing,
  choiceOptions,
  drawnText,
  onState,
  type AcroField,
  type AcroWidget,
  type DrawnValue,
} from './acroform'
import { acroChainBoxes } from './chain-boxes'
import { drawableText } from './drawable-text'
import type { PdfFontSet } from './drawing-fonts'
import { chainPlacement } from './field-appearance'
import { assertSelectable, selectedState } from './field-value'
import { type PdfModel, type PdfValue } from './syntax'
import { encodeTextString } from './text-string'
import { drawMissingButtonState, drawTextAppearance } from './widget-appearance'

function store(model: PdfModel, field: AcroField, value: PdfValue): void {
  for (const holder of field.holders) {
    holder.dict.entries.set('V', value)
    if (holder.ref) model.markUpdated(holder.ref)
  }
}

function drawEveryWidget(
  model: PdfModel,
  fonts: PdfFontSet,
  field: AcroField,
  drawn: (widget: AcroWidget) => DrawnValue,
): void {
  field.widgets.forEach((widget) => drawTextAppearance(model, fonts, field, widget, drawn(widget)))
}

function setText(model: PdfModel, fonts: PdfFontSet, field: AcroField, value: unknown): void {
  const text = String(value)
  store(model, field, encodeTextString(text))
  drawEveryWidget(model, fonts, field, (widget) => drawnText(widget, text))
}

function setChoice(model: PdfModel, fonts: PdfFontSet, field: AcroField, value: unknown): void {
  const options = choiceOptions(model, field)
  assertSelectable(field.name, field.flags, options, value)
  const { multiSelect, selected } = choiceDrawing(field.flags, options, value)
  const stored = selected.map(encodeTextString)
  store(model, field, multiSelect && stored.length !== 1 ? stored : (stored[0] ?? ''))
  const indices = selected.map((item) => options.findIndex((option) => option.value === item))
  const known = indices.length > 0 && indices.every((index) => index >= 0)
  const order = [...new Set(indices)].sort((left, right) => left - right)
  for (const holder of field.holders) {
    if (known) holder.dict.entries.set('I', order)
    else holder.dict.entries.delete('I')
  }
  drawEveryWidget(model, fonts, field, (widget) => choiceDrawing(widget.flags, options, value).drawn)
}

function setButton(model: PdfModel, fonts: PdfFontSet, field: AcroField, value: unknown): void {
  const selected = selectedState(field.name, buttonChoices(model, field), value)
  store(model, field, { kind: 'name', value: selected ?? 'Off' })
  for (const widget of field.widgets) {
    const on = selected !== undefined && onState(model, widget) === selected
    widget.dict.entries.set('AS', { kind: 'name', value: on ? selected : 'Off' })
    if (widget.ref) model.markUpdated(widget.ref)
    if (on) drawMissingButtonState(model, fonts, field, widget, true)
  }
}

export function setAcroFieldValue(model: PdfModel, fonts: PdfFontSet, field: AcroField, value: unknown): void {
  if (field.type === 'text') setText(model, fonts, field, value)
  else if (field.type === 'dropdown') setChoice(model, fonts, field, value)
  else if (field.type === 'checkbox' || field.type === 'radio') setButton(model, fonts, field, value)
}

export function setAcroFieldChainValue(
  model: PdfModel,
  fonts: PdfFontSet,
  fields: readonly AcroField[],
  value: unknown,
): void {
  const primary = fields[0]!
  const boxes = acroChainBoxes(model, fields)
  const text = String(value)
  const font = fonts.select(primary.name, text)
  const placed = chainPlacement(boxes, text, font, (raw) => drawableText(raw, (ch) => font.covers(ch)))
  fields.forEach((field, index) => {
    const part = placed.parts[index] ?? { value: '', lines: [] }
    store(model, field, encodeTextString(part.value))
    field.widgets.forEach((widget) =>
      drawTextAppearance(model, fonts, field, widget, drawnText(widget, part.value), {
        size: placed.size,
        lines: part.lines,
      }),
    )
  })
}
