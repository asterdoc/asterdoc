/**
 * Form evaluation - evaluates all field and annex expressions in a form.
 *
 * Produces a FormRuntimeState with the evaluated visible/required
 * states for all fields and annexes. Fallback booleans are retained for
 * inspection, but a condition failure marks the snapshot unresolved so
 * callers that authorize interaction can deny it safely.
 *
 * Missing is not failed. A computed value or condition whose inputs have no
 * value yet is missing: the computed value is null and the condition is false
 * until its inputs are answered. A computed value that fails with its inputs
 * present is reported in `issues` and reads as missing, so it never hides the
 * state of the fields and conditions around it.
 */

import type { Form, FormField, FieldsetField, FormAnnex } from '@asterdoc/types'
import type {
  FormRuntimeState,
  FieldRuntimeState,
  AnnexRuntimeState,
  EvaluationContext,
  EvaluationIssue,
  FormEvaluationResult,
} from './types'
import { evaluateFormContext, type FormDataPayload } from './context-builder'
import { evaluateGate, markEvaluationContextReusable, withRowReferences } from './expression-evaluator'
import { rowOriginOf, type RowFrame } from '../../shared/list-paths'
import { fieldAtSegments, formSensitivity, type FormSensitivity } from '../../shared/sensitive-values'
import { outsideReads } from '@/validation/ownership'
import { ROW_ORIGINS } from './types'

/**
 * Default values for expression evaluation failures.
 *
 * These values keep the runtime state inspectable after an expression error.
 * They are never sufficient to authorize a fill action while `resolved` is
 * false.
 */
const DEFAULTS = {
  visible: true,
  required: false,
} as const

/**
 * Internal result type during evaluation.
 */
interface EvaluationState {
  fields: Map<string, FieldRuntimeState>
  annexes: Map<string, AnnexRuntimeState>
  defsValues: Map<string, unknown>
  issues: EvaluationIssue[]
  /** Whether a visibility or requiredness condition failed. */
  conditionFailed: boolean
  /** The form-level context every row context derives from. */
  formContext: EvaluationContext
  sensitivity: FormSensitivity
  opensOutside?: (condition: string, context: EvaluationContext) => boolean
}

const OUTSIDE_ANSWER_LIMIT = 64

function carriesValue(value: unknown): boolean {
  if (value === null || value === undefined || value === '') return false
  if (Array.isArray(value)) return value.length > 0
  return true
}

function valueAt(values: Record<string, unknown> | undefined, key: string): unknown {
  let value: unknown = values
  for (const token of key.split('.')) {
    if (value === null || typeof value !== 'object') return undefined
    value = (value as Record<string, unknown>)[token]
  }
  return value
}

function withValueAt(values: Record<string, unknown>, key: string, value: unknown): Record<string, unknown> {
  const changed = structuredClone(values)
  const tokens = key.split('.')
  let scope = changed
  for (const token of tokens.slice(0, -1)) {
    const next = scope[token]
    const nested = next !== null && typeof next === 'object' && !Array.isArray(next) ? next : {}
    scope[token] = nested
    scope = nested as Record<string, unknown>
  }
  scope[tokens.at(-1)!] = value
  return changed
}

function answersOf(form: Form, key: string): unknown[] | undefined {
  if (key.includes('[]')) return undefined
  const field = fieldAtSegments(form.fields ?? {}, key.split('.'))
  if (field?.type === 'boolean') return [true, false]
  if (field?.type === 'enum') return field.enum.map((option) => option.value)
  return undefined
}

function defsRead(form: Form, expression: string, found: Set<string> = new Set()): Set<string> {
  for (const [name, def] of Object.entries(form.defs ?? {})) {
    if (found.has(name) || !new RegExp(`\\b${name}\\b`).test(expression)) continue
    found.add(name)
    const value = (def as { value?: unknown }).value
    const parts =
      typeof value === 'string' ? [value] : value !== null && typeof value === 'object' ? Object.values(value) : []
    for (const part of parts) if (typeof part === 'string') defsRead(form, part, found)
  }
  return found
}

