import type { Form, FormField } from '@asterdoc/types'
import type { LayerValidationIssue } from './pdf-layers'

function presenceIssues(fields: Readonly<Record<string, FormField>>, path: string[]): LayerValidationIssue[] {
  return Object.entries(fields).flatMap(([key, field]): LayerValidationIssue[] => {
    const at = [...path, key]
    if (field.type === 'fieldset') return presenceIssues(field.fields, [...at, 'fields'])
    const nested = field.type === 'list' ? presenceIssues({ item: field.item as FormField }, at) : []
    const least =
      field.type === 'list'
        ? { name: 'minItems', count: field.minItems }
        : field.type === 'multiselect'
          ? { name: 'min', count: field.min }
          : undefined
    if (
      least === undefined ||
      least.count === undefined ||
      least.count < 1 ||
      (field.required !== undefined && field.required !== false)
    )
      return nested
    const what = field.type === 'list' ? 'list' : 'multiselect'
    return [
      {
        message: `Field "${at.join('.')}" has ${least.name}: ${least.count} and no required: an absent ${what} passes, because ${least.name} applies only to a given ${what}. Add "required": true, or the condition under which the ${what} must be given.`,
        path: [...at, 'required'],
        severity: 'warning',
        code: 'list-presence',
      },
      ...nested,
    ]
  })
}

export function validateListPresence(form: Form): LayerValidationIssue[] {
  return presenceIssues(form.fields ?? {}, ['fields'])
}
