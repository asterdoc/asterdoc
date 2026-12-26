/**
 * Authoring check of a form's PDF layer bindings against the form.
 *
 * A PDF layer's `bindings` map AcroForm field names (keys) to Asterdoc paths
 * (values). Rendering refuses a value it cannot parse or that names no path
 * the form declares, so `validate()` reports each one first. An inverted binding, with a field
 * name in the value position, is the common case. A binding object's format or
 * part where it cannot apply, such as on an option test, is reported too. A
 * template binding is checked as a text layer's template is: every expression
 * and format modifier, against the form's type environment.
 */

import type { StandardSchemaV1 } from '@standard-schema/spec'
import { isPdfMimeType } from '@asterdoc/schemas'
import type { BindingValue, Form } from '@asterdoc/types'
import { parseMask } from '@asterdoc/format'
import {
  bindingContinuesInProblem,
  bindingFormatProblem,
  bindingPartProblem,
  fieldDefinition,
  layerPrintProblems,
  parseBinding,
  PdfBindingSyntaxError,
  resolveLayerBindings,
  splitPartIndex,
  type ParsedPdfBinding,
} from '@asterdoc/render'
import {
  ArtifactFieldFormatError,
  checkTextTemplate,
  formValueResolver,
  validateFieldBindings,
  type TemplateCheckOptions,
  type TemplateDiagnostic,
} from '@asterdoc/render/text'
import type { TypeEnv } from '@asterdoc/expr'
import { buildTemplateTypeEnvironment, type TemplateArtifact } from '@/logic/design-time/validation/validate-templates'

interface TemplateChecks {
  env(): TypeEnv
  options: TemplateCheckOptions
}

function templateChecks(form: Form): TemplateChecks {
  let env: TypeEnv | undefined
  return {
    env: () => (env ??= buildTemplateTypeEnvironment(form as unknown as TemplateArtifact)),
    options: { values: formValueResolver(form) },
  }
}

function templateProblem(diagnostic: TemplateDiagnostic): string {
  const where = diagnostic.position ? ` at line ${diagnostic.position.line}, column ${diagnostic.position.column}` : ''
  const expression = diagnostic.expression === undefined ? '' : ` in {{${diagnostic.expression}}}`
  return `Template error${where}${expression}: ${diagnostic.message.replace(/\.$/, '')}`
}

function bindingProblems(form: Form, bindingKey: string, value: BindingValue, checks: TemplateChecks): string[] {
  let parsed: ParsedPdfBinding
  try {
    parsed = parseBinding(value)
  } catch (error) {
    if (!(error instanceof PdfBindingSyntaxError)) throw error
    return [error.message.replace(/\.$/, '')]
  }
  if (parsed.template)
    return checkTextTemplate(parsed.template.source, checks.env(), checks.options)
      .filter((diagnostic) => diagnostic.code !== 'print')
      .map(templateProblem)
  for (const { source } of parsed.parts) {
    try {
      validateFieldBindings(form, { [bindingKey]: source })
    } catch (error) {
      if (!(error instanceof ArtifactFieldFormatError)) throw error
      const detail = (error.issues[0]?.message ?? error.message).replace(/\.$/, '')
      return [`"${source}" is not a known Asterdoc path (${detail})`]
    }
  }
  const problem =
    bindingFormatProblem(form, parsed) ?? bindingPartProblem(form, parsed) ?? bindingContinuesInProblem(form, parsed)
  const found = problem
    ? `Binding ${JSON.stringify(parsed.path)} ${problem}`
    : (maskGroupProblem(form, parsed) ?? defOptionProblem(form, parsed))
  return found ? [found] : []
}

function defOptionProblem(form: Form, parsed: ParsedPdfBinding): string | undefined {
  for (const part of parsed.parts) {
    if (part.qualifier === undefined || splitPartIndex(part.qualifier) !== undefined || !part.path.startsWith('defs.'))
      continue
    const name = part.path.slice('defs.'.length)
    if (form.defs?.[name]?.type === 'boolean') continue
    return `Binding ${JSON.stringify(parsed.path)} tests the option ${JSON.stringify(part.qualifier)} of the computed value ${part.path}, and a box bound so never prints: only an enum or multiselect field has options. Bind the box to a boolean def instead, such as { "type": "boolean", "value": "<the expression of ${name}> == '${part.qualifier}'" }`
  }
  return undefined
}

function maskGroupProblem(form: Form, parsed: ParsedPdfBinding): string | undefined {
  for (const part of parsed.parts) {
    const index = part.qualifier === undefined ? undefined : splitPartIndex(part.qualifier)
    const field = index === undefined ? undefined : fieldDefinition(form, part.path)
    if (index === undefined || field?.type !== 'text' || field.mask === undefined) continue
    const groups = parseMask(field.mask).groups.length
    if (index >= groups)
      return `"${part.source}:${part.qualifier}" names group ${index + 1}, but the mask ${field.mask} has ${groups} group${groups === 1 ? '' : 's'}`
  }
  return undefined
}