function assignments(
  keys: readonly string[],
  choices: ReadonlyArray<unknown[] | undefined>,
): Array<Array<readonly [string, unknown]>> {
  return keys.reduce<Array<Array<readonly [string, unknown]>>>(
    (sets, key, index) => sets.flatMap((set) => choices[index]!.map((value) => [...set, [key, value] as const])),
    [[]],
  )
}

const outsideReadsByForm = new WeakMap<Form, Map<string, ReturnType<typeof outsideReads>>>()

function outsideGate(form: Form, data: FormDataPayload): EvaluationState['opensOutside'] {
  const as = data.context?.as
  if (as === undefined) return undefined
  const given = data.context?.given
  let cached = outsideReadsByForm.get(form)
  if (cached === undefined) outsideReadsByForm.set(form, (cached = new Map()))
  const byForm = cached
  const roles = JSON.stringify([as, given ?? []])
  const readsOf = (condition: string): ReturnType<typeof outsideReads> => {
    const id = `${roles}${condition}`
    let read = byForm.get(id)
    if (read === undefined) byForm.set(id, (read = outsideReads(form, condition, as, given)))
    return read
  }
  const opens = new Map<string, boolean>()
  const contextWith = (condition: string, answers: ReadonlyArray<readonly [string, unknown]>): EvaluationContext => {
    const needed = defsRead(form, condition)
    const defs = Object.fromEntries(Object.entries(form.defs ?? {}).filter(([name]) => needed.has(name)))
    const fields = answers.reduce((values, [key, value]) => withValueAt(values, key, value), data.fields ?? {})
    return evaluateFormContext({ ...form, defs } as Form, { ...data, fields }).context
  }
  const present = (role: string): boolean => {
    const parties = data.parties?.[role]
    return Array.isArray(parties) ? parties.length > 0 : parties !== undefined && parties !== null
  }
  return (condition, context) => {
    if ('item' in context) return readsOf(condition).fields.length > 0
    const known = opens.get(condition)
    if (known !== undefined) return known
    const read = readsOf(condition)
    const fields = read.fields.filter((key) => !carriesValue(valueAt(data.fields, key)))
    const parties = read.parties.filter((role) => role === '*' || !present(role))
    let open = false
    if (fields.length > 0 || parties.length > 0) {
      const choices = fields.map((key) => answersOf(form, key))
      const count = choices.reduce((total, each) => total * (each?.length ?? Infinity), 1)
      if (parties.length > 0 || count > OUTSIDE_ANSWER_LIMIT) open = true
      else
        open = assignments(fields, choices).some((answers) => {
          const outcome = evaluateGate(condition, contextWith(condition, answers))
          return outcome.status === 'value' && outcome.value
        })
    }
    opens.set(condition, open)
    return open
  }
}

/**
 * The context for expressions inside one row of a list: `item` is the row, and
 * `parent` is the row of the enclosing list when the list sits inside another
 * list item (`enclosingRow` is that row, or absent at the top level).
 */
function rowContext(state: EvaluationState, row: RowFrame, enclosingRow: RowFrame | undefined): EvaluationContext {
  return withRowReferences(state.formContext, {
    item: row.value,
    itemOrigin: row.origin,
    hasParent: enclosingRow !== undefined,
    parent: enclosingRow?.value,
    parentOrigin: enclosingRow?.origin,
  })
}

function evaluateCondition(
  condition: boolean | string | undefined,
  context: EvaluationContext,
  state: EvaluationState,
  fallback: boolean,
  path: (string | number)[],
): boolean {
  if (condition === undefined) return fallback
  if (typeof condition === 'boolean') return condition

  const outcome = evaluateGate(condition, context)
  const opensOutside = (): boolean => path.at(-1) === 'visible' && state.opensOutside?.(condition, context) === true
  // A condition over inputs with no value yet is not yet met.
  if (outcome.status === 'missing') return opensOutside()
  if (outcome.status === 'failed') {
    state.conditionFailed = true
    const hidden = state.sensitivity.reveals(condition, context[ROW_ORIGINS])
    state.issues.push({
      message: hidden ? 'Failed to resolve form expression' : `Failed to resolve form expression: ${outcome.error}`,
      path,
      expression: condition,
      ...(!hidden && { originalError: outcome.error }),
    })
    return fallback
  }
  return outcome.value || opensOutside()
}

