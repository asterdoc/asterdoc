import type {
  FillBox as CoreFillBox,
  FillItemState as CoreFillItemState,
  FormOwnership,
  RuleNotChecked,
  RuleValidationResult,
} from '@asterdoc/core'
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
import { ownershipErrors, roleInputError } from '../ownership'
import { resolveSource } from '../resolve-source'

type CoreRules = {
  valid: boolean
  errors: RuleValidationResult[]
  warnings: RuleValidationResult[]
  notChecked?: RuleNotChecked[]
}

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
    ...(rules.notChecked &&
      rules.notChecked.length > 0 && {
        not_checked: rules.notChecked.map(({ ruleId, reason, roles }) => ({
          rule_id: ruleId,
          reason,
          roles: [...roles],
        })),
      }),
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

function ownersOf(ownership: FormOwnership, item: CoreFillItemState): readonly string[] | null | undefined {
  if (item.kind === 'party') return ownership.partyOwners(item.key)
  if (item.kind === 'annex') return ownership.annexOwners(item.key)
  return ownership.fieldOwners(item.key)
}

function itemsOutput(
  items: readonly (FillItemState | CoreFillItemState)[],
  ownership: FormOwnership | undefined,
): FillItemState[] {
  return items.map((item) => {
    const { boxes, outOfFill, ...rest } = structuredClone(item) as CoreFillItemState
    const owners = ownership && ownersOf(ownership, item as CoreFillItemState)
    return {
      ...rest,
      ...(boxes && { boxes: boxes.map(boxOutput) }),
      ...(owners !== undefined && { filled_by: owners === null ? null : [...owners] }),
      ...(outOfFill === true && { out_of_fill: true }),
    }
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
  ownership?: FormOwnership,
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
    open_required: itemsOutput(state.openRequired, ownership),
    open_optional: itemsOutput(state.openOptional, ownership),
    blocked: itemsOutput(state.blocked, ownership),
    done: itemsOutput(state.done, ownership),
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

function refusedState(kind: 'form' | 'checklist', errors: ToolError[]): FillStateOutput {
  return {
    artifact_kind: kind,
    phase: 'draft',
    summary: { required_total: 0, required_done: 0, required_remaining: 0, completion_percent: 0 },
    rules: { valid: false, errors: [], warnings: [] },
    open_required: [],
    open_optional: [],
    blocked: [],
    done: [],
    candidates: [],
    next: null,
    errors,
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
      formOwnership,
      isForm,
      load,
      notApplicableProblems,
      redactDefsValues,
      unprintedNameProblems,
      unprintedPartProblems,
    } = await import('@asterdoc/core')
    const { artifact, base_url } = await resolveSource(normalized, config)
    if (isForm(artifact)) {
      const stated = roleInputError(normalized, 'form')
      if (stated) return refusedState('form', [stated])
      const instance = await loadToolForm(artifact, base_url, config)
      const result = instance.safeFill(
        asFormPayload(normalized.data) as never,
        contextOptions(normalized.evaluation_context, normalized),
      )
      if (!result.success) return refusedState('form', validationErrors(result.error))
      const draft = result.data
      const state = draft.getFillState({ includeOptional: normalized.include_optional })
      const redact = (values: Record<string, unknown>) => redactDefsValues(draft.form, values)
      const ownership = formOwnership(draft.form)
      // An unresolved runtime means the logic could not be evaluated, so the
      // rules were not run. Report the evaluation issues as tool errors.
      if (!draft.runtimeState.resolved) {
        const issues: ToolError[] = state.issues.map((issue) => ({
          code: 'logic_unresolved',
          message: issue.message,
          ...(issue.path.length > 0 ? { path: [...issue.path] } : {}),
        }))
        return stateOutput('form', state, state.rules, {}, draft.context, issues, redact, ownership)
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
        await ownershipErrors({ form: draft.form, getFillState: () => state }),
        redact,
        ownership,
      )
    }
    if (isChecklist(artifact)) {
      const stated = roleInputError(normalized, 'checklist')
      if (stated) return refusedState('checklist', [stated])
      const instance = await load<'checklist'>(artifact, { resolver: artifactFileResolver(artifact, base_url, config) })
      const result = instance.safeFill(
        asChecklistPayload(normalized.data) as never,
        contextOptions(normalized.evaluation_context, normalized),
      )
      if (!result.success) return refusedState('checklist', validationErrors(result.error))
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
