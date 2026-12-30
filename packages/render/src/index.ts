import type {
  Formatter,
  FormatterProgressivePolicy,
  AsterdocRenderer,
  RendererLayer,
  RenderRequest,
} from '@asterdoc/types'
import type { DocxSignatureOptions } from './docx/signatures'

import type { TextSignatureOptions } from './text/signatures'
import type { TemplateExpressionOptions } from './template/context'

export type { PdfFont } from './pdf/drawing-fonts'
export { getPath, pathSegments } from './path'
export {
  assertBindingFormats,
  bindingContinuesInProblem,
  bindingFormatProblem,
  bindingPartProblem,
  containsMask,
  fieldDefinition,
  isOptionTest,
  joinedBindingTemplate,
  layerPrintProblems,
  parseBinding,
  parseBindings,
  PdfBindingKeyError,
  PdfBindingSyntaxError,
  PdfPrintRuleError,
  resolveLayerBindings,
  splitPartIndex,
  type LayerBindingsSpec,
  type LayerPrintProblem,
  type ParsedLayerBinding,
  type ParsedPdfBinding,
  type PdfBindingPart,
} from './layer-bindings'
export type { BindingTemplate, BindingTemplatePiece, BindingTemplateSlot } from './template/binding'
export { formatFieldOptions, formatterFor, hasNewFormatOptions, mergeFormats } from './presentation'
export { printedDefPaths } from './parts/def-prints'
export { printValuePart } from './parts/print'
export { ALL_VALUE_PARTS, UNSUPPORTED_PART, VALUE_PARTS } from './parts/rules'
export { defaultFormatter } from './default-formatter'
export { IDENTIFIER_MEMBERS, isSensitiveField, isSensitivePath, redactedValue } from './sensitive'
export { FORMAT_MODIFIER_RULES, formatModifiers, formatProblem } from './template/format-modifiers'
export type { FormatModifier, FormatModifierRule, ModifierLiteral, ModifierTarget } from './template/format-modifiers'
export { patternMatchesMask } from './pdf/pattern-bounds'
export type { PatternMaskMatch } from './pdf/pattern-bounds'

/** Options shared by the MIME-selected rendering engines. */
export interface CreateLayerRendererOptions {
  formatter?: Formatter
  progressive?: FormatterProgressivePolicy
  textSignatureOptions?: TextSignatureOptions
  docxSignatureOptions?: DocxSignatureOptions
  /** Host-configured functions text and DOCX templates and PDF binding templates can call, with their signatures. */
  expressions?: Pick<TemplateExpressionOptions, 'functions' | 'signatures'>
}

const DOCX_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

function unsupportedMimeType(template: RendererLayer): never {
  const mimeType = template.mimeType ?? '(missing)'
  throw new Error(
    `Unsupported render layer MIME type: ${mimeType}. ` +
      'Use @asterdoc/render/text, @asterdoc/render/pdf, or @asterdoc/render/docx for an explicit renderer.',
  )
}

/**
 * The engines here render a payload the layer carries. A layer that only names
 * its content, as a React composition does, belongs to a renderer registered
 * for its MIME type, and reaching this one means none was.
 *
 * Checked per engine rather than up front, so an unsupported MIME type is still
 * reported as unsupported: that is the more useful of the two answers, and a
 * content-free layer of a type nothing here renders is both.
 */
function requireContent(template: RendererLayer): void {
  if (template.content !== undefined) return
  const mimeType = template.mimeType ?? '(missing)'
  throw new Error(
    `Render layer of MIME type ${mimeType} carries no content. ` +
      'Layers that name their content instead of carrying it render through a renderer ' +
      'registered for their MIME type; pass one in the `renderers` option.',
  )
}

/**
 * Render a document layer with the engine selected from `template.mimeType`.
 *
 * The selected renderer is imported only when it is needed. Import a format
 * subpath directly when an application needs format-specific operations.
 */
export function createLayerRenderer(
  options: CreateLayerRendererOptions = {},
): AsterdocRenderer<RendererLayer, string | Uint8Array> {
  return {
    id: 'render-layer',
    async render(request: RenderRequest<RendererLayer>): Promise<string | Uint8Array> {
      const mimeType = request.template.mimeType?.toLowerCase()

      if (mimeType === 'text/plain' || mimeType === 'text/markdown' || mimeType === 'text/html') {
        requireContent(request.template)
        const { textRenderer } = await import('./text')
        return textRenderer({
          formatter: options.formatter,
          progressive: options.progressive,
          signatureOptions: options.textSignatureOptions,
          expressions: options.expressions,
        }).render(request as never)
      }

      if (mimeType === 'application/pdf') {
        requireContent(request.template)
        const { pdfRenderer } = await import('./pdf')
        return pdfRenderer({
          formatter: options.formatter,
          expressions: options.expressions,
        }).render(request as never)
      }

      if (mimeType === DOCX_MIME_TYPE) {
        requireContent(request.template)
        const { docxRenderer } = await import('./docx')
        return docxRenderer({
          formatter: options.formatter,
          signatureOptions: options.docxSignatureOptions,
          expressions: options.expressions,
        }).render(request as never)
      }

      return unsupportedMimeType(request.template)
    },
  }
}