function evaluateRepeatedItem(
  field: FormField,
  value: unknown,
  fullId: string,
  context: EvaluationContext,
  state: EvaluationState,
  parentVisible: boolean,
  row: RowFrame,
): void {
  const visible =
    parentVisible &&
    evaluateCondition(field.visible, context, state, DEFAULTS.visible, [...fullId.split('.'), 'visible'])
  const required =
    visible && evaluateCondition(field.required, context, state, DEFAULTS.required, [...fullId.split('.'), 'required'])
  state.fields.set(fullId, { fieldId: fullId, visible, required, disabled: false, value })

  if (field.type === 'fieldset') {
    const nested =
      value !== null && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : undefined
    evaluateFields(field.fields, nested, context, state, fullId, visible, row)
  } else if (field.type === 'list' && Array.isArray(value)) {
    evaluateRows(field.item, value, fullId, state, visible, row)
  }
}

/** Evaluates every row of a list, each against its own row context. */
function evaluateRows(
  itemField: FormField,
  rows: unknown[],
  listId: string,
  state: EvaluationState,
  listVisible: boolean,
  enclosingRow: RowFrame | undefined,
): void {
  rows.forEach((value, index) => {
    const row: RowFrame = { value, origin: rowOriginOf(listId, index) }
    evaluateRepeatedItem(
      itemField,
      value,
      `${listId}[${index}]`,
      rowContext(state, row, enclosingRow),
      state,
      listVisible,
      row,
    )
  })
}

/**
 * Recursively evaluates fields including nested fieldsets.
 *
 * Visibility cascades: a child's effective visibility is its own `visible`
 * gate AND its parent fieldset's effective visibility, so a hidden container
 * hides its entire subtree. Required is gated by effective visibility (a field
 * that is not effectively visible can never be required); a parent's
 * `required` does NOT force its children, since an optional fieldset may still
 * contain required children once it is shown.
 *
 * @param fields - Field definitions
 * @param data - Field data values
 * @param context - Evaluation context
 * @param state - Evaluation state to accumulate results
 * @param prefix - Path prefix for nested fields
 * @param parentVisible - Effective visibility of the enclosing fieldset
 * @param row - The list row enclosing these fields, if any
 */
function evaluateFields(
  fields: Record<string, FormField> | undefined,
  data: Record<string, unknown> | undefined,
  context: EvaluationContext,
  state: EvaluationState,
  prefix: string = '',
  parentVisible: boolean = true,
  row?: RowFrame,
): void {
  if (!fields) return

  for (const [fieldId, field] of Object.entries(fields)) {
    const fullId = prefix ? `${prefix}.${fieldId}` : fieldId

    // Get the field value from data
    // Note: data is already scoped to the current nesting level,
    // so we always use fieldId (not the full path) to access values
    let value: unknown = undefined
    if (data) {
      value = data[fieldId]
    }

    // Effective visibility cascades from the parent; required follows from it.
    const visible =
      parentVisible &&
      evaluateCondition(field.visible, context, state, DEFAULTS.visible, [...fullId.split('.'), 'visible'])
    const required =
      visible &&
      evaluateCondition(field.required, context, state, DEFAULTS.required, [...fullId.split('.'), 'required'])

    // Create field runtime state
    // Note: disabled is not yet in the schema, so we default to false
    const fieldState: FieldRuntimeState = {
      fieldId: fullId,
      visible,
      required,
      disabled: false,
      value,
    }

    state.fields.set(fullId, fieldState)

    // Recursively handle fieldsets, threading this fieldset's effective
    // visibility down so a hidden container hides its children.
    if (field.type === 'fieldset') {
      const fieldset = field as FieldsetField
      const nestedData = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined

      evaluateFields(fieldset.fields, nestedData, context, state, fullId, visible, row)
    } else if (field.type === 'list' && Array.isArray(value)) {
      evaluateRows(field.item, value, fullId, state, visible, row)
    }
  }
}

