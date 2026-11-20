import type { FillBox as CoreFillBox, FillItemState as CoreFillItemState, RuleValidationResult } from '@asterdoc/core'
import type { AsterdocToolsConfig } from '../config'
import {
  FillStateInputSchema,
  type FillBox,
  type FillItemState,
  type FillStateInput,
  type FillStateOutput,
  type FillTarget,
  type RuleViolation,
  type ToolError,
} from '../contracts'
import { artifactKind, asChecklistPayload, asFormPayload, contextOptions, contextSnapshot } from '../artifact'
import { loadToolForm, artifactFileResolver } from '../form-loader'
import { errorFromUnknown, validationErrors } from '../errors'
import { resolveSource } from '../resolve-source'

type CoreRules = { valid: boolean; errors: RuleValidationResult[]; warnings: RuleValidationResult[] }

function ruleViolation(result: RuleValidationResult, fallback: string): RuleViolation {
  return {
    rule_id: result.ruleId,
    message: result.message ?? `Rule ${result.ruleId} ${fallback}`,
    ...(result.paths && { paths: [...result.paths] }),
    ...(result.explanation && { values: result.explanation.values.map(({ path, value }) => ({ path, value })) }),
  }
}

function rulesOutput(rules: CoreRules): FillStateOutput['rules'] {
  return {
    valid: rules.valid,
    errors: rules.errors.map((result) => ruleViolation(result, 'failed')),
    warnings: rules.warnings.map((result) => ruleViolation(result, 'warning')),
  }
}

function boxOutput(box: CoreFillBox): FillBox {
  const { capacity } = box
  return {
    path: box.path,
    layer: box.layer,
    pdf_field: box.field,
    size: capacity.size,
    characters: capacity.characters,
    minimum_size: capacity.minimumSize,
    characters_at_minimum: capacity.charactersAtMinimum,
    ...(capacity.lines !== undefined && { lines: capacity.lines }),
    ...(capacity.maxLength !== undefined && { max_length: capacity.maxLength }),
    ...(capacity.comb !== undefined && { comb: capacity.comb }),
    ...(box.sharedWith !== undefined && { shared_with: [...box.sharedWith] }),
  }
}

function itemsOutput(items: readonly (FillItemState | CoreFillItemState)[]): FillItemState[] {
  return items.map((item) => {
    const { boxes, ...rest } = structuredClone(item) as CoreFillItemState
    return boxes ? { ...rest, boxes: boxes.map(boxOutput) } : rest
  })
}

function stateOutput(
  kind: 'form' | 'checklist',
  state: {
    phase: string
    summary: { requiredTotal: number; requiredDone: number; requiredRemaining: number; completionPercent: number }
    defsValues?: Record<string, unknown>
    openRequired: readonly (FillItemState | CoreFillItemState)[]
    openOptional: readonly (FillItemState | CoreFillItemState)[]
    blocked: readonly (FillItemState | CoreFillItemState)[]
    done: readonly (FillItemState | CoreFillItemState)[]
    candidates: FillTarget[]
    next: FillTarget | null
  },
  rules: CoreRules,
  problems: {
    notApplicable?: FillStateOutput['not_applicable']
    unprintedNames?: FillStateOutput['unprinted_names']
    unprintedParts?: FillStateOutput['unprinted_parts']
    fitWarnings?: FillStateOutput['fit_warnings']
  },
  context: unknown,
  errors?: ToolError[],
  redact: (values: Record<string, unknown>) => Record<string, unknown> = (values) => values,
): FillStateOutput {
  return {
    artifact_kind: kind,
    phase: state.phase,
    summary: {
      required_total: state.summary.requiredTotal,
      required_done: state.summary.requiredDone,
      required_remaining: state.summary.requiredRemaining,
      completion_percent: state.summary.completionPercent,
    },
    ...(state.defsValues ? { defs_values: redact(structuredClone(state.defsValues)) } : {}),
    rules: rulesOutput(rules),
    open_required: itemsOutput(state.openRequired),
    open_optional: itemsOutput(state.openOptional),
    blocked: itemsOutput(state.blocked),
    done: itemsOutput(state.done),
    ...(problems.notApplicable && problems.notApplicable.length > 0 ? { not_applicable: problems.notApplicable } : {}),
    ...(problems.unprintedNames && problems.unprintedNames.length > 0
      ? { unprinted_names: problems.unprintedNames }
      : {}),
    ...(problems.unprintedParts && problems.unprintedParts.length > 0
      ? { unprinted_parts: problems.unprintedParts }
      : {}),
    ...(problems.fitWarnings && problems.fitWarnings.length > 0 ? { fit_warnings: problems.fitWarnings } : {}),
    candidates: structuredClone(state.candidates),
    next: structuredClone(state.next),
    evaluation_context: contextSnapshot(context),
    ...(errors && errors.length > 0 ? { errors } : {}),
  }
}

