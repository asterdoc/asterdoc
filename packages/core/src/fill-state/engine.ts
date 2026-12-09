/**
 * Fill-state engine — runtime state computation from a form and its current
 * data. Static dependency extraction lives in `./dependency-graph`.
 */

import type { Form, FormField, FieldsetField, Party, WitnessParty } from '@asterdoc/types'
import type {
  FillTarget,
  FillTargetOptions,
  FillItemState,
  FillBatchProblem,
  FillItemStatus,
  FillState,
  InapplicableFillItem,
  ConditionedFillItem,
} from './types'
import type { EvaluationIssue, FormRuntimeState } from '@/logic/runtime/evaluation/types'
import type { RuntimeContext } from '@/artifacts/shared/runtime-context'
import { evaluateFormDefs } from '@/logic/runtime/evaluation/form-evaluator'
import { buildFormBaseContext } from '@/logic/runtime/evaluation/context-builder'
import { evaluateFormRules } from '@/logic/runtime/evaluation/rule-evaluator'
import { evaluatePartyRequiredness } from '@/validation/party'
import { formWithRulesInScope, rulesNotChecked } from '@/validation/ownership'
import { buildFieldDependencyGraph, referencedIds, transitiveBlockers } from './dependency-graph'
import { fillNodeOf } from '@/logic/shared/list-paths'
import { fieldAtSegments } from '@/logic/shared/sensitive-values'
import { unprintedFieldNames, unprintedPartyNames } from './printed-names'
import { unprintedValueParts } from './printed-parts'
import { dataFillScope, ownershipRefusals } from './ownership-refusals'

/** A list row enclosing fields: its runtime id and item definition. */
interface RowScope {
  readonly id: string
  readonly field: FormField
}

/** The rows a field inside a list sees: `item`, and `parent` in a nested list. */
interface RowScopes {
  readonly item: RowScope
  readonly parent?: RowScope
}

/**
 * The runtime id an expression reference inside a row points at. `item.x` and
 * `parent.x` resolve against the bound rows; any other reference is a form-level
 * graph node. A path into a list's rows resolves to that list, as in the graph.
 */
function resolveRowReference(form: Form, ref: string, rows: RowScopes): string {
  const [root, ...rest] = ref.split('.')
  const row = root === 'item' ? rows.item : root === 'parent' ? rows.parent : undefined
  if (!row) return fillNodeOf(form.fields, ref)
  if (rest.length === 0 || row.field.type !== 'fieldset') return row.id
  return `${row.id}.${fillNodeOf(row.field.fields, rest.join('.'))}`
}

/** A field/annex's effective status from its visibility and required flags. */
function statusOf(visible: boolean, required: boolean): FillItemStatus {
  return !visible ? 'hidden' : required ? 'required' : 'optional'
}

// ============================================================================
// State Computation (runtime, from form + current data)
// ============================================================================

/** Check if a value counts as "filled". An empty string is unfilled, matching `isEmpty`. */
function isFilled(value: unknown): boolean {
  return value !== null && value !== undefined && value !== ''
}

function isFieldFilled(field: FormField, value: unknown): boolean {
  if (field.type !== 'list') return isFilled(value)
  return Array.isArray(value) && value.length >= (field.minItems ?? 0)
}

/** Check if a party role is filled (has at least one party) */
function isPartyFilled(parties: Record<string, unknown>, roleId: string): boolean {
  const val = parties[roleId]
  if (val === null || val === undefined) return false
  if (Array.isArray(val)) return val.length > 0
  return true
}

/** Check if an annex is filled */
function isAnnexFilled(annexes: Record<string, unknown>, annexId: string): boolean {
  return isFilled(annexes[annexId])
}

function carriesValue(value: unknown): boolean {
  if (value === null || value === undefined || value === '' || value === false) return false
  if (Array.isArray(value)) return value.some(carriesValue)
  if (typeof value === 'object') return Object.values(value).some(carriesValue)
  return true
}

function holdsRow(form: Form, item: FillItemState, value: unknown): boolean {
  if (item.kind !== 'field') return false
  if (item.key.endsWith(']')) return true
  return (
    Array.isArray(value) && value.length > 0 && fieldAtSegments(form.fields ?? {}, keyTokens(item.key))?.type === 'list'
  )
}

