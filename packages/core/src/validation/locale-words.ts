import type { StandardSchemaV1 } from '@standard-schema/spec'
import { FORMAT_KINDS, missingLocaleWords, type FormatKind } from '@asterdoc/format'
import { fieldDefinition, mergeFormats, parseBinding, PdfBindingSyntaxError } from '@asterdoc/render'
import { isPdfMimeType } from '@asterdoc/schemas'
import type { Bindings, FileLayer, Form, FormField, Layer, ValueFormat } from '@asterdoc/types'
import { layerBindingPath } from './layer-binding-path'

interface Printed {
  readonly path: string
  readonly type: string
}

const isKind = (type: string): type is FormatKind => (FORMAT_KINDS as readonly string[]).includes(type)

function printedByField(field: FormField, path: string): Printed[] {
  if (field.type === 'list') return printedByField(field.item, path)
  if (field.type === 'fieldset')
    return Object.entries(field.fields).flatMap(([key, child]) => printedByField(child, `${path}.${key}`))
  return [{ path, type: field.type }]
}

function formValues(form: Form): Printed[] {
  return [
    ...Object.entries(form.fields ?? {}).flatMap(([key, field]) => printedByField(field, `fields.${key}`)),
    ...Object.entries(form.defs ?? {}).map(([key, def]) => ({ path: `defs.${key}`, type: def.type })),
  ]
}

function boundValues(form: Form, path: string): Printed[] {
  const [root, name] = path.split('.')
  if (root === 'defs') {
    const type = name === undefined ? undefined : form.defs?.[name]?.type
    return type === undefined ? [] : [{ path, type }]
  }
  const field = fieldDefinition(form, path)
  return field ? printedByField(field, `fields.${path}`) : []
}

function wordIssue(
  where: string,
  values: readonly Printed[],
  format: ValueFormat | undefined,
  path: string[],
): StandardSchemaV1.Issue[] {
  const locale = format?.locale
  if (locale === undefined) return []
  const missing = values.flatMap(({ path: at, type }) => {
    if (!isKind(type)) return []
    if (type === 'boolean' && format?.boolean?.trueLabel !== undefined && format.boolean.falseLabel !== undefined)
      return []
    const keys = missingLocaleWords(type, locale)
    return keys.length === 0 ? [] : [{ at, type, keys }]
  })
  if (missing.length === 0) return []
  const shown = missing.map(({ at, type }) => `${at} (${type})`).join(', ')
  const keys = [...new Set(missing.flatMap((entry) => entry.keys))].join(', ')
  const labels = missing.some(({ type }) => type === 'boolean')
    ? ' For a boolean you can set format.boolean.trueLabel and falseLabel.'
    : ''
  return [
    {
      message: `${where} prints in locale "${locale}", which has no built-in words for ${shown}, so rendering such a value can fail. Use an English, German, French, Spanish or Arabic locale, or render with a formatter that supplies the messages ${keys}.${labels}`,
      path,
    },
  ]
}

function namesValue(text: string, path: string): boolean {
  const name = path.slice(path.lastIndexOf('.') + 1)
  return new RegExp(`\\b${name}\\b`).test(text)
}

/**
 * An issue for each text or DOCX layer whose `format.locale` lacks the words a
 * field or definition prints, such as yes and no. An inline layer is checked
 * for the values its text names, and a file layer for every value of the form.
 */
export function validateLayerLocaleWords(form: Form): StandardSchemaV1.Issue[] {
  const values = formValues(form)
  return Object.entries(form.layers ?? {}).flatMap(([key, layer]: [string, Layer]) => {
    if (isPdfMimeType(layer.mimeType)) return []
    const used = layer.kind === 'inline' ? values.filter(({ path }) => namesValue(layer.text, path)) : values
    return wordIssue(`Layer "${key}"`, used, layer.format, ['layers', key, 'format', 'locale'])
  })
}

/**
 * An issue for each PDF binding that writes a value into one of `textFields`
 * under a locale that lacks the words the value prints. A box that is ticked
 * or chosen from prints no words, so only the PDF's text fields are given.
 */
export function pdfLocaleWordIssues(
  form: Form,
  key: string,
  layer: FileLayer,
  bindings: Bindings | undefined,
  textFields: ReadonlySet<string>,
): StandardSchemaV1.Issue[] {
  return Object.entries(bindings ?? {}).flatMap(([field, value]) => {
    if (!textFields.has(field)) return []
    let binding
    try {
      binding = parseBinding(value)
    } catch (error) {
      if (error instanceof PdfBindingSyntaxError) return []
      throw error
    }
    if (binding.part !== undefined) return []
    const values = binding.parts
      .filter((part) => part.qualifier === undefined)
      .flatMap((part) => boundValues(form, part.path))
    return wordIssue(
      `Layer "${key}", binding "${field}"`,
      values,
      mergeFormats(layer.format, binding.format),
      layerBindingPath(key, layer, field),
    )
  })
}