export async function executeGetFillState(
  input: FillStateInput | Record<string, unknown>,
  config?: AsterdocToolsConfig,
): Promise<FillStateOutput> {
  try {
    const normalized = FillStateInputSchema.parse(input)
    const {
      fitWarningProblems,
      isChecklist,
      isForm,
      load,
      notApplicableProblems,
      redactDefsValues,
      unprintedNameProblems,
      unprintedPartProblems,
    } = await import('@asterdoc/core')
    const { artifact, base_url } = await resolveSource(normalized, config)
    if (isForm(artifact)) {
      const instance = await loadToolForm(artifact, base_url, config)
      const result = instance.safeFill(
        asFormPayload(normalized.data) as never,
        contextOptions(normalized.evaluation_context),
      )
      if (!result.success)
        return {
          artifact_kind: 'form',
          phase: 'draft',
          summary: { required_total: 0, required_done: 0, required_remaining: 0, completion_percent: 0 },
          rules: { valid: false, errors: [], warnings: [] },
          open_required: [],
          open_optional: [],
          blocked: [],
          done: [],
          candidates: [],
          next: null,
          errors: validationErrors(result.error),
        }
      const draft = result.data
      const state = draft.getFillState({ includeOptional: normalized.include_optional })
      const redact = (values: Record<string, unknown>) => redactDefsValues(draft.form, values)
      // An unresolved runtime means the logic could not be evaluated, so the
      // rules were not run. Report the evaluation issues as tool errors.
      if (!draft.runtimeState.resolved) {
        const issues: ToolError[] = state.issues.map((issue) => ({
          code: 'logic_unresolved',
          message: issue.message,
          ...(issue.path.length > 0 ? { path: [...issue.path] } : {}),
        }))
        return stateOutput('form', state, state.rules, {}, draft.context, issues, redact)
      }
      return stateOutput(
        'form',
        state,
        state.rules,
        {
          notApplicable: notApplicableProblems(state),
          unprintedNames: unprintedNameProblems(state),
          unprintedParts: unprintedPartProblems(state),
          fitWarnings: fitWarningProblems(state),
        },
        draft.context,
        undefined,
        redact,
      )
    }
    if (isChecklist(artifact)) {
      const instance = await load<'checklist'>(artifact, { resolver: artifactFileResolver(artifact, base_url, config) })
      const result = instance.safeFill(
        asChecklistPayload(normalized.data) as never,
        contextOptions(normalized.evaluation_context),
      )
      if (!result.success)
        return {
          artifact_kind: 'checklist',
          phase: 'draft',
          summary: { required_total: 0, required_done: 0, required_remaining: 0, completion_percent: 0 },
          rules: { valid: false, errors: [], warnings: [] },
          open_required: [],
          open_optional: [],
          blocked: [],
          done: [],
          candidates: [],
          next: null,
          errors: validationErrors(result.error),
        }
      const state = result.data.getFillState()
      return stateOutput('checklist', state, state.rules, {}, result.data.context)
    }
    const kind = artifactKind(artifact)
    return {
      ...(kind ? { artifact_kind: kind } : {}),
      phase: 'unsupported',
      summary: { required_total: 0, required_done: 0, required_remaining: 0, completion_percent: 0 },
      rules: { valid: false, errors: [], warnings: [] },
      open_required: [],
      open_optional: [],
      blocked: [],
      done: [],
      candidates: [],
      next: null,
      errors: [{ code: 'unsupported_artifact', message: 'Only form and checklist artifacts support fill state.' }],
    }
  } catch (error) {
    return {
      phase: 'error',
      summary: { required_total: 0, required_done: 0, required_remaining: 0, completion_percent: 0 },
      rules: { valid: false, errors: [], warnings: [] },
      open_required: [],
      open_optional: [],
      blocked: [],
      done: [],
      candidates: [],
      next: null,
      error: errorFromUnknown(error, 'fill_state_error'),
    }
  }
}
