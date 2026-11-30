import type { FillState } from '@asterdoc/core'
import type { AsterdocToolsConfig } from '../config'
import {
  ValidateInputValueSchema,
  type ToolError,
  type ValidateInputOutput,
  type ValidateInputValue,
} from '../contracts'
import { artifactKind, contextOptions } from '../artifact'
import { loadToolForm } from '../form-loader'
import { errorFromUnknown, toolError, validationErrors } from '../errors'
import { roleInputError } from '../ownership'
import { resolveSource } from '../resolve-source'

function failure(
  input: ValidateInputValue,
  kind: ReturnType<typeof artifactKind> | undefined,
  message: string,
  path?: string,
): ValidateInputOutput {
  return {
    valid: false,
    target: input.target,
    ...(kind ? { artifact_kind: kind } : {}),
    errors: [toolError('invalid_target', message, path ? path.split('.') : undefined)],
  }
}

interface Held {
  kind: 'party' | 'annex'
  key: string
  data: Record<string, unknown>
}

function refusals(state: Pick<FillState, 'notApplicable'>, held: Held): ToolError[] {
  const section = held.kind === 'party' ? 'parties' : 'annexes'
  return state.notApplicable.flatMap((item) =>
    item.kind === held.kind && item.key === held.key && item.reason !== undefined && item.cause === 'scope'
      ? [toolError('validation_error', item.reason, [section, held.key])]
      : [],
  )
}

export async function executeValidateInput(
  input: ValidateInputValue | Record<string, unknown>,
  config?: AsterdocToolsConfig,
): Promise<ValidateInputOutput> {
  try {
    const normalized = ValidateInputValueSchema.parse(input)
    const { formOwnership, isChecklist, isForm, load } = await import('@asterdoc/core')
    const { artifact, base_url } = await resolveSource(normalized, config)
    const kind = artifactKind(artifact)
    const stated = kind === 'form' || kind === 'checklist' ? roleInputError(normalized, kind) : undefined
    if (stated) return { valid: false, target: normalized.target, artifact_kind: kind, errors: [stated], error: stated }
    const loadForm = async () => {
      const instance = await loadToolForm(artifact, base_url, config)
      const refused = (held: Held): ValidateInputOutput | undefined => {
        if (normalized.as === undefined) return undefined
        const draft = instance.fill(held.data as never, contextOptions(undefined, normalized))
        if (formOwnership(draft.form) === undefined) return undefined
        const errors = refusals(draft.getFillState(), held)
        return errors.length === 0
          ? undefined
          : { valid: false, target: normalized.target, artifact_kind: 'form', errors }
      }
      return { instance, refused }
    }

    if (normalized.target === 'field') {
      if (!isForm(artifact)) return failure(normalized, kind, 'Target "field" requires a form artifact.')
      if (!normalized.field_path?.trim())
        return failure(normalized, 'form', 'field_path is required for target "field".', 'field_path')
      const { instance } = await loadForm()
      const result = instance.validateFieldInput(
        { fieldPath: normalized.field_path, value: normalized.value },
        contextOptions(undefined, normalized),
      )
      return result.success
        ? { valid: true, target: normalized.target, artifact_kind: 'form', normalized_value: result.value }
        : { valid: false, target: normalized.target, artifact_kind: 'form', errors: validationErrors(result.errors) }
    }

    if (normalized.target === 'party') {
      if (!isForm(artifact)) return failure(normalized, kind, 'Target "party" requires a form artifact.')
      if (!normalized.role_id?.trim())
        return failure(normalized, 'form', 'role_id is required for target "party".', 'role_id')
      const { instance, refused } = await loadForm()
      const result = instance.validatePartyInput({
        roleId: normalized.role_id,
        index: normalized.index,
        value: normalized.value,
      })
      const roleId = result.success ? result.value.roleId : normalized.role_id
      const party = result.success && { ...result.value.party, id: `${roleId}-0` }
      const outside =
        party &&
        refused({
          kind: 'party',
          key: roleId,
          data: { parties: { [roleId]: (instance.parties?.[roleId]?.max ?? 1) > 1 ? [party] : party } },
        })
      if (outside) return outside
      return result.success
        ? { valid: true, target: normalized.target, artifact_kind: 'form', normalized_value: result.value }
        : { valid: false, target: normalized.target, artifact_kind: 'form', errors: validationErrors(result.errors) }
    }

    if (normalized.target === 'annex') {
      if (!isForm(artifact)) return failure(normalized, kind, 'Target "annex" requires a form artifact.')
      if (!normalized.annex_id?.trim())
        return failure(normalized, 'form', 'annex_id is required for target "annex".', 'annex_id')
      const { instance, refused } = await loadForm()
      const annexId = normalized.annex_id.trim()
      const result = instance.validateAnnexInput({ annexId, value: normalized.value })
      const outside =
        result.success && refused({ kind: 'annex', key: annexId, data: { annexes: { [annexId]: result.value } } })
      if (outside) return outside
      return result.success
        ? { valid: true, target: normalized.target, artifact_kind: 'form', normalized_value: result.value }
        : { valid: false, target: normalized.target, artifact_kind: 'form', errors: validationErrors(result.errors) }
    }

    if (!isChecklist(artifact))
      return failure(normalized, kind, 'Target "checklist_item" requires a checklist artifact.')
    if (!normalized.item_id?.trim())
      return failure(normalized, 'checklist', 'item_id is required for target "checklist_item".', 'item_id')
    const result = (await load<'checklist'>(artifact)).validateItemInput({
      itemId: normalized.item_id,
      value: normalized.value,
    })
    return result.success
      ? { valid: true, target: normalized.target, artifact_kind: 'checklist', normalized_value: result.value }
      : { valid: false, target: normalized.target, artifact_kind: 'checklist', errors: validationErrors(result.errors) }
  } catch (error) {
    const target =
      input &&
      typeof input === 'object' &&
      'target' in input &&
      ['field', 'party', 'annex', 'checklist_item'].includes(String(input.target))
        ? (input.target as ValidateInputValue['target'])
        : 'field'
    return { valid: false, target, error: errorFromUnknown(error, 'validation_error') }
  }
}
