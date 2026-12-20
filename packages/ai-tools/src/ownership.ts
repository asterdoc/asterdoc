import type { FillState, Form } from '@asterdoc/core'
import type { FillRolesInput } from './artifact'
import type { FillOutput, ToolError } from './contracts'
import { parseFieldPath, toolError } from './errors'

type OwnedDraft = { form: unknown; getFillState: () => Pick<FillState, 'notApplicable'> }

const SECTION = { field: 'fields', party: 'parties', annex: 'annexes' } as const

/**
 * The values of a draft that its fill cannot hold because of who gives the
 * item: a value in the part of a role the fill is not for, or of a role with
 * no party in the data. Each error carries the message of the fill state.
 */
export async function ownershipErrors(draft: OwnedDraft): Promise<ToolError[]> {
  const { formOwnership } = await import('@asterdoc/core')
  if (formOwnership(draft.form as Form) === undefined) return []
  return draft
    .getFillState()
    .notApplicable.flatMap((item) =>
      item.reason === undefined
        ? []
        : [toolError('validation_error', item.reason, parseFieldPath(`${SECTION[item.kind]}.${item.key}`))],
    )
}

/** The refusal of a fill or an update whose data holds a value its fill cannot hold. */
export function refusedFill(errors: readonly ToolError[]): FillOutput {
  return {
    accepted: false,
    complete: false,
    artifact_kind: 'form',
    errors: [...errors],
    error: refusalError(errors),
  }
}

export function refusalError(errors: readonly ToolError[]): ToolError {
  return toolError(
    'validation_error',
    `Form data validation failed: ${errors.map((error) => `${error.path?.join('.')}: ${error.message}`).join(' ')}`,
  )
}

/**
 * The error of a call whose `as` and `given` cannot be used as stated: roles
 * on a checklist, or `given` with no `as` in the same call.
 */
export function roleInputError(roles: FillRolesInput, kind: 'form' | 'checklist'): ToolError | undefined {
  if (roles.as === undefined && roles.given === undefined) return undefined
  if (kind === 'checklist')
    return toolError('validation_error', 'as and given name the party roles of a form; a checklist has none.')
  if (roles.as === undefined)
    return toolError(
      'validation_error',
      'State as with given in the same call. The roles a call states replace both lists of the draft.',
    )
  return undefined
}
