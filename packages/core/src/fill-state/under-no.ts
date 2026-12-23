import type { Form, FormField } from '@asterdoc/types'
import type { FieldRuntimeState, FormRuntimeState } from '@/logic/runtime/evaluation/types'
import { fieldAtSegments } from '@/logic/shared/sensitive-values'
import type { ConditionedFillItem, FillBatchProblem, FillItemState, FillState } from './types'
import { referencedIds } from './dependency-graph'
import { carriesValue, keyTokens, valueAtKey } from './item-keys'
import { itemReadings, type Answers, type EvaluationWork, type ItemData } from './item-reading'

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

const NOT_APPLICABLE = new Set(['n/a', 'not applicable'])

function saysNotApplicable(field: FormField, value: unknown): boolean {
  if (typeof value !== 'string') return false
  const text = value.trim().toLowerCase().replace(/\.$/, '')
  return NOT_APPLICABLE.has(text) || (text === 'none' && /"none"/i.test(field.description ?? ''))
}

type StateOf = (key: string) => FieldRuntimeState | undefined

interface EarlierNo {
  readonly answer: string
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
  state: StateOf,
  fieldValues: Record<string, unknown>,
  key: string,
  seen: Set<string> = new Set(),
): EarlierNo[] {
  if (seen.has(key) || fieldAtSegments(form.fields ?? {}, keyTokens(key)) === undefined) return []
  seen.add(key)
  const read = conditionsAround(form, key).flatMap((condition) => answersRead(form, condition))
  const refs = [...new Set(read.map((ref) => answersOfRow(key, ref)))]
  const open = refs.filter((ref) => !carriesValue(valueAtKey(fieldValues, ref)) && isAsked(form, state, ref))
  if (open.some((ref) => state(ref)?.required === true)) return []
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

function isAsked(form: Form, state: StateOf, key: string): boolean {
  const field = state(key)
  if (field?.visible !== true) return false
  return field.required || typeof fieldAtSegments(form.fields ?? {}, keyTokens(key))?.required !== 'string'
}

function valuesUnderNo(
  form: Form,
  runtimeState: FormRuntimeState,
  done: readonly FillItemState[],
  data: ItemData,
  work: EvaluationWork,
): Pick<FillState, 'underNo' | 'underNoNotChecked'> {
  const fieldValues = data.fields
  const readingOf = itemReadings(form, data, work)
  const notChecked: string[] = []
  const given: StateOf = (key) => runtimeState.fields.get(key)
  const yes = (key: string): readonly [string, unknown] => [key, yesFor(form, key, valueAtKey(fieldValues, key))]
  const underNo = done.flatMap((item): ConditionedFillItem[] => {
    if (item.kind !== 'field' || !item.visible || given(item.key)?.required !== false) return []
    const field = fieldAtSegments(form.fields ?? {}, keyTokens(item.key))
    if (typeof field?.required !== 'string' || field.visible !== undefined) return []
    const value = valueAtKey(fieldValues, item.key)
    if (!carriesValue(value) || saysNotApplicable(field, value)) return []
    const read = [...new Set(answersRead(form, field.required).map((ref) => answersOfRow(item.key, ref)))]
    const noes = read.filter((key) => saysNo(valueAtKey(fieldValues, key)))
    const chains = read
      .filter((key) => !carriesValue(valueAtKey(fieldValues, key)) && !isAsked(form, given, key))
      .flatMap((key) => earlierNoes(form, given, fieldValues, key))
    if (noes.length === 0 && chains.length === 0) return []

    const reading = readingOf(item.key)
    let finished = true
    const stateWith = (answers: Answers): StateOf | undefined => {
      const state = reading.stateWith(answers)
      if (!state) finished = false
      return state
    }
    const requires = (answers: Answers): boolean => stateWith(answers)?.(item.key)?.required === true
    const opensThrough = (unasked: readonly string[], answers: Answers): boolean => {
      const [key, ...rest] = unasked
      if (key === undefined) return requires(answers)
      const state = stateWith(answers)
      if (!state || !isAsked(form, state, key)) return false
      const values = possibleAnswers(form, key)
      if (values === undefined) return true
      return values.some((each) => finished && opensThrough(rest, [...answers, [key, each]]))
    }
    const each = noes.filter((key) => requires([yes(key)]))
    const direct = each.length === 0 && noes.length > 1 && requires(noes.map(yes)) ? noes : each
    const earlier = chains
      .filter(({ answer, unasked }) => opensThrough(unasked, [yes(answer)]))
      .map(({ answer }) => answer)
    const answers = [...new Set([...direct, ...earlier])]
    if (answers.length === 0) {
      if (!finished) notChecked.push(item.key)
      return []
    }
    return [{ ...item, condition: field.required, answers }]
  })
  return { underNo, ...(notChecked.length > 0 && { underNoNotChecked: notChecked }) }
}

const LEAST_WORK = 200_000
const EVALUATIONS_OF_THE_FORM = 20

export function withValuesUnderNo(
  form: Form,
  state: Omit<FillState, 'underNo' | 'underNoNotChecked'>,
  runtimeState: FormRuntimeState,
  data: ItemData,
  work: EvaluationWork = { left: Math.max(LEAST_WORK, EVALUATIONS_OF_THE_FORM * runtimeState.fields.size) },
): FillState {
  if (!runtimeState.resolved) return { ...state, underNo: [] }
  return { ...state, ...valuesUnderNo(form, runtimeState, state.done, data, work) }
}

/** The values a fill state lists as given under a "no", as problems at the path of each value. */
export function underNoProblems(state: Pick<FillState, 'underNo'>): FillBatchProblem[] {
  return state.underNo.map((item) => ({
    path: `fields.${item.key}`,
    message: `A value is given, but ${item.answers.join(' and ')} ${item.answers.length === 1 ? 'is' : 'are'} answered no. The form asks for this value when: ${item.condition}`,
  }))
}
