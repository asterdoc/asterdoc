/**
 * Authoring check that a form's PDF layers can be filled.
 *
 * Filling misses a binding whose key is not an AcroForm field of the template,
 * and fails when a value cannot fit its PDF text field at the minimum font
 * size, or has more characters than a comb field has boxes. `validateLayers()`
 * runs these checks on each file-backed PDF layer of a form, so an artifact
 * whose declarations allow such a value is reported before any data is filled.
 */

import type { StandardSchemaV1 } from '@standard-schema/spec'
import type { Bindings, FileLayer, Form, Resolver } from '@asterdoc/types'
import { isPdfMimeType } from '@asterdoc/schemas'
import { parseBinding, PdfBindingSyntaxError, resolveLayerBindings } from '@asterdoc/render'
import {
  checkPdfBindingChains,
  checkPdfBindingChoices,
  checkPdfBindingFit,
  findPdfLabelCollisions,
  inspectAcroFormFields,
  PdfModel,
  type PdfBindingFitIssue,
  type PdfFieldInfo,
} from '@asterdoc/render/pdf'
import { layerBindingPath } from './layer-binding-path'
import { pdfLocaleWordIssues } from './locale-words'

/** A validation issue with the severity the validation model gives it. */
/**
 * What a layer issue is about, a stable name to count or fold warnings by:
 * a value the PDF's checkbox, radio group or dropdown has no state or option
 * for (`pdf-unknown-option`), a fillable PDF layer that maps no fields
 * (`pdf-no-bindings`), a PDF binding whose value may not fit (`pdf-fit-overflow`,
 * `pdf-fit-comb-length`, `pdf-fit-max-length`, and `pdf-fit-unbounded` for a
 * number with no min or max; free text is not held to its box), labels a
 * PDF read cannot tell apart, a place default that does not normalize, an
 * uncoded address `.country` or `.region` compared against a string literal
 * (`address-code-comparison`), a person printed family-first, a list or
 * multiselect with a least count but no `required`, and a locale with no
 * built-in words for a value a layer prints (`locale-words`).
 */
export const LAYER_ISSUE_CODES = [
  'pdf-unknown-option',
  'pdf-no-bindings',
  'pdf-fit-overflow',
  'pdf-fit-comb-length',
  'pdf-fit-max-length',
  'pdf-fit-unbounded',
  'pdf-label-collision',
  'place-format-default',
  'address-code-comparison',
  'person-family-first',
  'list-presence',
  'locale-words',
] as const

/** One of {@link LAYER_ISSUE_CODES}. */
export type LayerIssueCode = (typeof LAYER_ISSUE_CODES)[number]

export interface LayerValidationIssue extends StandardSchemaV1.Issue {
  readonly severity: 'error' | 'warning'
  /** What the issue is about. Every warning has one. */
  readonly code?: LayerIssueCode
}

export type PdfModelLoader = (path: string, bytes: Uint8Array) => Promise<PdfModel>

function issueFor(key: string, layer: FileLayer, issue: PdfBindingFitIssue): LayerValidationIssue {
  return {
    message: `Layer "${key}", PDF field "${issue.field}" (bound to ${issue.paths.join(', ')}): ${issue.message}`,
    path: layerBindingPath(key, layer, issue.field),
    severity: issue.severity,
    code: `pdf-fit-${issue.reason}`,
  }
}

function validSyntaxBindings(bindings: Bindings | undefined): Bindings | undefined {
  if (!bindings) return undefined
  const valid: Bindings = {}
  const owners = new Map<string, string>()
  for (const [key, value] of Object.entries(bindings)) {
    let parsed
    try {
      parsed = parseBinding(value)
    } catch (error) {
      if (error instanceof PdfBindingSyntaxError) continue
      throw error
    }
    const targets = parsed.continuesIn ?? []
    const conflicts = targets.some((target) => target === key || Object.hasOwn(bindings, target) || owners.has(target))
    if (conflicts) continue
    for (const target of targets) owners.set(target, key)
    valid[key] = value
  }
  return valid
}

function readFailure(key: string, what: string, path: string, error: unknown): LayerValidationIssue {
  return {
    message: `Layer "${key}" ${what} could not be read from "${path}": ${error instanceof Error ? error.message : String(error)}`,
    path: ['layers', key],
    severity: 'error',
  }
}