function keyTokens(key: string): string[] {
  return key.match(/[^.[\]]+/g) ?? []
}

function keyPrefixes(key: string): string[] {
  const prefixes: string[] = []
  for (const token of key.match(/[^.[\]]+|\[\d+\]/g) ?? []) {
    const last = prefixes[prefixes.length - 1]
    prefixes.push(last === undefined ? token : token.startsWith('[') ? `${last}${token}` : `${last}.${token}`)
  }
  return prefixes
}

function valueAtKey(values: Record<string, unknown>, key: string): unknown {
  let value: unknown = values
  for (const token of keyTokens(key)) {
    if (value === null || typeof value !== 'object') return undefined
    value = (value as Record<string, unknown>)[token]
  }
  return value
}

function hidingCondition(form: Form, runtimeState: FormRuntimeState, item: FillItemState): string | undefined {
  if (item.kind === 'annex') {
    const visible = (form.annexes as Record<string, { visible?: unknown }> | undefined)?.[item.key]?.visible
    return typeof visible === 'string' ? visible : undefined
  }
  const hidden = keyPrefixes(item.key).find((prefix) => runtimeState.fields.get(prefix)?.visible === false)
  if (hidden === undefined) return undefined
  const visible = fieldAtSegments(form.fields ?? {}, keyTokens(hidden))?.visible
  return typeof visible === 'string' ? visible : undefined
}

function inapplicableItems(
  form: Form,
  runtimeState: FormRuntimeState,
  done: readonly FillItemState[],
  fieldValues: Record<string, unknown>,
  annexValues: Record<string, unknown>,
): InapplicableFillItem[] {
  const found = done.flatMap((item): InapplicableFillItem[] => {
    if (item.visible || item.kind === 'party') return []
    const value = item.kind === 'annex' ? annexValues[item.key] : valueAtKey(fieldValues, item.key)
    if (!carriesValue(value) && !holdsRow(form, item, value)) return []
    const condition = hidingCondition(form, runtimeState, item)
    return condition === undefined ? [] : [{ ...item, condition }]
  })
  return found.filter((item) => !found.some((outer) => inside(item, outer)))
}

function answersOfRow(key: string, ref: string): string {
  const row = /^(.*\])\./.exec(key)?.[1]
  return row !== undefined && ref.startsWith('item.') ? `${row}.${ref.slice('item.'.length)}` : ref
}

function saysNo(value: unknown): boolean {
  return value === false || (typeof value === 'string' && value.trim().toLowerCase() === 'no')
}

function answersRead(form: Form, expression: string, seen: Set<string> = new Set()): string[] {
  return referencedIds(expression).flatMap((ref) => {
    const name = ref.replace(/^defs\./, '')
    const value =
      form.defs !== undefined && Object.hasOwn(form.defs, name)
        ? (form.defs[name] as { value?: unknown }).value
        : undefined
    if (typeof value !== 'string') return [ref]
    if (seen.has(name)) return []
    seen.add(name)
    return answersRead(form, value, seen)
  })
}

function yesFor(form: Form, key: string, no: unknown): unknown {
  const field = fieldAtSegments(form.fields ?? {}, keyTokens(key))
  if (typeof no === 'boolean' || field?.type === 'boolean') return true
  const options = field?.type === 'enum' ? field.enum.map((option) => option.value) : []
  return options.find((value) => String(value).trim().toLowerCase() === 'yes') ?? 'yes'
}

function withValueAtKey(values: Record<string, unknown>, key: string, value: unknown): Record<string, unknown> {
  const changed = structuredClone(values)
  const tokens = keyTokens(key)
  const parent = tokens.length === 1 ? changed : valueAtKey(changed, tokens.slice(0, -1).join('.'))
  if (parent !== null && typeof parent === 'object') (parent as Record<string, unknown>)[tokens.at(-1)!] = value
  return changed
}

const NOT_APPLICABLE = new Set(['n/a', 'not applicable'])

