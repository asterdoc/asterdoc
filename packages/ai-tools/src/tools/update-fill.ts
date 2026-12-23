import type { AsterdocToolsConfig } from '../config'
import { UpdateFillInputSchema, type UpdateFillInput, type UpdateFillOutput } from '../contracts'
import {
  artifactKind,
  asChecklistPayload,
  asFormPayload,
  contextOptions,
  contextSnapshot,
  formDraftPayload,
  formDraftValues,
} from '../artifact'
import { draftCompletion, type DraftCompletionView } from '../completion'
import { loadToolForm, artifactFileResolver } from '../form-loader'
import { errorFromUnknown, validationErrors } from '../errors'
import { ownershipErrors, refusedFill, roleInputError } from '../ownership'
import { resolveSource } from '../resolve-source'

type FormDraftLike = DraftCompletionView & {
  safeUpdate: (patch: never) => { success: true; data: FormDraftLike } | { success: false; error: Error }
  clear: (path: string) => FormDraftLike
  reset: (path: string) => FormDraftLike
  fields: Record<string, unknown>
  givenFields: Record<string, unknown>
  parties: Record<string, unknown>
  annexes: Record<string, unknown>
  signers: Record<string, unknown>
  signatories: Record<string, unknown>
  context: unknown
}

export async function executeUpdateFill(
  input: UpdateFillInput | Record<string, unknown>,
  config?: AsterdocToolsConfig,
): Promise<UpdateFillOutput> {
  try {
    const normalized = UpdateFillInputSchema.parse(input)
    const { isChecklist, isForm, load, placeDisplayNames } = await import('@asterdoc/core')
    const { artifact, base_url } = await resolveSource(normalized, config)
    if (isForm(artifact)) {
      const stated = roleInputError(normalized, 'form')
      if (stated) return { accepted: false, complete: false, artifact_kind: 'form', errors: [stated], error: stated }
      const instance = await loadToolForm(artifact, base_url, config)
      const initial = instance.safeFill(
        asFormPayload(normalized.data) as never,
        contextOptions(normalized.evaluation_context, normalized),
      )
      if (!initial.success)
        return {
          accepted: false,
          complete: false,
          artifact_kind: 'form',
          errors: validationErrors(initial.error),
          error: errorFromUnknown(initial.error, 'validation_error'),
        }
      let draft = initial.data as unknown as FormDraftLike
      if (normalized.patch !== undefined) {
        const updated = draft.safeUpdate(asFormPayload(normalized.patch) as never)
        if (!updated.success)
          return {
            accepted: false,
            complete: false,
            artifact_kind: 'form',
            errors: validationErrors(updated.error),
            error: errorFromUnknown(updated.error, 'validation_error'),
          }
        draft = updated.data
      }
      for (const path of normalized.clear ?? []) draft = draft.clear(path as never)
      for (const path of normalized.reset ?? []) draft = draft.reset(path as never)
      const refused = await ownershipErrors(draft as never)
      if (refused.length > 0) return refusedFill(refused)
      const data = formDraftPayload(draft)
      const readBack = instance.safeFill(
        asFormPayload(data) as never,
        contextOptions(normalized.evaluation_context, normalized),
      )
      if (!readBack.success)
        return {
          accepted: false,
          complete: false,
          artifact_kind: 'form',
          errors: validationErrors(readBack.error),
          error: errorFromUnknown(readBack.error, 'validation_error'),
        }
      const display = placeDisplayNames(instance.fields, draft.fields)
      return {
        accepted: true,
        ...draftCompletion(draft),
        artifact_kind: 'form',
        data,
        values: formDraftValues(draft),
        ...(Object.keys(display).length > 0 && { display }),
        evaluation_context: contextSnapshot(draft.context),
      }
    }

    if (isChecklist(artifact)) {
      const stated = roleInputError(normalized, 'checklist')
      if (stated)
        return { accepted: false, complete: false, artifact_kind: 'checklist', errors: [stated], error: stated }
      const instance = await load<'checklist'>(artifact, { resolver: artifactFileResolver(artifact, base_url, config) })
      const initial = instance.safeFill(
        asChecklistPayload(normalized.data) as never,
        contextOptions(normalized.evaluation_context, normalized),
      )
      if (!initial.success)
        return {
          accepted: false,
          complete: false,
          artifact_kind: 'checklist',
          errors: validationErrors(initial.error),
          error: errorFromUnknown(initial.error, 'validation_error'),
        }
      let draft = initial.data
      if (normalized.patch !== undefined) {
        const updated = draft.safeUpdate(asChecklistPayload(normalized.patch))
        if (!updated.success)
          return {
            accepted: false,
            complete: false,
            artifact_kind: 'checklist',
            errors: validationErrors(updated.error),
            error: errorFromUnknown(updated.error, 'validation_error'),
          }
        draft = updated.data
      }
      for (const path of normalized.clear ?? []) draft = draft.clear(path as never)
      for (const path of normalized.reset ?? []) draft = draft.reset(path as never)
      return {
        accepted: true,
        ...draftCompletion(draft),
        artifact_kind: 'checklist',
        data: asChecklistPayload(draft.getAllItems()),
        evaluation_context: contextSnapshot(draft.context),
      }
    }

    const kind = artifactKind(artifact)
    return {
      accepted: false,
      complete: false,
      ...(kind ? { artifact_kind: kind } : {}),
      error: { code: 'unsupported_artifact', message: 'Only form and checklist artifacts support updates.' },
    }
  } catch (error) {
    return { accepted: false, complete: false, error: errorFromUnknown(error, 'update_error') }
  }
}