function bindingTargets(value: Bindings[string]): readonly string[] {
  try {
    return parseBinding(value).continuesIn ?? []
  } catch (error) {
    if (error instanceof PdfBindingSyntaxError) return []
    throw error
  }
}

/**
 * Each binding key or continuation target that names no AcroForm field of the
 * layer's template. A key the layer reuses through `bindingsFrom` is reported
 * at its `bindingsFrom`.
 */
function unknownBindingKeys(
  layerKey: string,
  layer: FileLayer,
  fields: readonly PdfFieldInfo[],
  bindings: Bindings,
): LayerValidationIssue[] {
  const names = fields.map((field) => field.name)
  const known = new Set(names)
  const available = names.length > 0 ? `Its fields are: ${names.join(', ')}.` : 'It has no AcroForm fields.'
  const reused = layer.bindings ? undefined : layer.bindingsFrom
  const issues: LayerValidationIssue[] = []
  for (const [bindingKey, value] of Object.entries(bindings)) {
    const path = reused ? ['layers', layerKey, 'bindingsFrom'] : ['layers', layerKey, 'bindings', bindingKey]
    if (!known.has(bindingKey)) {
      issues.push({
        message: `Layer "${layerKey}", binding "${bindingKey}"${reused ? ` (from layer "${reused}")` : ''}: "${bindingKey}" is not an AcroForm field in "${layer.path}". ${available}`,
        path,
        severity: 'error',
      })
    }
    for (const target of bindingTargets(value)) {
      if (known.has(target)) continue
      issues.push({
        message: `Layer "${layerKey}", binding "${bindingKey}"${reused ? ` (from layer "${reused}")` : ''}: continuesIn target "${target}" is not an AcroForm field in "${layer.path}". ${available}`,
        path,
        severity: 'error',
      })
    }
  }
  return issues
}

function pagesOf(widgets: PdfFieldInfo['widgets']): string {
  const pages = [...new Set(widgets.flatMap((widget) => (widget.page === undefined ? [] : [widget.page])))].sort(
    (a, b) => a - b,
  )
  if (pages.length === 0) return 'on pages the PDF does not name'
  if (pages.length === 1) return widgets.length === 2 ? `both on page ${pages[0]}` : `all on page ${pages[0]}`
  return `on pages ${pages.slice(0, -1).join(', ')} and ${pages.at(-1)}`
}

function repeatedFieldIssues(
  layerKey: string,
  layer: FileLayer,
  fields: readonly PdfFieldInfo[],
  bindings: Bindings,
): LayerValidationIssue[] {
  const byName = new Map(fields.map((field) => [field.name, field]))
  const reused = layer.bindings ? undefined : layer.bindingsFrom
  const issues: LayerValidationIssue[] = []
  for (const [bindingKey, value] of Object.entries(bindings)) {
    const path = reused ? ['layers', layerKey, 'bindingsFrom'] : ['layers', layerKey, 'bindings', bindingKey]
    for (const fieldName of [bindingKey, ...bindingTargets(value)]) {
      const field = byName.get(fieldName)
      if (!field || (field.type !== 'text' && field.type !== 'dropdown') || field.widgets.length < 2) continue
      issues.push({
        message: `Layer "${layerKey}", binding "${bindingKey}"${reused ? ` (from layer "${reused}")` : ''}: the PDF field "${fieldName}" in "${layer.path}" has ${field.widgets.length} widgets, ${pagesOf(field.widgets)}, and a value prints in every one of them. Split the field in the PDF into one field per widget, so each place takes its own value.`,
        path,
        severity: 'error',
      })
    }
  }
  return issues
}

