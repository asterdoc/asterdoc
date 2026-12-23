import type { DefinitionIntegrity, ExecutedFormJSON, SealIntegrity, SignableFormJSON } from '@asterdoc/types'
import { canonicalJson } from './canonical-json'
import { digestOf } from './digest'
import { contentHashOf } from './seal-integrity'

const encoder = new TextEncoder()

/** A saved form past its draft phase, which is the only kind a seal leaves. */
export type SealableFormJSON<F = unknown> = SignableFormJSON<F> | ExecutedFormJSON<F>

export type SealedRecord = Pick<
  SealableFormJSON,
  | 'fields'
  | 'parties'
  | 'annexes'
  | 'signers'
  | 'signatories'
  | 'targetLayer'
  | 'context'
  | 'signatureMap'
  | 'canonicalPdfHash'
>

export async function recordHashOf(record: SealedRecord, definition: DefinitionIntegrity): Promise<string> {
  return digestOf(
    encoder.encode(
      canonicalJson({
        definition: {
          contentHash: definition.contentHash,
          sdkVersion: definition.sdkVersion,
          migratedFrom: definition.migratedFrom,
          uncovered: definition.uncovered,
        },
        fields: record.fields,
        parties: record.parties,
        annexes: record.annexes,
        signers: record.signers,
        signatories: record.signatories,
        targetLayer: record.targetLayer,
        context: record.context,
        signatureMap: record.signatureMap,
        canonicalPdfHash: record.canonicalPdfHash,
      }),
    ),
  )
}

/** One thing about a sealed form that is not as its seal recorded it. */
export interface SealMismatch {
  /**
   * What does not match: the seal itself (missing or incomplete), the form
   * definition, the sealed record (values, parties, annexes, signers,
   * signatories, target layer, context, signature map), or the stored PDF.
   */
  part: 'seal' | 'definition' | 'record' | 'pdf'
  message: string
}

/** Thrown when a saved form is not the form its seal recorded. */
export class SealMismatchError extends Error {
  constructor(readonly mismatches: SealMismatch[]) {
    super(`The sealed form was changed after it was sealed: ${mismatches.map(({ message }) => message).join('; ')}`)
    this.name = 'SealMismatchError'
  }
}

export function isSealedRecord(json: object): boolean {
  const { signatureMap, canonicalPdfHash, integrity } = json as Partial<SealableFormJSON>
  return signatureMap !== undefined || canonicalPdfHash !== undefined || integrity !== undefined
}

const MISSING_PARTS = [
  ['signatureMap', (json) => Array.isArray(json.signatureMap)],
  ['canonicalPdfHash', (json) => typeof json.canonicalPdfHash === 'string'],
  ['integrity.contentHash', (json) => typeof json.integrity?.contentHash === 'string'],
  ['integrity.recordHash', (json) => typeof json.integrity?.recordHash === 'string'],
] as const satisfies readonly (readonly [string, (json: SealableFormJSON) => boolean])[]

async function hashOrReason(hash: () => Promise<string>): Promise<{ hash?: string; reason?: string }> {
  try {
    return { hash: await hash() }
  } catch (error) {
    if (!(error instanceof TypeError)) throw error
    return { reason: error.message }
  }
}

export async function sealMismatches(json: SealableFormJSON): Promise<SealMismatch[]> {
  const missing = MISSING_PARTS.filter(([, present]) => !present(json)).map(([name]) => name)
  if (missing.length > 0) {
    return [{ part: 'seal', message: `the seal is incomplete: ${missing.join(', ')} missing` }]
  }
  const integrity = json.integrity as SealIntegrity
  const mismatches: SealMismatch[] = []
  const content = await hashOrReason(() => contentHashOf(json.form))
  if (content.hash !== integrity.contentHash) {
    mismatches.push({
      part: 'definition',
      message: `the form definition does not match integrity.contentHash${content.reason ? ` (${content.reason})` : ''}`,
    })
  }
  const record = await hashOrReason(() => recordHashOf(json, integrity))
  if (record.hash !== integrity.recordHash) {
    mismatches.push({
      part: 'record',
      message: `the sealed record does not match integrity.recordHash${record.reason ? ` (${record.reason})` : ''}`,
    })
  }
  return mismatches
}
