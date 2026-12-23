import type { AsterdocToolsConfig } from '../config'
import { FillInputSchema, type FillInput, type FillOutput } from '../contracts'
import {
  artifactKind,
  contextOptions,
  contextSnapshot,
  formDraftPayload,
  formDraftValues,
  asChecklistPayload,
  asFormPayload,
} from '../artifact'
import { draftCompletion } from '../completion'
import { loadToolForm, artifactFileResolver } from '../form-loader'
import { errorFromUnknown, validationErrors } from '../errors'
import { ownershipErrors, refusedFill, roleInputError } from '../ownership'
import { resolveSource } from '../resolve-source'

export async function executeFill(
  input: FillInput | Record<string, unknown>,
  config?: AsterdocToolsConfig,
): Promise<FillOutput> {
  try {
    const normalized = FillInputSchema.parse(input)
    const { isChecklist, isForm, load, placeDisplayNames } = await import('@asterdoc/core')
    const { artifact, base_url } = await resolveSource(normalized, config)
    const kind = artifactKind(artifact)
    if (isForm(artifact)) {
      const stated = roleInputError(normalized, 'form')
      if (stated) return { accepted: false, complete: false, artifact_kind: 'form', errors: [stated], error: stated }
      const instance = await loadToolForm(artifact, base_url, config)
      const result = instance.safeFill(
        asFormPayload(normalized.data) as never,
        contextOptions(normalized.evaluation_context, normalized),
      )
      if (!result.success) {
        return {
          accepted: false,
          complete: false,
          artifact_kind: 'form',
          errors: validationErrors(result.error),
          error: errorFromUnknown(result.error, 'validation_error'),
        }
      }
      const draft = result.data
      const refused = await ownershipErrors(draft)
      if (refused.length > 0) return refusedFill(refused)
      const display = placeDisplayNames(instance.fields, draft.fields)
      return {
        accepted: true,
        ...draftCompletion(draft),
        artifact_kind: 'form',
        data: formDraftPayload(draft),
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
      const result = instance.safeFill(
        asChecklistPayload(normalized.data) as never,
        contextOptions(normalized.evaluation_context, normalized),
      )
      if (!result.success) {
        return {
          accepted: false,
          complete: false,
          artifact_kind: 'checklist',
          errors: validationErrors(result.error),
          error: errorFromUnknown(result.error, 'validation_error'),
        }
      }
      const draft = result.data
      return {
        accepted: true,
        ...draftCompletion(draft),
        artifact_kind: 'checklist',
        data: asChecklistPayload(draft.getAllItems()),
        evaluation_context: contextSnapshot(draft.context),
      }
    }

    return {
      accepted: false,
      complete: false,
      ...(kind ? { artifact_kind: kind } : {}),
      error: { code: 'unsupported_artifact', message: 'Only form and checklist artifacts support filling.' },
    }
  } catch (error) {
    return { accepted: false, complete: false, error: errorFromUnknown(error, 'fill_error') }
  }
}
