import type { Bindings, StandardPdfFont } from '@asterdoc/types'
import { bindingFonts, parseBinding, PdfBindingSyntaxError } from '../layer-bindings'
import { acroFields, isPasswordField, textDrawing, type AcroField } from './acroform'
import { PdfFontSet, type PdfFont } from './drawing-fonts'
import { boxFitsMinimumLine, PdfFieldFillError, sizeFloor, type ChainBox, type FieldLayout } from './field-appearance'
import type { FieldProfile } from './print-profile'
import { PdfModel } from './syntax'
import { widgetLayout } from './widget-box'

export function buildChainBox(
  name: string,
  type: string,
  flags: number,
  widgetCount: number,
  layouts: readonly FieldLayout[],
  maxLength: number | undefined,
): ChainBox {
  if (type !== 'text') {
    throw new PdfFieldFillError(
      name,
      'overflow',
      {},
      `continuesIn requires text fields, but "${name}" is a ${type} field`,
    )
  }
  if (isPasswordField(flags)) {
    throw new PdfFieldFillError(name, 'overflow', {}, `continuesIn cannot be used on password field "${name}"`)
  }
  if (widgetCount > 1) {
    throw new PdfFieldFillError(
      name,
      'overflow',
      {},
      `continuesIn requires single-widget text fields, but "${name}" has ${widgetCount} widgets`,
    )
  }
  const layout = layouts[0]
  if (!layout) {
    throw new PdfFieldFillError(name, 'overflow', {}, `cannot measure box "${name}" for continuesIn`)
  }
  if (layout.comb !== undefined && layout.comb > 0 && !layout.multiline) {
    throw new PdfFieldFillError(name, 'overflow', {}, `continuesIn cannot be used on comb field "${name}"`)
  }
  return {
    layout,
    ...(maxLength !== undefined && maxLength > 0 && { maxLength }),
  }
}

export function acroChainBox(model: PdfModel, field: AcroField): ChainBox {
  const layouts =
    field.type === 'text'
      ? field.widgets
          .map((widget) => widgetLayout(model, field, widget, textDrawing(widget)))
          .filter((layout): layout is NonNullable<typeof layout> => layout !== undefined)
      : []
  const flags = field.widgets.reduce((mask, widget) => mask | widget.flags, field.flags)
  return buildChainBox(field.name, field.type, flags, field.widgets.length, layouts, field.maxLength)
}

export function acroChainBoxes(model: PdfModel, fields: readonly AcroField[]): ChainBox[] {
  return fields.map((field) => acroChainBox(model, field))
}

export function profileChainBoxes(fields: readonly FieldProfile[]): ChainBox[] {
  return fields.map((field) => {
    const flags = field.widgets.reduce((mask, widget) => mask | widget.flags, field.flags)
    return buildChainBox(field.name, field.type, flags, field.widgetCount, field.textLayouts, field.maxLength)
  })
}

export function chainMaxLength(boxes: readonly ChainBox[]): number | undefined {
  if (boxes.length === 0) return undefined
  let total = 0
  for (const box of boxes) {
    if (box.maxLength === undefined || box.maxLength <= 0) return undefined
    total += box.maxLength
  }
  return total
}

/** One structural problem in a PDF layer's `continuesIn` chain. */
export interface PdfBindingChainIssue {
  /** The primary binding key declaring `continuesIn`. */
  field: string
  /** The problematic AcroForm field name (the primary or one of its continuation targets). */
  target: string
  /** Human-readable explanation of why the chain cannot render. */
  message: string
}

/** Options for {@link checkPdfBindingChains}. */
export interface CheckPdfBindingChainsOptions {
  template: Uint8Array
  model?: PdfModel
  bindings?: Bindings
  layerFont?: PdfFont
  standardFont?: StandardPdfFont
}

/**
 * Validate every `continuesIn` chain against the PDF template's AcroForm
 * fields: each field in the chain (primary and continuation targets) must be a
 * single-widget, non-comb text field tall and wide enough to hold at least one
 * line of text at its minimum font size.
 */
export async function checkPdfBindingChains({
  template,
  model: preloadedModel,
  bindings,
  layerFont,
  standardFont,
}: CheckPdfBindingChainsOptions): Promise<PdfBindingChainIssue[]> {
  if (!bindings) return []
  const model = preloadedModel ?? (await PdfModel.load(template))
  const acro = acroFields(model)
  if (!acro) return []
  const byName = new Map(acro.fields.map((field) => [field.name, field]))
  const fonts = PdfFontSet.create(model, {
    layerFont,
    ...(standardFont && { standard: standardFont }),
    fieldFonts: bindingFonts(bindings),
  })
  const issues: PdfBindingChainIssue[] = []
  for (const [bindingKey, value] of Object.entries(bindings)) {
    let parsed
    try {
      parsed = parseBinding(value)
    } catch (error) {
      if (error instanceof PdfBindingSyntaxError) continue
      throw error
    }
    if (!parsed.continuesIn || parsed.continuesIn.length === 0) continue
    const chainNames = [bindingKey, ...parsed.continuesIn]
    for (const targetName of chainNames) {
      const field = byName.get(targetName)
      if (!field) continue
      if (field.type !== 'text') {
        issues.push({
          field: bindingKey,
          target: targetName,
          message: `continuesIn requires text fields, but "${targetName}" is a ${field.type} field`,
        })
        continue
      }
      const fieldFlags = field.widgets.reduce((mask, widget) => mask | widget.flags, field.flags)
      if (isPasswordField(fieldFlags)) {
        issues.push({
          field: bindingKey,
          target: targetName,
          message: `continuesIn cannot be used on password field "${targetName}"`,
        })
        continue
      }
      if (field.widgets.length > 1) continue
      const layout = field.widgets[0]
        ? widgetLayout(model, field, field.widgets[0], textDrawing(field.widgets[0]))
        : undefined
      if (!layout) {
        issues.push({
          field: bindingKey,
          target: targetName,
          message: `cannot measure box "${targetName}" for continuesIn`,
        })
        continue
      }
      if (layout.comb !== undefined && layout.comb > 0 && !layout.multiline) {
        issues.push({
          field: bindingKey,
          target: targetName,
          message: `continuesIn cannot be used on comb field "${targetName}"`,
        })
        continue
      }
      const font = fonts.select(bindingKey, 'A')
      if (!boxFitsMinimumLine(layout, font)) {
        const floor = sizeFloor(layout)
        issues.push({
          field: bindingKey,
          target: targetName,
          message: `box "${targetName}" is too small to hold a line of text at the minimum size of ${floor} pt`,
        })
      }
    }
  }
  return issues
}
