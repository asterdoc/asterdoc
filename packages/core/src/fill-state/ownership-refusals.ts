import type { Form, FormField } from '@asterdoc/types'
import type { FillTargetKind } from './types'
import type { OwnershipCause } from '@/types'
import type { EvaluationContext } from '@/logic/runtime/evaluation/types'
import type { RuntimeContext } from '@/artifacts/shared/runtime-context'
import { evaluatePartyRequiredness } from '@/validation/party'
import { fieldChildren, fillScope, type FillScope, type OwnershipVerdict } from '@/validation/ownership'

type Refused = Extract<OwnershipVerdict, { live: false }> & { cause: OwnershipCause }

export interface OwnershipRefusal {
  readonly kind: FillTargetKind
  readonly key: string
  readonly verdict: Refused
}

interface Judged {
  readonly holds: boolean
  readonly whole?: string
  readonly refusals: OwnershipRefusal[]
}

const NOTHING: Judged = { holds: false, refusals: [] }

function holdsValue(value: unknown): boolean {
  if (value === null || value === undefined || value === '') return false
  if (Array.isArray(value)) return value.some(holdsValue)
  if (typeof value === 'object') return Object.values(value).some(holdsValue)
  return true
}

function refusedVerdict(verdict: OwnershipVerdict): Refused | undefined {
  return verdict.live || verdict.cause === 'given' ? undefined : { ...verdict, cause: verdict.cause }
}

export function dataFillScope(
  form: Form,
  partyValues: Record<string, unknown>,
  contextValue: RuntimeContext | undefined,
  context: EvaluationContext,
): FillScope | undefined {
  return fillScope({
    form,
    as: contextValue?.as,
    given: contextValue?.given,
    present: (roleId) => partyPresent(partyValues[roleId]),
    demanded: (roleId) => {
      const party = form.parties?.[roleId]
      return party !== undefined && evaluatePartyRequiredness(party, context)
    },
  })
}

function judgeField(scope: FillScope, field: FormField, value: unknown, key: string, row: boolean): Judged {
  const held = valueChildren(scope, field, value, key).filter((child) => child.holds)
  const container = field.type === 'fieldset' || field.type === 'list'
  const own = held.length === 0 && (row || (!container && holdsValue(value)))
  if (!own && held.length === 0) return NOTHING
  const nested = held.flatMap((child) => child.refusals)
  const verdict = refusedVerdict(scope.field(key))
  if (verdict === undefined) return { holds: true, refusals: nested }
  if (held.every((child) => child.whole === verdict.reason))
    return { holds: true, whole: verdict.reason, refusals: [{ kind: 'field', key, verdict }] }
  return { holds: true, refusals: nested }
}

export function fieldOwnershipRefusals(
  scope: FillScope,
  field: FormField,
  value: unknown,
  key: string,
): OwnershipRefusal[] {
  return judgeField(scope, field, value, key, key.endsWith(']')).refusals
}

function valueChildren(scope: FillScope, field: FormField, value: unknown, key: string): Judged[] {
  if (field.type === 'list') {
    if (!Array.isArray(value)) return []
    return value.map((row, index) => judgeField(scope, field.item, row, `${key}[${index}]`, true))
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return []
  const values = value as Record<string, unknown>
  return fieldChildren(field, key).flatMap((child) =>
    child.in === 'fields' ? [judgeField(scope, child.field, values[child.id], child.key, false)] : [],
  )
}

function partyPresent(value: unknown): boolean {
  if (value === null || value === undefined) return false
  return !Array.isArray(value) || value.length > 0
}

export function ownershipRefusals(
  form: Form,
  scope: FillScope,
  fieldValues: Record<string, unknown>,
  partyValues: Record<string, unknown>,
  annexValues: Record<string, unknown>,
): OwnershipRefusal[] {
  const refusals: OwnershipRefusal[] = []
  for (const roleId of Object.keys(form.parties ?? {})) {
    if (!partyPresent(partyValues[roleId])) continue
    const verdict = refusedVerdict(scope.party(roleId))
    if (verdict) refusals.push({ kind: 'party', key: roleId, verdict })
  }
  for (const [id, field] of Object.entries(form.fields ?? {})) {
    refusals.push(...judgeField(scope, field, fieldValues[id], id, false).refusals)
  }
  const declared = Object.keys(form.annexes ?? {})
  const additional = form.allowAdditionalAnnexes === true ? Object.keys(annexValues) : []
  for (const annexId of new Set([...declared, ...additional])) {
    const value = annexValues[annexId]
    if (value === null || value === undefined || value === '') continue
    const verdict = refusedVerdict(scope.annex(annexId))
    if (verdict) refusals.push({ kind: 'annex', key: annexId, verdict })
  }
  return refusals
}