/**
 * Evaluates all annex expressions.
 *
 * @param annexes - Annex definitions (keyed by ID)
 * @param context - Evaluation context
 * @param state - Evaluation state to accumulate results
 */
function evaluateAnnexes(
  annexes: Record<string, FormAnnex> | undefined,
  context: EvaluationContext,
  state: EvaluationState,
): void {
  if (!annexes) return

  for (const [annexId, annex] of Object.entries(annexes)) {
    // Evaluate conditional expressions
    const visible = evaluateCondition(annex.visible, context, state, DEFAULTS.visible, ['annexes', annexId, 'visible'])
    // Requiredness is effective only while the annex is visible. A hidden
    // required annex keeps its stored value but cannot block completion.
    const required =
      visible && evaluateCondition(annex.required, context, state, DEFAULTS.required, ['annexes', annexId, 'required'])

    const annexState: AnnexRuntimeState = {
      annexId,
      visible,
      required,
    }

    state.annexes.set(annexId, annexState)
  }
}

/**
 * Evaluates all form expressions and produces runtime state.
 *
 * This function:
 * 1. Builds the evaluation context (field values + defs keys)
 * 2. Evaluates visible/required/disabled for each field
 * 3. Evaluates visible/required for each annex
 * 4. Returns the complete runtime state
 *
 * @param form - The Form artifact
 * @param data - The data payload with field values
 * @returns FormEvaluationResult (StandardSchemaV1.Result format)
 *
 * @example
 * ```typescript
 * const form = {
 *   kind: 'form',
 *   name: 'test',
 *   version: '1.0.0',
 *   title: 'Test',
 *   fields: {
 *     age: { type: 'number' },
 *     drivingLicense: {
 *       type: 'text',
 *       visible: 'fields.age >= 18',
 *       required: 'isAdult'
 *     }
 *   },
 *   defs: {
 *     isAdult: {
 *       type: 'boolean',
 *       label: 'Adult Status',
 *       value: 'fields.age >= 18'
 *     }
 *   }
 * }
 *
 * const result = evaluateFormDefs(form, { fields: { age: 25 } })
 *
 * if ('value' in result) {
 *   const state = result.value
 *   console.log(state.fields.get('drivingLicense')?.visible) // true
 *   console.log(state.fields.get('drivingLicense')?.required) // true
 *   console.log(state.defsValues.get('isAdult')) // true
 * }
 * ```
 */
export function evaluateFormDefs(form: Form, data: FormDataPayload): FormEvaluationResult {
  let releaseContext: (() => void) | undefined
  try {
    // Build evaluation context (includes evaluated defs keys)
    const { context, issues: definitionIssues } = evaluateFormContext(form, data)
    releaseContext = markEvaluationContextReusable(context)

    // Initialize evaluation state
    const state: EvaluationState = {
      fields: new Map(),
      annexes: new Map(),
      defsValues: new Map(),
      issues: [...definitionIssues],
      conditionFailed: false,
      formContext: context,
      sensitivity: formSensitivity(form),
      opensOutside: outsideGate(form, data),
    }

    // Extract defs values from context
    if (form.defs) {
      for (const key of Object.keys(form.defs)) {
        const value = (context as Record<string, unknown>)[key]
        state.defsValues.set(key, value)
      }
    }

    // Evaluate all fields
    evaluateFields(form.fields, data.fields, context, state)

    // Evaluate all annexes
    evaluateAnnexes(form.annexes, context, state)

    // Return successful result
    const runtimeState: FormRuntimeState = {
      fields: state.fields,
      annexes: state.annexes,
      defsValues: state.defsValues,
      resolved: !state.conditionFailed,
      issues: state.issues,
    }

    releaseContext()
    releaseContext = undefined
    return { value: runtimeState }
  } catch (e) {
    releaseContext?.()
    const error = e instanceof Error ? e : new Error(String(e))

    // Keep Standard Schema's failure result for context/definition errors.
    // RuntimeForm and the fill-state adapter copy these diagnostics into an
    // unresolved runtime snapshot, so interaction gates still refuse unknown
    // state without changing the evaluator's public failure contract.
    return {
      issues: [{ message: `Form evaluation failed: ${error.message}`, path: [] }],
    }
  }
}