function templateFieldIssues(
  layerKey: string,
  layer: FileLayer,
  fields: readonly PdfFieldInfo[],
  bindings: Bindings,
): LayerValidationIssue[] {
  const byName = new Map(fields.map((field) => [field.name, field]))
  const reused = layer.bindings ? undefined : layer.bindingsFrom
  const issues: LayerValidationIssue[] = []
  for (const [bindingKey, value] of Object.entries(bindings)) {
    const field = byName.get(bindingKey)
    if (!field) continue
    let parsed
    try {
      parsed = parseBinding(value)
    } catch (error) {
      if (error instanceof PdfBindingSyntaxError) continue
      throw error
    }
    const template = parsed.template
    if (!template) continue
    const hasChain = (parsed.continuesIn?.length ?? 0) > 0
    const problem =
      field.type !== 'text'
        ? `a template fills a text field, and "${bindingKey}" is a ${field.type} field in "${layer.path}"`
        : template.lineBreak && !field.multiline && !hasChain
          ? `the template has a line break, and "${bindingKey}" is a single-line field in "${layer.path}", which prints it as a space; a line break starts a new line only in a multi-line field`
          : undefined
    if (!problem) continue
    issues.push({
      message: `Layer "${layerKey}", binding "${bindingKey}"${reused ? ` (from layer "${reused}")` : ''}: ${problem}.`,
      path: reused ? ['layers', layerKey, 'bindingsFrom'] : ['layers', layerKey, 'bindings', bindingKey],
      severity: 'error',
    })
  }
  return issues
}

function isFillablePdfField(field: PdfFieldInfo): boolean {
  return field.type !== 'signature' && field.type !== 'button' && field.type !== 'unknown'
}

function noBindingsIssue(
  form: Form,
  layerKey: string,
  layer: FileLayer,
  fields: readonly PdfFieldInfo[],
  bindings: Bindings | undefined,
  skip: boolean,
): LayerValidationIssue | undefined {
  if (skip) return undefined
  const formFields = form.fields ?? {}
  const formParties = form.parties ?? {}
  if (Object.keys(formFields).length === 0 && Object.keys(formParties).length === 0) return undefined
  const fillable = fields.filter(isFillablePdfField)
  if (fillable.length === 0) return undefined
  const noun = fillable.length === 1 ? 'fillable PDF field' : 'fillable PDF fields'
  if (bindings !== undefined) {
    if (Object.keys(bindings).length > 0) return undefined
    return {
      message: `Layer "${layerKey}" has empty bindings, so none of the ${fillable.length} ${noun} in "${layer.path}" will be filled.`,
      path: layerBindingPath(layerKey, layer),
      severity: 'warning',
      code: 'pdf-no-bindings',
    }
  }
  const fillableNames = new Set(fillable.map((field) => field.name))
  const hasImplicitMatch = Object.entries(formFields).some(
    ([id, definition]) => definition.type !== 'fieldset' && fillableNames.has(id),
  )
  if (hasImplicitMatch) return undefined
  return {
    message: `Layer "${layerKey}" has no bindings and none of the form's top-level field ids match the ${fillable.length} ${noun} in "${layer.path}", so rendering leaves the PDF blank. Add a "bindings" map, or set "bindings": {} to leave it unfilled on purpose.`,
    path: ['layers', layerKey],
    severity: 'error',
    code: 'pdf-no-bindings',
  }
}

/**
 * Check every file-backed PDF layer of a form: each binding key must name an
 * AcroForm field of the template, a fillable PDF layer with no bindings and no
 * matching top-level field ids is an error (while an explicit `{}` is a
 * warning), a template binding must fill a text field and break lines only in
 * a multi-line one, and each binding to a text field must fit its box for
 * every value the bound field accepts, as the layer's format prints it. Each
 * binding to a checkbox, radio group or dropdown must give only values it has
 * a state or option for. An unknown key, a template its field cannot print, a
 * value with no state or option, and a value that cannot fit are errors; a
 * number with no min or max, and labels the format prints that reading the PDF
 * back cannot tell apart, are warnings.
 * A template that cannot be read is skipped: `validateFileReferences` reports it.
 * `checked` names each layer whose checks ran.
 */
