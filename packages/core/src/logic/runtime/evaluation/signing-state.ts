/**
 * The signing state the signing predicates read, and how it follows from a
 * filled form's signing records.
 */

import type { Attestation, PartySignatory, SignatureCapture } from '@asterdoc/types'
import { ownValue } from '@/utils/own-value'

/**
 * Who has signed, as the signing predicates (`signedCount`, `allSigned`,
 * `anySigned`, `allWitnessesSigned`, `anyWitnessSigned`) read it. The caller
 * that holds the signing records supplies it; with none, nobody has signed.
 */
export interface SigningState {
  /** By role, the ids of the parties that have signed. */
  readonly parties?: Readonly<Record<string, readonly string[]>>
  /** The ids of the witnesses who have attested. */
  readonly witnesses?: readonly string[]
}

/**
 * The signing state of a form's signing records: a party has signed once the
 * signature of each of its signatories is captured (initials and typed text do
 * not count), and a witness once it has attested. A party with no signatories
 * signs for itself.
 */
export function signingStateOf(
  captures: readonly SignatureCapture[],
  attestations: readonly Attestation[],
  signatories: Readonly<Record<string, Readonly<Record<string, readonly PartySignatory[]>>>> = {},
): SigningState {
  const signed = captures.filter((capture) => capture.type === 'signature')
  const parties: Record<string, string[]> = {}
  for (const capture of signed) {
    const waiting = (ownValue(ownValue(signatories, capture.role), capture.partyId) ?? []).some(
      ({ signerId }) =>
        !signed.some(
          (other) => other.role === capture.role && other.partyId === capture.partyId && other.signerId === signerId,
        ),
    )
    if (waiting) continue
    const ids = (parties[capture.role] ??= [])
    if (!ids.includes(capture.partyId)) ids.push(capture.partyId)
  }
  const witnesses = new Set<string>()
  for (const attestation of attestations) {
    const id = attestation.witnessId ?? attestation.witness?.id
    if (id !== undefined) witnesses.add(id)
  }
  return { parties, witnesses: [...witnesses] }
}
