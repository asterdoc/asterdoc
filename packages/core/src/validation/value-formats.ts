import type { StandardSchemaV1 } from '@standard-schema/spec'
import { canonicalizeMasked, formatMasked, parseMask, type ParsedMask } from '@asterdoc/format'
import {
  fieldDefinition,
  mergeFormats,
  parseBinding,
  patternMatchesMask,
  PdfBindingSyntaxError,
  resolveLayerBindings,
} from '@asterdoc/render'
import type { Form, FormField, ValueFormat } from '@asterdoc/types'
import { createSafeRegex } from '@/utils/safe-pattern'
import { layerBindingPath, type LayerValidationIssue } from './pdf-layers'

function maskDefaultIssues(fields: Record<string, FormField>, path: string[]): StandardSchemaV1.Issue[] {
  return Object.entries(fields).flatMap(([key, field]): StandardSchemaV1.Issue[] => {
    const at = [...path, key]
    if (field.type === 'fieldset') return maskDefaultIssues(field.fields, [...at, 'fields'])
    if (field.type === 'list') return maskDefaultIssues({ item: field.item as FormField }, at)
    if (field.type !== 'text' || field.mask === undefined || field.default === undefined) return []
    const read = canonicalizeMasked(field.mask, field.default)
    return read.success
      ? []
      : [
          {
            message: `Field "${at.join('.')}" has a default that does not fit its mask: ${read.message}`,
            path: [...at, 'default'],
          },
        ]
  })
}

/**
 * Each masked text field whose `default` does not fill its mask, written with
 * or without the mask's literals.
 */
export function validateMaskDefaults(form: Form): StandardSchemaV1.Issue[] {
  return maskDefaultIssues(form.fields ?? {}, ['fields'])
}

function formattedMaskExample(parsed: ParsedMask): string | undefined {
  let digit = 0
  let letter = 0
  const canonical = parsed.slots
    .flatMap((slot) => {
      if (slot.kind === 'literal') return []
      if (slot.token === '@') return [String.fromCharCode(65 + (letter++ % 26))]
      return [String(++digit % 10)]
    })
    .join('')
  const formatted = formatMasked(parsed, canonical)
  return formatted.success ? formatted.value : undefined
}

function maskConstraintIssues(fields: Record<string, FormField>, path: string[]): StandardSchemaV1.Issue[] {
  return Object.entries(fields).flatMap(([key, field]): StandardSchemaV1.Issue[] => {
    const at = [...path, key]
    if (field.type === 'fieldset') return maskConstraintIssues(field.fields, [...at, 'fields'])
    if (field.type === 'list') return maskConstraintIssues({ item: field.item as FormField }, at)
    if (field.type !== 'text' || field.mask === undefined) return []
    const parsed = parseMask(field.mask)
    const issues: StandardSchemaV1.Issue[] = []
    if (typeof field.minLength === 'number' && field.minLength > parsed.tokenCount) {
      issues.push({
        message: `Field "${at.join('.')}" has minLength ${field.minLength}, which exceeds the ${parsed.tokenCount} stored token characters of mask "${field.mask}". Mask literals are stripped before length validation; remove minLength or set it to at most ${parsed.tokenCount}.`,
        path: [...at, 'minLength'],
      })
    }
    if (typeof field.maxLength === 'number' && field.maxLength < parsed.tokenCount) {
      issues.push({
        message: `Field "${at.join('.')}" has maxLength ${field.maxLength}, which is shorter than the ${parsed.tokenCount} stored token characters of mask "${field.mask}". Mask literals are stripped before length validation; remove maxLength or set it to at least ${parsed.tokenCount}.`,
        path: [...at, 'maxLength'],
      })
    }
    if (typeof field.pattern === 'string') {
      let regex: RegExp
      try {
        regex = createSafeRegex(field.pattern)
      } catch {
        return issues
      }
      if (patternMatchesMask(field.pattern, parsed) === 'unsatisfiable') {
        const hasLiterals = parsed.slots.some((slot) => slot.kind === 'literal')
        const example = hasLiterals ? formattedMaskExample(parsed) : undefined
        const detail =
          example !== undefined && regex.test(example)
            ? `. It matches formatted text such as "${example}", but pattern runs after mask literals are stripped; remove the redundant pattern or match the stored token characters.`
            : '; pattern runs against the stored token characters after mask literals are stripped.'
        issues.push({
          message: `Field "${at.join('.')}" has pattern "${field.pattern}" that cannot match any stored value of mask "${field.mask}" (${parsed.tokenCount} token characters without literals)${detail}`,
          path: [...at, 'pattern'],
        })
      }
    }
    return issues
  })
}

/**
 * Each masked text field whose `minLength`, `maxLength`, or `pattern` cannot be
 * satisfied by any canonical stored value of its mask.
 */
export function validateMaskConstraints(form: Form): StandardSchemaV1.Issue[] {
  return maskConstraintIssues(form.fields ?? {}, ['fields'])
}

function readsPerson(form: Form, path: string): boolean {
  const [root] = path.split('.')
  if (root === 'parties') return true
  return fieldDefinition(form, path)?.type === 'person'
}

function hasPersonValues(form: Form): boolean {
  const visit = (field: FormField): boolean =>
    field.type === 'person' ||
    (field.type === 'list' && visit(field.item as FormField)) ||
    (field.type === 'fieldset' && Object.values(field.fields).some(visit))
  return (
    Object.values(form.fields ?? {}).some(visit) ||
    Object.values(form.parties ?? {}).some((party) => party.partyType !== 'organization')
  )
}

const FAMILY_FIRST_LIMIT =
  'a person given only a name prints the name as given, because it cannot be reordered; collect firstName and lastName to print it family-first'

function familyFirst(format: ValueFormat | undefined): boolean {
  return format?.person?.order === 'family-first'
}

/**
 * Warnings for value formats whose output depends on the data: a
 * `person.order: family-first` on a layer, or on a PDF binding that reads a
 * person, prints a person who has only `name` as given.
 */
export function validateValueFormats(form: Form): LayerValidationIssue[] {
  const layers = form.layers ?? {}
  const warnings: LayerValidationIssue[] = []
  for (const [key, layer] of Object.entries(layers)) {
    if (familyFirst(layer.format) && hasPersonValues(form)) {
      warnings.push({
        message: `Layer "${key}" prints person names family-first, but ${FAMILY_FIRST_LIMIT}.`,
        path: ['layers', key, 'format', 'person', 'order'],
        severity: 'warning',
        code: 'person-family-first',
      })
      continue
    }
    let bindings
    try {
      bindings = layer.kind === 'file' ? resolveLayerBindings(layers, layer) : undefined
    } catch {
      continue
    }
    for (const [field, value] of Object.entries(bindings ?? {})) {
      let parsed
      try {
        parsed = parseBinding(value)
      } catch (error) {
        if (error instanceof PdfBindingSyntaxError) continue
        throw error
      }
      if (
        !familyFirst(mergeFormats(layer.format, parsed.format)) ||
        !parsed.parts.some((part) => readsPerson(form, part.path))
      )
        continue
      warnings.push({
        message: `Layer "${key}", binding "${field}" prints a person family-first, but ${FAMILY_FIRST_LIMIT}.`,
        path: layerBindingPath(key, layer, field),
        severity: 'warning',
        code: 'person-family-first',
      })
    }
  }
  return warnings
}