export async function validatePdfLayers(
  form: Form,
  resolver: Resolver,
  loadPdfModel?: PdfModelLoader,
  skippedNoBindingsLayers?: ReadonlySet<string>,
): Promise<{ issues: LayerValidationIssue[]; checked: string[] }> {
  const layers = form.layers ?? {}
  const issues: LayerValidationIssue[] = []
  const checked: string[] = []
  const models = new Map<string, Promise<PdfModel>>()
  const getModel: PdfModelLoader =
    loadPdfModel ??
    ((path, bytes) => {
      let pending = models.get(path)
      if (!pending) {
        pending = PdfModel.load(bytes)
        models.set(path, pending)
      }
      return pending
    })
  for (const [key, layer] of Object.entries(layers)) {
    if (layer.kind !== 'file' || !isPdfMimeType(layer.mimeType)) continue
    const fileLayer = layer as FileLayer
    const font = typeof fileLayer.font === 'object' ? fileLayer.font : undefined
    const standardFont = typeof fileLayer.font === 'string' ? fileLayer.font : undefined
    let template: Uint8Array
    try {
      template = await resolver.read(fileLayer.path)
    } catch {
      continue
    }
    let layerFont: { bytes: Uint8Array; source: string } | undefined
    if (font) {
      try {
        layerFont = { bytes: await resolver.read(font.path), source: font.path }
      } catch (error) {
        issues.push(readFailure(key, 'font', font.path, error))
        continue
      }
    }
    try {
      const bindings = resolveLayerBindings(layers, layer)
      const model = await getModel(fileLayer.path, template)
      const fields = await inspectAcroFormFields(template, {
        includeButton: true,
        includeSignature: true,
        model,
      })
      const unmapped = noBindingsIssue(
        form,
        key,
        fileLayer,
        fields,
        bindings,
        Boolean(skippedNoBindingsLayers?.has(key)),
      )
      if (unmapped) issues.push(unmapped)
      if (bindings) {
        issues.push(
          ...unknownBindingKeys(key, fileLayer, fields, bindings),
          ...repeatedFieldIssues(key, fileLayer, fields, bindings),
          ...templateFieldIssues(key, fileLayer, fields, bindings),
          ...pdfLocaleWordIssues(
            form,
            key,
            fileLayer,
            bindings,
            new Set(fields.filter((field) => field.type === 'text').map((field) => field.name)),
          ).map((issue) => ({ ...issue, severity: 'warning' as const, code: 'locale-words' as const })),
        )
      }
      const parseableBindings = validSyntaxBindings(bindings)
      const chainIssues = await checkPdfBindingChains({
        template,
        model,
        bindings: parseableBindings,
        ...(layerFont && { layerFont }),
        ...(standardFont && { standardFont }),
      })
      const reusedLayer = fileLayer.bindings ? undefined : fileLayer.bindingsFrom
      issues.push(
        ...chainIssues.map((issue) => ({
          message: `Layer "${key}", binding "${issue.field}"${reusedLayer ? ` (from layer "${reusedLayer}")` : ''}: ${issue.message}.`,
          path: layerBindingPath(key, fileLayer, issue.field),
          severity: 'error' as const,
        })),
      )
      const choices = await checkPdfBindingChoices({ template, model, form, bindings: parseableBindings })
      issues.push(
        ...choices.map((choice) => ({
          message: `Layer "${key}", PDF field "${choice.field}": ${choice.message}. Make the values of the field and of the PDF the same, or bind each option to its own checkbox, as "field:option".`,
          path: layerBindingPath(key, fileLayer, choice.field),
          severity: 'error' as const,
          code: 'pdf-unknown-option' as const,
        })),
      )
      const found = await checkPdfBindingFit({
        template,
        model,
        form,
        bindings: parseableBindings,
        ...(layerFont && { layerFont }),
        ...(standardFont && { standardFont }),
        ...(fileLayer.format && { format: fileLayer.format }),
      })
      issues.push(...found.map((issue) => issueFor(key, fileLayer, issue)))
      issues.push(
        ...findPdfLabelCollisions({
          form,
          bindings: parseableBindings,
          ...(fileLayer.format && { format: fileLayer.format }),
        }).map((collision) => ({
          message: `Layer "${key}", PDF field "${collision.field}": ${collision.message}`,
          path: layerBindingPath(
            key,
            fileLayer,
            collision.field,
            fileLayer.format ? ['layers', key, 'format'] : ['layers', key],
          ),
          severity: 'warning' as const,
          code: 'pdf-label-collision' as const,
        })),
      )
      checked.push(key)
    } catch (error) {
      issues.push({
        message: `Layer "${key}" could not be checked: ${error instanceof Error ? error.message : String(error)}`,
        path: ['layers', key],
        severity: 'error',
      })
    }
  }
  return { issues, checked }
}
