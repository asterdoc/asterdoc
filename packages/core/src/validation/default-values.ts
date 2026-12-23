import type { StandardSchemaV1 } from '@standard-schema/spec'
import type { Form, FormField } from '@asterdoc/types'
import { validateFormData } from './data'

type Path = (string | number)[]

function defaultIssues(key: string, field: FormField, path: Path): StandardSchemaV1.Issue[] {
  if (field.type === 'fieldset') {
    return Object.entries(field.fields).flatMap(([id, child]) => defaultIssues(id, child, [...path, 'fields', id]))
  }
  if (field.type === 'list') return defaultIssues('item', field.item, [...path, 'item'])
  if (field.default === undefined) return []
  const refused = (reason: string, inside: Path = []): StandardSchemaV1.Issue => ({
    message: `The default of field "${path.join('.')}" is a value the field refuses: ${reason}`,
    path: [...path, 'default', ...inside],
  })
  if (field.default === '' && field.required !== undefined && field.required !== false) {
    return [refused('an empty text is no value for a field that can be required. Take the default out.')]
  }
  const alone = { kind: 'form', name: 'default', fields: { [key]: field } } as Form
  const result = validateFormData(alone, { fields: { [key]: field.default } })
  if (result.success) return []
  const own = `fields.${key}`
  return result.errors.map((error) =>
    refused(
      error.message,
      error.field
        .slice(own.length)
        .split(/[.[\]]+/)
        .filter((segment) => segment !== ''),
    ),
  )
}

export function validateDefaults(form: Form): StandardSchemaV1.Issue[] {
  return Object.entries(form.fields ?? {}).flatMap(([key, field]) => defaultIssues(key, field, ['fields', key]))
}
