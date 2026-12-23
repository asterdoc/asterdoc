import type {
  Attachment,
  Form,
  FormPhase,
  RuntimeContext,
  RuntimeFormJSON,
  RuntimeParty,
  SealIntegrity,
  SigningField,
} from '@asterdoc/types'
import { restoreRuntimeContext } from '@/artifacts/shared/runtime-context'
import { isSealedRecord, sealMismatches, SealMismatchError, type SealableFormJSON } from '@/integrity/seal-record'
import { deepClone } from '@/utils/clone'
import {
  validateAnnexesPatch,
  validateFieldsPatch,
  validatePartiesPatch,
  type ProgressiveValidationResult,
  type ValidationError,
} from '@/validation'
import { canonicalizationError, canonicalizeFieldValues } from '@/validation/canonicalize'
import { withoutEmpties } from './effective-values'
import {
  attestationProblem,
  captureProblem,
  isTimestamp,
  signatureMapProblem,
  signatoryProblem,
  signerProblem,
  witnessProblem,
  type SigningState,
} from './signing-records'

export interface SavedForm extends SigningState {
  phase: FormPhase
  fields: Record<string, unknown>
  parties: Record<string, RuntimeParty | RuntimeParty[]>
  annexes: Record<string, Attachment>
  targetLayer: string
  context: RuntimeContext
  defaulted: string[]
  canonicalPdfHash: string | undefined
  integrity: SealIntegrity | undefined
  executedAt: string | undefined
}

export type SavedFormResult = { success: true; value: SavedForm } | { success: false; errors: ValidationError[] }

const PHASES: readonly FormPhase[] = ['draft', 'signable', 'executed']

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export async function readSavedForm(form: Form, json: RuntimeFormJSON): Promise<SavedFormResult> {
  const phase = (json as { phase?: unknown }).phase as FormPhase
  if (!PHASES.includes(phase)) throw new TypeError(`Invalid form JSON: unknown phase "${String(phase)}"`)
  const saved = json as unknown as Record<string, unknown>
  if (phase === 'executed' && !isTimestamp(saved.executedAt)) {
    throw new TypeError('Invalid form JSON: an executed form needs executedAt, an ISO 8601 date-time')
  }
  const sealed = isSealedRecord(saved)
  if (sealed) {
    if (phase === 'draft') throw new TypeError('Invalid form JSON: a draft form has no seal')
    const mismatches = await sealMismatches(json as SealableFormJSON)
    if (mismatches.length > 0) throw new SealMismatchError(mismatches)
  }

  const errors: ValidationError[] = []
  const report = (field: string, message: string | undefined): void => {
    if (message !== undefined) errors.push({ field, message })
  }
  const recordAt = <T>(key: string): Record<string, T> => {
    if (isRecord(saved[key])) return saved[key] as Record<string, T>
    report(key, `${key} must be an object`)
    return {}
  }
  const listAt = <T>(key: string): T[] => {
    if (phase === 'draft') return []
    if (Array.isArray(saved[key])) return saved[key] as T[]
    report(key, `${key} must be a list`)
    return []
  }
  const checked = <T>(value: T, result: ProgressiveValidationResult<T>): T => {
    if (!result.success) {
      errors.push(...result.errors)
      return value
    }
    return sealed ? value : result.value
  }

  const rawFields = recordAt<unknown>('fields')
  const canonical = canonicalizeFieldValues(form.fields, rawFields, {
    mode: phase === 'draft' ? 'progressive' : 'complete',
    path: 'fields',
  })
  if (!canonical.success) errors.push(...canonical.issues.map(canonicalizationError))
  else if (Object.keys(rawFields).length > 0) {
    const result = validateFieldsPatch(form, withoutEmpties(rawFields))
    if (!result.success) errors.push(...result.errors)
  }
  const fields = canonical.success && !sealed ? ((canonical.value ?? {}) as Record<string, unknown>) : rawFields

  const rawParties = recordAt<RuntimeParty | RuntimeParty[]>('parties')
  const rawAnnexes = recordAt<Attachment>('annexes')
  const parties = checked(rawParties, validatePartiesPatch(form, rawParties))
  const annexes =
    Object.keys(rawAnnexes).length > 0 ? checked(rawAnnexes, validateAnnexesPatch(form, rawAnnexes)) : rawAnnexes

  const state: SigningState = {
    form,
    parties,
    signers: recordAt('signers'),
    signatories: {},
    signatureMap: sealed ? (saved.signatureMap as SigningField[]) : undefined,
    captures: [],
    witnesses: [],
    attestations: [],
  }
  for (const [signerId, signer] of Object.entries(state.signers)) {
    report(`signers.${signerId}`, signerProblem(signerId, signer))
  }
  for (const [role, byParty] of Object.entries(recordAt<unknown>('signatories'))) {
    for (const [partyId, listed] of Object.entries(isRecord(byParty) ? byParty : {})) {
      const path = `signatories.${role}.${partyId}`
      if (!Array.isArray(listed)) {
        report(path, 'signatories of a party must be a list')
        continue
      }
      for (const [index, signatory] of listed.entries()) {
        const problem = signatoryProblem(state, role, partyId, signatory)
        report(`${path}[${index}]`, problem)
        if (problem !== undefined) continue
        const held = state.signatories[role]?.[partyId] ?? []
        state.signatories[role] = { ...state.signatories[role], [partyId]: [...held, signatory] }
      }
    }
  }
  for (const [index, field] of (state.signatureMap ?? []).entries()) {
    report(`signatureMap[${index}]`, signatureMapProblem(state, field))
  }

  const collect = <T>(
    key: 'captures' | 'witnesses' | 'attestations',
    problemOf: (state: SigningState, item: T) => string | undefined,
  ): T[] => {
    const held: T[] = []
    for (const [index, item] of listAt<T>(key).entries()) {
      const problem = isRecord(item) ? problemOf({ ...state, [key]: held }, item) : `${key}[${index}] must be an object`
      report(`${key}[${index}]`, problem)
      if (problem === undefined) held.push(item)
    }
    return held
  }
  state.captures = collect('captures', captureProblem)
  state.witnesses = collect('witnesses', witnessProblem)
  state.attestations = collect('attestations', attestationProblem)

  const targetLayer = saved.targetLayer
  const layers = Object.keys(form.layers ?? {})
  if (typeof targetLayer !== 'string' || (layers.length > 0 && !layers.includes(targetLayer))) {
    report('targetLayer', `target layer "${String(targetLayer)}" is not a layer of this form`)
  }
  const defaulted = saved.defaulted ?? []
  if (!Array.isArray(defaulted) || defaulted.some((key) => typeof key !== 'string')) {
    report('defaulted', 'defaulted must be a list of field keys')
  }

  if (errors.length > 0) return { success: false, errors }
  return {
    success: true,
    value: deepClone({
      ...state,
      phase,
      fields,
      annexes,
      targetLayer: targetLayer as string,
      context: restoreRuntimeContext(saved.context as RuntimeContext),
      defaulted: defaulted as string[],
      canonicalPdfHash: saved.canonicalPdfHash as string | undefined,
      integrity: saved.integrity as SealIntegrity | undefined,
      executedAt: phase === 'executed' ? (saved.executedAt as string) : undefined,
    }),
  }
}