/**
 * Check that every value of every PDF layer's own `bindings` parses, names
 * only Asterdoc paths the form declares, sets no format or part where it
 * cannot apply, and, for a template, holds only expressions and format
 * modifiers that check against the form.
 * A layer reusing bindings through `bindingsFrom` is checked where the
 * bindings are declared.
 */
export function validatePdfBindingPaths(form: Form): StandardSchemaV1.Issue[] {
  const issues: StandardSchemaV1.Issue[] = []
  const checks = templateChecks(form)
  for (const [layerKey, layer] of Object.entries(form.layers ?? {})) {
    if (layer.kind !== 'file' || !isPdfMimeType(layer.mimeType) || !layer.bindings) continue
    const parsedEntries: Array<{ bindingKey: string; parsed: ParsedPdfBinding }> = []
    for (const [bindingKey, value] of Object.entries(layer.bindings)) {
      const inverted = Object.hasOwn(form.fields ?? {}, bindingKey)
        ? ` The key "${bindingKey}" is a field of this artifact: bindings map AcroForm field names (keys) to Asterdoc paths (values).`
        : ''
      for (const problem of bindingProblems(form, bindingKey, value, checks)) {
        issues.push({
          message: `Layer "${layerKey}", binding "${bindingKey}": ${problem}.${inverted}`,
          path: ['layers', layerKey, 'bindings', bindingKey],
        })
      }
      try {
        parsedEntries.push({ bindingKey, parsed: parseBinding(value) })
      } catch (error) {
        if (!(error instanceof PdfBindingSyntaxError)) throw error
      }
    }
    const owners = new Map<string, string>()
    for (const { bindingKey, parsed } of parsedEntries) {
      for (const target of parsed.continuesIn ?? []) {
        if (target === bindingKey) {
          issues.push({
            message: `Layer "${layerKey}", binding "${bindingKey}": Binding ${JSON.stringify(parsed.path)} lists its own field "${target}" in continuesIn.`,
            path: ['layers', layerKey, 'bindings', bindingKey],
          })
          continue
        }
        if (Object.hasOwn(layer.bindings, target)) {
          issues.push({
            message: `Layer "${layerKey}", binding "${bindingKey}": Binding ${JSON.stringify(parsed.path)} continues into "${target}", which already has a binding of its own.`,
            path: ['layers', layerKey, 'bindings', bindingKey],
          })
          continue
        }
        const existing = owners.get(target)
        if (existing !== undefined) {
          issues.push({
            message: `Layer "${layerKey}", binding "${bindingKey}": Binding ${JSON.stringify(parsed.path)} continues into "${target}", which is already a continuation of "${existing}".`,
            path: ['layers', layerKey, 'bindings', bindingKey],
          })
          continue
        }
        owners.set(target, bindingKey)
      }
    }
  }
  return [...issues, ...validatePdfLayerPrints(form)]
}

/**
 * Each print of each PDF layer that fails for some value the form accepts: an
 * `areaCode` or `subscriberNumber` on a phone field without `countryCode`
 * `1`, a `phone.region` that names no plan or another plan than the field's
 * `countryCode`, or a money part on a money field that accepts another
 * currency or an amount below zero. Rendering refuses such a layer, so
 * `validate()` reports each one first, naming the field and what to add.
 */
function validatePdfLayerPrints(form: Form): StandardSchemaV1.Issue[] {
  const layers = form.layers ?? {}
  const issues: StandardSchemaV1.Issue[] = []
  for (const [layerKey, layer] of Object.entries(layers)) {
    if (layer.kind !== 'file' || !isPdfMimeType(layer.mimeType)) continue
    let bindings
    try {
      bindings = resolveLayerBindings(layers, layer)
    } catch {
      continue
    }
    const reused = layer.bindings ? undefined : layer.bindingsFrom
    for (const { binding, rows, problem } of layerPrintProblems(form, bindings, layer.format)) {
      const where =
        binding !== undefined
          ? `, binding "${binding}"${reused ? ` (from layer "${reused}")` : ''}`
          : rows
            ? ''
            : ', fields filled by id'
      issues.push({
        message: `Layer "${layerKey}"${where}: ${problem}.`,
        path: reused
          ? ['layers', layerKey, 'bindingsFrom']
          : binding !== undefined
            ? ['layers', layerKey, 'bindings', binding]
            : rows
              ? ['layers', layerKey, 'bindings']
              : ['layers', layerKey, 'format'],
      })
    }
  }
  return issues
}