function saysNotApplicable(field: FormField, value: unknown): boolean {
  if (typeof value !== 'string') return false
  const text = value.trim().toLowerCase().replace(/\.$/, '')
  return NOT_APPLICABLE.has(text) || (text === 'none' && /"none"/i.test(field.description ?? ''))
}

const YES_EVALUATIONS = 100

/** An answer that says no, and the questions between it and an item that are not asked because of it. */
interface EarlierNo {
  readonly answer: string
  /** From the question next to the answer to the one the item's condition reads */
  readonly unasked: readonly string[]
}

function conditionsAround(form: Form, key: string): string[] {
  const segments = keyTokens(key)
  return segments.flatMap((_, index) => {
    const field = fieldAtSegments(form.fields ?? {}, segments.slice(0, index + 1))
    const own = index === segments.length - 1 ? [field?.visible, field?.required] : [field?.visible]
    return own.filter((condition) => typeof condition === 'string')
  })
}

function earlierNoes(
  form: Form,
  state: FormRuntimeState,
  fieldValues: Record<string, unknown>,
  key: string,
  seen: Set<string> = new Set(),
): EarlierNo[] {
  if (seen.has(key) || fieldAtSegments(form.fields ?? {}, keyTokens(key)) === undefined) return []
  seen.add(key)
  const read = conditionsAround(form, key).flatMap((condition) => answersRead(form, condition))
  const refs = [...new Set(read.map((ref) => answersOfRow(key, ref)))]
  const open = refs.filter((ref) => !carriesValue(valueAtKey(fieldValues, ref)) && isAsked(form, state, ref))
  if (open.some((ref) => state.fields.get(ref)?.required === true)) return []
  return refs.flatMap((ref): EarlierNo[] => {
    const value = valueAtKey(fieldValues, ref)
    if (saysNo(value)) return [{ answer: ref, unasked: [key] }]
    if (carriesValue(value) || open.includes(ref)) return []
    return earlierNoes(form, state, fieldValues, ref, seen).map(({ answer, unasked }) => ({
      answer,
      unasked: [...unasked, key],
    }))
  })
}

function possibleAnswers(form: Form, key: string): unknown[] | undefined {
  const field = fieldAtSegments(form.fields ?? {}, keyTokens(key))
  if (field?.type === 'boolean') return [true, false]
  if (field?.type === 'enum') return field.enum.map((option) => option.value)
  return undefined
}

function isAsked(form: Form, state: FormRuntimeState | undefined, key: string): boolean {
  const field = state?.fields.get(key)
  if (field?.visible !== true) return false
  return field.required || typeof fieldAtSegments(form.fields ?? {}, keyTokens(key))?.required !== 'string'
}

