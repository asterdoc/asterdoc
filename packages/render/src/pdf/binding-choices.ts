import type { Bindings, Form } from '@asterdoc/types'
import { artifactPath, fieldDefinition, parseBinding } from '../layer-bindings'
import { pathSegments } from '../path'
import { acroFields, buttonChoices, choiceOptions, type AcroField } from './acroform'
import { PdfFieldFillError } from './field-appearance'
import { assertSelectable, selectedState } from './field-value'
import { PdfModel } from './syntax'

/** A binding whose path can hold a value the PDF field it fills cannot. */
export interface PdfBindingChoiceIssue {
  /** Fully qualified name of the PDF field. */
  field: string
  /** The bound artifact path, such as `fields.filingStatus`. */
  path: string
  /** The values the path can hold and the PDF field cannot. */
  values: unknown[]
  /** The values the PDF field can hold: the states of its buttons, or the values of its options. */
  options: readonly string[]
  message: string
}

/** Options for {@link checkPdfBindingChoices}. */
export interface CheckPdfBindingChoicesOptions {
  /** The PDF layer's bytes. */
  template: Uint8Array
  /** Pre-parsed PDF model to reuse instead of parsing `template` again. */
  model?: PdfModel
  form: Form
  /** The layer's bindings; without them, fields fill the PDF fields of the same name. */
  bindings?: Bindings
}

const SHOWN_VALUES = 10

function definitionValues(form: Form, path: string): unknown[] {
  const [root, name] = pathSegments(path)
  if (root === 'defs') {
    const computed = name === undefined ? undefined : form.defs?.[name]
    return typeof computed === 'object' && computed.type === 'boolean' ? [true, false] : []
  }
  const field = fieldDefinition(form, path)
  switch (field?.type) {
    case 'boolean':
      return [true, false]
    case 'enum':
      return field.enum.map((option) => (typeof option === 'object' ? option.value : option))
    case 'multiselect': {
      const values = field.enum.map((option) => (typeof option === 'object' ? option.value : option))
      const several = values.length > 1 && (field.max ?? values.length) > 1
      return [...values.map((value) => [value]), ...(several ? [values.slice(0, 2)] : [])]
    }
    case 'rating': {
      const { min = 1, max = 5, step = 1 } = field
      const count = step > 0 ? Math.min(100, Math.floor((max - min) / step) + 1) : 0
      return Array.from({ length: Math.max(0, count) }, (_, index) => min + index * step)
    }
    default:
      return []
  }
}

function bindingValues(form: Form, value: Bindings[string]): { path: string; values: unknown[] } | undefined {
  const { parts, template, part } = parseBinding(value)
  const [source] = parts
  if (template || part !== undefined || !source) return undefined
  if (source.qualifier === undefined)
    return { path: artifactPath(source.source), values: definitionValues(form, source.path) }
  const type = fieldDefinition(form, source.path)?.type
  const tests = type === 'boolean' || type === 'enum' || type === 'multiselect'
  return tests ? { path: artifactPath(source.source), values: [true, false] } : undefined
}

function refusal(model: PdfModel, field: AcroField, value: unknown): PdfFieldFillError | undefined {
  try {
    if (field.type === 'dropdown') assertSelectable(field.name, field.flags, choiceOptions(model, field), value)
    else selectedState(field.name, buttonChoices(model, field), value)
    return undefined
  } catch (error) {
    if (error instanceof PdfFieldFillError) return error
    throw error
  }
}

const shown = (value: unknown) => (typeof value === 'boolean' ? String(value) : JSON.stringify(String(value)))

function list(values: readonly unknown[]): string {
  const named = values.slice(0, SHOWN_VALUES).map(shown).join(', ')
  return values.length > SHOWN_VALUES ? `${named} and ${values.length - SHOWN_VALUES} more` : named
}

/**
 * Check that each checkbox, radio group, dropdown and list box a layer binds
 * can hold every value its path can: the options of an enum or multiselect,
 * the steps of a rating, and true and false. Filling refuses such a value.
 * Paths whose values cannot be listed, such as text and most computed values,
 * are not checked.
 *
 * @throws {PdfBindingSyntaxError} when a binding cannot be parsed.
 */
export async function checkPdfBindingChoices({
  template,
  model: loaded,
  form,
  bindings,
}: CheckPdfBindingChoicesOptions): Promise<PdfBindingChoiceIssue[]> {
  const model = loaded ?? (await PdfModel.load(template))
  const byName = new Map((acroFields(model)?.fields ?? []).map((field) => [field.name, field]))
  const entries: [string, Bindings[string]][] = bindings
    ? Object.entries(bindings)
    : Object.keys(form.fields ?? {}).map((name) => [name, name])
  return entries.flatMap(([name, value]): PdfBindingChoiceIssue[] => {
    const field = byName.get(name)
    if (!field || !['checkbox', 'radio', 'dropdown'].includes(field.type)) return []
    const bound = bindingValues(form, value)
    const refused = (bound?.values ?? []).flatMap((item) => {
      const error = refusal(model, field, item)
      return error ? [{ item, options: error.options ?? [] }] : []
    })
    if (!bound || refused.length === 0) return []
    const { path } = bound
    const values = refused.map(({ item }) => item)
    const { options } = refused[0]!
    return [
      {
        field: name,
        path,
        values,
        options,
        message: `${path} can give ${list(values)}, which the PDF field cannot hold; the values it can hold are ${list(options)}`,
      },
    ]
  })
}
