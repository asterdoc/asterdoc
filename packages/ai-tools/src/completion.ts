import type { RuleValidationResult, ValidationError } from '@asterdoc/core'
import type { Completion, RuleViolation } from './contracts'

/** The most entries one list of `incomplete` holds, so a result for a long form stays short. */
export const MAX_INCOMPLETE_ENTRIES = 20

const SECTION = { field: 'fields', party: 'parties', annex: 'annexes', item: 'items' } as const

/** The part of a form or checklist draft that says whether it is complete. */
export interface DraftCompletionView {
  validate(): { valid: boolean; errors: ValidationError[]; rules?: { errors: RuleValidationResult[] } }
  getFillState(): { openRequired: ReadonlyArray<{ kind: keyof typeof SECTION; key: string }> }
}

export function ruleViolation(result: RuleValidationResult, fallback: string): RuleViolation {
  return {
    rule_id: result.ruleId,
    message: result.message ?? `Rule ${result.ruleId} ${fallback}`,
    ...(result.paths && { paths: [...result.paths] }),
    ...(result.explanation && { values: result.explanation.values.map(({ path, value }) => ({ path, value })) }),
  }
}

/** Whether a draft is complete and, when it is not, what keeps it open. */
export function draftCompletion(draft: DraftCompletionView): Completion {
  const { valid, errors, rules } = draft.validate()
  if (valid) return { complete: true }
  const openRequired = draft.getFillState().openRequired.map(({ kind, key }) => `${SECTION[kind]}.${key}`)
  const open = new Set(openRequired)
  const failingRules = (rules?.errors ?? []).map((result) => {
    const { values: _values, ...violation } = ruleViolation(result, 'failed')
    return violation
  })
  const problems = errors
    .filter((error) => !open.has(error.field))
    .map(({ field, message }) => ({ path: field, message }))
  const total = openRequired.length + failingRules.length + problems.length
  const lists = {
    open_required: openRequired.slice(0, MAX_INCOMPLETE_ENTRIES),
    failing_rules: failingRules.slice(0, MAX_INCOMPLETE_ENTRIES),
    problems: problems.slice(0, MAX_INCOMPLETE_ENTRIES),
  }
  const omitted = total - lists.open_required.length - lists.failing_rules.length - lists.problems.length
  return {
    complete: false,
    incomplete: {
      open_required: lists.open_required,
      failing_rules: lists.failing_rules,
      ...(lists.problems.length > 0 && { problems: lists.problems }),
      ...(omitted > 0 && { omitted }),
    },
  }
}