function underNoItems(
  form: Form,
  runtimeState: FormRuntimeState,
  done: readonly FillItemState[],
  fieldValues: Record<string, unknown>,
  evaluateWith: (fields: Record<string, unknown>) => FormRuntimeState | undefined,
): ConditionedFillItem[] {
  const states = new Map<string, FormRuntimeState | undefined>()
  const stateWith = (answers: ReadonlyArray<readonly [string, unknown]>): FormRuntimeState | undefined => {
    const id = JSON.stringify(answers)
    if (!states.has(id)) {
      if (states.size >= YES_EVALUATIONS) return undefined
      states.set(
        id,
        evaluateWith(answers.reduce((values, [key, value]) => withValueAtKey(values, key, value), fieldValues)),
      )
    }
    return states.get(id)
  }
  const yes = (key: string): readonly [string, unknown] => [key, yesFor(form, key, valueAtKey(fieldValues, key))]
  const requires = (itemKey: string, answers: ReadonlyArray<readonly [string, unknown]>): boolean =>
    stateWith(answers)?.fields.get(itemKey)?.required === true
  const opensThrough = (
    itemKey: string,
    unasked: readonly string[],
    answers: ReadonlyArray<readonly [string, unknown]>,
  ): boolean => {
    const [key, ...rest] = unasked
    if (key === undefined) return requires(itemKey, answers)
    if (!isAsked(form, stateWith(answers), key)) return false
    const values = possibleAnswers(form, key)
    if (values === undefined) return true
    return values.some((value) => opensThrough(itemKey, rest, [...answers, [key, value]]))
  }
  return done.flatMap((item): ConditionedFillItem[] => {
    if (item.kind !== 'field' || !item.visible || runtimeState.fields.get(item.key)?.required !== false) return []
    const field = fieldAtSegments(form.fields ?? {}, keyTokens(item.key))
    if (typeof field?.required !== 'string' || field.visible !== undefined) return []
    const value = valueAtKey(fieldValues, item.key)
    if (!carriesValue(value) || saysNotApplicable(field, value)) return []
    const read = [...new Set(answersRead(form, field.required).map((ref) => answersOfRow(item.key, ref)))]
    const noes = read.filter((key) => saysNo(valueAtKey(fieldValues, key)))
    const each = noes.filter((key) => requires(item.key, [yes(key)]))
    const direct = each.length === 0 && noes.length > 1 && requires(item.key, noes.map(yes)) ? noes : each
    const earlier = read
      .filter((key) => !carriesValue(valueAtKey(fieldValues, key)) && !isAsked(form, runtimeState, key))
      .flatMap((key) => earlierNoes(form, runtimeState, fieldValues, key))
      .filter(({ answer, unasked }) => opensThrough(item.key, unasked, [yes(answer)]))
      .map(({ answer }) => answer)
    const answers = [...new Set([...direct, ...earlier])]
    return answers.length === 0 ? [] : [{ ...item, condition: field.required, answers }]
  })
}

/** The values a fill state lists as given under a "no", as problems at the path of each value. */
export function underNoProblems(state: Pick<FillState, 'underNo'>): FillBatchProblem[] {
  return state.underNo.map((item) => ({
    path: `fields.${item.key}`,
    message: `A value is given, but ${item.answers.join(' and ')} ${item.answers.length === 1 ? 'is' : 'are'} answered no. The form asks for this value when: ${item.condition}`,
  }))
}

/**
 * The values a fill state lists as not applicable, as problems at the path of
 * each value, with the condition under which the target applies.
 */
export function notApplicableProblems(state: Pick<FillState, 'notApplicable'>): FillBatchProblem[] {
  return state.notApplicable.map((item) => ({
    path: `${item.kind === 'annex' ? 'annexes' : item.kind === 'party' ? 'parties' : 'fields'}.${item.key}`,
    message:
      item.reason ?? `A value is given, but this ${item.kind} does not apply. It applies when: ${item.condition}`,
    ...(item.cause !== undefined && { cause: item.cause }),
  }))
}

const inside = (item: FillItemState, outer: FillItemState): boolean =>
  item.kind === 'field' &&
  outer.kind === 'field' &&
  (item.key.startsWith(`${outer.key}.`) || item.key.startsWith(`${outer.key}[`))

/**
 * Build the set of all unfilled item ids (fields, parties, annexes).
 */
function getUnfilledIds(
  form: Form,
  fieldValues: Record<string, unknown>,
  partyValues: Record<string, unknown>,
  annexValues: Record<string, unknown>,
): Set<string> {
  const unfilled = new Set<string>()
  const walkRepeated = (field: FormField, value: unknown, fullId: string): void => {
    if (!isFieldFilled(field, value)) unfilled.add(fullId)
    if (field.type === 'fieldset') {
      const nested =
        value !== null && typeof value === 'object' && !Array.isArray(value)
          ? (value as Record<string, unknown>)
          : undefined
      walkFieldIds(field.fields, nested, fullId)
    } else if (field.type === 'list' && Array.isArray(value)) {
      value.forEach((item, index) => walkRepeated(field.item, item, `${fullId}[${index}]`))
    }
  }

  // Fields
  function walkFieldIds(
    fields: Record<string, FormField> | undefined,
    data: Record<string, unknown> | undefined,
    prefix: string = '',
  ) {
    if (!fields) return
    for (const [fieldId, field] of Object.entries(fields)) {
      const fullId = prefix ? `${prefix}.${fieldId}` : fieldId
      const value = data?.[fieldId]
      if (!isFieldFilled(field, value)) {
        unfilled.add(fullId)
      }
      if (field.type === 'fieldset') {
        const nested = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined
        walkFieldIds((field as FieldsetField).fields, nested, fullId)
      } else if (field.type === 'list' && Array.isArray(value)) {
        value.forEach((item, index) => walkRepeated(field.item, item, `${fullId}[${index}]`))
      }
    }
  }
  walkFieldIds(form.fields, fieldValues)

  // Parties
  if (form.parties) {
    for (const roleId of Object.keys(form.parties)) {
      if (!isPartyFilled(partyValues, roleId)) {
        unfilled.add(roleId)
      }
    }
  }

  // Annexes
  if (form.annexes) {
    for (const annexId of Object.keys(form.annexes)) {
      if (!isAnnexFilled(annexValues, annexId)) {
        unfilled.add(annexId)
      }
    }
  }

  return unfilled
}

/** A detached copy of an evaluation issue, so fill state never aliases runtime state. */
function cloneIssue(issue: EvaluationIssue): EvaluationIssue {
  return { ...issue, path: [...issue.path] }
}

/**
 * Computes the FillState for a draft form.
 */
export function computeFillState(
  form: Form,
  fieldValues: Record<string, unknown>,
  partyValues: Record<string, unknown>,
  annexValues: Record<string, unknown>,
  runtimeState: FormRuntimeState,
  options?: FillTargetOptions,
  witnessValues: readonly WitnessParty[] = [],
  contextValue?: RuntimeContext,
): FillState {
  const context = buildFormBaseContext(form, {
    fields: fieldValues,
    parties: partyValues as Record<string, Party | Party[]>,
    witnesses: witnessValues,
    context: contextValue,
  })
  for (const [key, value] of runtimeState.defsValues) {
    ;(context as Record<string, unknown>)[key] = value
  }
  const scope = dataFillScope(form, partyValues, contextValue, context)
  const refusals = scope ? ownershipRefusals(form, scope, fieldValues, partyValues, annexValues) : []
  const refusedItems = (done: readonly FillItemState[]): InapplicableFillItem[] =>
    refusals.map(({ kind, key, verdict }, index) => {
      const item = done.find((each) => each.kind === kind && each.key === key) ?? {
        kind,
        key,
        required: false,
        order: index,
        visible: true,
        status: 'optional' as const,
        filled: true,
        blockedBy: [],
        ...(!(verdict.cause === 'absent' && (verdict.waitsOn?.length ?? 0) > 0) && { outOfFill: true }),
      }
      return { ...item, condition: 'filledBy', reason: verdict.reason, cause: verdict.cause }
    })
  const notChecked = rulesNotChecked(form, contextValue?.as, contextValue?.given)
  const takenAsGiven = (item: FillItemState): boolean => {
    if (scope === undefined || item.kind === 'party') return false
    const verdict = item.kind === 'field' ? scope.field(item.key) : scope.annex(item.key)
    return !verdict.live && verdict.cause === 'given'
  }
  if (!runtimeState.resolved) {
    const defsValues: Record<string, unknown> = {}
    for (const [key, value] of runtimeState.defsValues) defsValues[key] = value
    return {
      phase: 'draft',
      summary: {
        requiredTotal: 0,
        requiredDone: 0,
        requiredRemaining: 0,
        completionPercent: 0,
      },
      defsValues,
      rules: { valid: false, errors: [], warnings: [], ...(notChecked.length > 0 && { notChecked }) },
      issues: runtimeState.issues.map(cloneIssue),
      openRequired: [],
      openOptional: [],
      blocked: [],
      done: [],
      notApplicable: refusedItems([]),
      underNo: [],
      unprintedNames: [],
      unprintedFieldNames: [],
      unprintedParts: [],
      fitWarnings: [],
      candidates: [],
      next: null,
    }
  }
  const requiredFirst = options?.requiredFirst !== false
  const includeOptional = options?.includeOptional === true

  const graph = buildFieldDependencyGraph(form)
  const unfilledIds = getUnfilledIds(form, fieldValues, partyValues, annexValues)

  const openRequired: FillItemState[] = []
  const openOptional: FillItemState[] = []
  const blocked: FillItemState[] = []
  const done: FillItemState[] = []

  /**
   * List rows are not graph nodes, so a field inside a row records its direct
   * dependencies by runtime id: its `visible` references (resolved against the
   * bound rows) and its container. Its blockers are resolved once every row is
   * walked, so a reference to a later sibling sees that sibling's dependencies.
   */
  const rowDeps = new Map<string, string[]>()
  const rowItems: FillItemState[] = []
  const rowBlockers = (id: string): string[] => {
    const blockers = new Set<string>()
    const visited = new Set<string>()
    const stack = [...(rowDeps.get(id) ?? [])]
    while (stack.length > 0) {
      const dep = stack.pop()!
      if (dep === id || visited.has(dep)) continue
      visited.add(dep)
      const nested = rowDeps.get(dep)
      if (nested) {
        if (unfilledIds.has(dep)) blockers.add(dep)
        stack.push(...nested)
        continue
      }
      if (graph.fillable.has(dep) && unfilledIds.has(dep)) blockers.add(dep)
      for (const blocker of transitiveBlockers(graph, dep, unfilledIds)) blockers.add(blocker)
    }
    return [...blockers]
  }

  let order = 0
  const addRowItem = (
    field: FormField,
    fullId: string,
    filled: boolean,
    containerId: string,
    rows: RowScopes,
  ): void => {
    rowDeps.set(fullId, [
      ...referencedIds(field.visible).map((ref) => resolveRowReference(form, ref, rows)),
      containerId,
    ])
    const fieldState = runtimeState.fields.get(fullId)
    const visible = fieldState?.visible ?? true
    const isRequired = fieldState?.required ?? false
    const item: FillItemState = {
      kind: 'field',
      key: fullId,
      required: isRequired,
      order: order++,
      visible,
      status: statusOf(visible, isRequired),
      filled,
      blockedBy: [],
    }
    rowItems.push(item)
    if (filled) done.push(item)
    else if (visible && isRequired) openRequired.push(item)
    else if (visible) openOptional.push(item)
    else blocked.push(item)
  }

  /** Walks the fields under `fullId`: a fieldset's children, or a list's rows. */
  const walkChildren = (field: FormField, value: unknown, fullId: string, rows?: RowScopes): void => {
    if (field.type === 'fieldset') {
      const nested =
        value !== null && typeof value === 'object' && !Array.isArray(value)
          ? (value as Record<string, unknown>)
          : undefined
      walkFieldsForState(field.fields, nested, fullId, rows)
    } else if (field.type === 'list' && Array.isArray(value)) {
      value.forEach((itemValue, index) => {
        const rowId = `${fullId}[${index}]`
        const row: RowScopes = { item: { id: rowId, field: field.item }, ...(rows && { parent: rows.item }) }
        addRowItem(field.item, rowId, isFieldFilled(field.item, itemValue), fullId, row)
        walkChildren(field.item, itemValue, rowId, row)
      })
    }
  }

  // --- Parties first ---
  if (form.parties) {
    for (const [roleId, partyDef] of Object.entries(form.parties)) {
      const filled = isPartyFilled(partyValues, roleId)
      const required = evaluatePartyRequiredness(partyDef, context)
      const item: FillItemState = {
        kind: 'party',
        key: roleId,
        required,
        order: order++,
        visible: true, // parties are always visible
        status: statusOf(true, required),
        filled,
        blockedBy: [],
      }

      if (filled) {
        done.push(item)
      } else {
        if (required) {
          openRequired.push(item)
        } else {
          openOptional.push(item)
        }
      }
    }
  }

  // --- Fields ---
  function walkFieldsForState(
    fields: Record<string, FormField> | undefined,
    data: Record<string, unknown> | undefined,
    prefix: string = '',
    rows?: RowScopes,
  ) {
    if (!fields) return
    for (const [fieldId, field] of Object.entries(fields)) {
      const fullId = prefix ? `${prefix}.${fieldId}` : fieldId
      const value = data?.[fieldId]
      const filled = isFieldFilled(field, value)

      if (rows) {
        addRowItem(field, fullId, filled, prefix, rows)
        walkChildren(field, value, fullId, rows)
        continue
      }

      const fieldState = runtimeState.fields.get(fullId)
      const visible = fieldState?.visible ?? true
      const isRequired = fieldState?.required ?? false

      // Transitive unfilled prerequisites that gate this field's visibility.
      const blockedBy = transitiveBlockers(graph, fullId, unfilledIds)

      const item: FillItemState = {
        kind: 'field',
        key: fullId,
        required: isRequired,
        order: order++,
        visible,
        status: statusOf(visible, isRequired),
        filled,
        blockedBy,
      }

      if (filled) {
        done.push(item)
      } else if (!visible && blockedBy.length > 0) {
        blocked.push(item)
      } else if (visible && isRequired) {
        openRequired.push(item)
      } else if (visible && !isRequired) {
        openOptional.push(item)
      } else if (!visible) {
        // Not visible and no blocked dependencies — effectively blocked without known cause
        blocked.push(item)
      }

      walkChildren(field, value, fullId)
    }
  }
  walkFieldsForState(form.fields, fieldValues)
  for (const item of rowItems) item.blockedBy = rowBlockers(item.key)

  // --- Annexes ---
  if (form.annexes) {
    for (const annexId of Object.keys(form.annexes)) {
      const filled = isAnnexFilled(annexValues, annexId)
      const annexState = runtimeState.annexes.get(annexId)
      const visible = annexState?.visible ?? true
      const isRequired = annexState?.required ?? false

      const blockedBy = transitiveBlockers(graph, annexId, unfilledIds)

      const item: FillItemState = {
        kind: 'annex',
        key: annexId,
        required: isRequired,
        order: order++,
        visible,
        status: statusOf(visible, isRequired),
        filled,
        blockedBy,
      }

      if (filled) {
        done.push(item)
      } else if (!visible && blockedBy.length > 0) {
        blocked.push(item)
      } else if (visible && isRequired) {
        openRequired.push(item)
      } else if (visible && !isRequired) {
        openOptional.push(item)
      } else if (!visible) {
        blocked.push(item)
      }
    }
  }

  if (scope) {
    const verdictOf = (item: FillItemState) =>
      item.kind === 'party'
        ? scope.party(item.key)
        : item.kind === 'field'
          ? scope.field(item.key)
          : scope.annex(item.key)
    const waitsOn = (verdict: ReturnType<typeof verdictOf>): readonly string[] =>
      !verdict.live && verdict.cause === 'absent' ? (verdict.waitsOn ?? []) : []
    const hold = (item: FillItemState, verdict: ReturnType<typeof verdictOf>): void => {
      const roles = waitsOn(verdict)
      item.required = false
      item.status = 'optional'
      if (roles.length === 0) item.outOfFill = true
      else item.blockedBy = [...new Set([...item.blockedBy, ...roles])]
    }
    const release = (items: FillItemState[]): void => {
      for (let index = items.length - 1; index >= 0; index--) {
        const item = items[index]!
        const verdict = verdictOf(item)
        if (verdict.live) continue
        items.splice(index, 1)
        const released: FillItemState = { ...item, blockedBy: [...item.blockedBy] }
        hold(released, verdict)
        blocked.push(released)
      }
    }
    const held = [...blocked]
    release(openRequired)
    release(openOptional)
    for (const item of held) {
      const verdict = verdictOf(item)
      if (!verdict.live) hold(item, verdict)
    }
    blocked.sort((a, b) => a.order - b.order)
    for (const item of done) {
      const verdict = verdictOf(item)
      if (verdict.live) continue
      item.required = false
      item.status = 'optional'
      if (waitsOn(verdict).length === 0) item.outOfFill = true
    }
  }

  // --- Summary ---
  const allRequired = [...openRequired, ...done.filter((d) => d.required), ...blocked.filter((b) => b.required)]
  const requiredTotal = allRequired.length
  const requiredDone = done.filter((d) => d.required).length
  const requiredRemaining = requiredTotal - requiredDone
  const completionPercent = requiredTotal === 0 ? 100 : Math.round((requiredDone / requiredTotal) * 100)

  // --- Rules ---
  // A computed value that failed is a logic issue, reported in `issues`, not a rule result.
  const ruleResult = evaluateFormRules(
    formWithRulesInScope(form, contextValue?.as, contextValue?.given),
    fieldValues,
    runtimeState.defsValues,
    context,
  )

  // --- Defs values ---
  const defsValues: Record<string, unknown> = {}
  for (const [k, v] of runtimeState.defsValues) {
    defsValues[k] = v
  }

  // --- Candidates (DAG order: prerequisites first, declaration order within a rank) ---
  const byDag = (a: FillItemState, b: FillItemState): number => {
    const ra = graph.topoRank.get(a.key) ?? Number.MAX_SAFE_INTEGER
    const rb = graph.topoRank.get(b.key) ?? Number.MAX_SAFE_INTEGER
    return ra !== rb ? ra - rb : a.order - b.order
  }
  const toTarget = (item: FillItemState): FillTarget => ({
    kind: item.kind,
    key: item.key,
    required: item.required,
    order: item.order,
  })
  const candidates: FillTarget[] = []

  if (requiredFirst) {
    for (const item of [...openRequired].sort(byDag)) candidates.push(toTarget(item))
    if (includeOptional) {
      for (const item of [...openOptional].sort(byDag)) candidates.push(toTarget(item))
    }
  } else {
    const combined = includeOptional ? [...openRequired, ...openOptional] : [...openRequired]
    for (const item of combined.sort(byDag)) candidates.push(toTarget(item))
  }

  return {
    phase: 'draft',
    summary: {
      requiredTotal,
      requiredDone,
      requiredRemaining,
      completionPercent,
    },
    defsValues,
    rules: {
      valid: ruleResult.valid,
      errors: ruleResult.errors,
      warnings: ruleResult.warnings,
      ...(notChecked.length > 0 && { notChecked }),
    },
    issues: runtimeState.issues.map(cloneIssue),
    openRequired,
    openOptional,
    blocked,
    done,
    notApplicable: [
      ...inapplicableItems(form, runtimeState, done, fieldValues, annexValues).filter((item) => !takenAsGiven(item)),
      ...refusedItems(done),
    ],
    underNo: underNoItems(form, runtimeState, done, fieldValues, (fields) => {
      const changed = evaluateFormDefs(form, {
        fields,
        parties: partyValues as Record<string, Party | Party[]>,
        witnesses: witnessValues,
        context: contextValue,
      })
      return 'value' in changed ? changed.value : undefined
    }),
    unprintedNames: unprintedPartyNames(form, partyValues),
    unprintedFieldNames: unprintedFieldNames(form, fieldValues),
    unprintedParts: unprintedValueParts(form, { fields: fieldValues, parties: partyValues }),
    fitWarnings: [],
    candidates,
    next: candidates[0] ?? null,
  }
}

/**
 * Get available fill targets from form state.
 */
export function getAvailableFillTargets(
  form: Form,
  fieldValues: Record<string, unknown>,
  partyValues: Record<string, unknown>,
  annexValues: Record<string, unknown>,
  runtimeState: FormRuntimeState,
  options?: FillTargetOptions,
  witnessValues: readonly WitnessParty[] = [],
  context?: RuntimeContext,
): FillTarget[] {
  const state = computeFillState(
    form,
    fieldValues,
    partyValues,
    annexValues,
    runtimeState,
    options,
    witnessValues,
    context,
  )
  return state.candidates
}

/**
 * Get next fill target from form state.
 */
export function getNextFillTarget(
  form: Form,
  fieldValues: Record<string, unknown>,
  partyValues: Record<string, unknown>,
  annexValues: Record<string, unknown>,
  runtimeState: FormRuntimeState,
  options?: FillTargetOptions,
  witnessValues: readonly WitnessParty[] = [],
  context?: RuntimeContext,
): FillTarget | null {
  const state = computeFillState(
    form,
    fieldValues,
    partyValues,
    annexValues,
    runtimeState,
    options,
    witnessValues,
    context,
  )
  return state.next
}
