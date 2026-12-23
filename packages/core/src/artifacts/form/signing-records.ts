import { z } from 'zod'
import type {
  Attestation,
  AttestationTarget,
  Form,
  PartySignatory,
  RuntimeParty,
  SignatureCapture,
  Signer,
  SigningField,
  WitnessParty,
} from '@asterdoc/types'
import { partySignerIds } from '@/primitives/party'
import { deepEqual } from '@/utils/equal'
import { ownValue } from '@/utils/own-value'
import { validatePerson, validateSignature } from '@/validation/validators'

export interface SigningState {
  form: Form
  parties: Record<string, RuntimeParty | RuntimeParty[]>
  signers: Record<string, Signer>
  signatories: Record<string, Record<string, PartySignatory[]>>
  signatureMap: SigningField[] | undefined
  captures: SignatureCapture[]
  witnesses: WitnessParty[]
  attestations: Attestation[]
}

const TimestampSchema = z.iso.datetime({ offset: true })
const CAPTURE_TYPES: readonly SignatureCapture['type'][] = ['signature', 'initials', 'capacity', 'printed_name']

export function isTimestamp(value: unknown): value is string {
  return TimestampSchema.safeParse(value).success
}

export function partiesOfRole(parties: SigningState['parties'], role: string): RuntimeParty[] {
  const value = ownValue(parties, role)
  if (value === undefined) return []
  return Array.isArray(value) ? value : [value]
}

export function witnessIdOf(attestation: Attestation): string {
  return attestation.witnessId ?? attestation.witness.id
}

function personProblem(person: unknown, whose: string): string | undefined {
  const result = validatePerson(person)
  return result.issues ? `${whose} is not a valid person: ${result.issues[0]?.message ?? 'invalid'}` : undefined
}

export function signerProblem(signerId: string, signer: Signer): string | undefined {
  return personProblem(signer?.person, `signer "${signerId}"`)
}

function signingPartyProblem(
  state: SigningState,
  { role, partyId, signerId }: Pick<AttestationTarget, 'role' | 'partyId' | 'signerId'>,
): string | undefined {
  const roles = Object.keys(state.form.parties ?? {})
  if (!roles.includes(role)) {
    return `Role "${role}" not found in form. Valid roles: ${roles.join(', ') || 'none'}`
  }
  const party = partiesOfRole(state.parties, role).find((candidate) => candidate.id === partyId)
  if (!party) return `party "${partyId}" not found for role "${role}"`
  const listed = state.signatories[role]?.[partyId]
  if (!(signerId === partyId && !listed?.length) && !ownValue(state.signers, signerId)) {
    return `Signer with ID "${signerId}" not found in registry`
  }
  if (!partySignerIds(party, listed).includes(signerId)) {
    return `signer "${signerId}" is not a signatory for party "${partyId}" in role "${role}"`
  }
  return undefined
}

function slotProblem(state: SigningState, locationId: string, signerId: string): string | undefined {
  if (state.signatureMap === undefined) return undefined
  const slot = state.signatureMap.find((field) => field.id === locationId)
  if (!slot) return `location "${locationId}" not found in signatureMap`
  if (slot.signerId !== signerId) {
    return `location "${locationId}" belongs to signer "${slot.signerId}", not "${signerId}"`
  }
  return undefined
}

export function signatureMapProblem(
  { parties, signers }: Pick<SigningState, 'parties' | 'signers'>,
  field: SigningField,
): string | undefined {
  const signerId = field?.signerId
  const known =
    ownValue(signers, signerId) !== undefined ||
    Object.keys(parties).some((role) => partiesOfRole(parties, role).some(({ id }) => id === signerId))
  return known ? undefined : `signer "${signerId}" is not a signer of this form`
}

export function reportedMapProblems(state: SigningState, map: readonly SigningField[]): string[] {
  const strangers = map.flatMap((field, index) => {
    const problem = signatureMapProblem(state, field)
    return problem === undefined ? [] : [`signatureMap[${index}]: ${problem}`]
  })
  if (strangers.length > 0 || map.length === 0) return strangers
  const signing = new Set(map.filter((field) => field.type === 'signature').map((field) => field.signerId))
  return Object.entries(state.form.parties ?? {}).flatMap(([role, definition]) =>
    definition.signature?.required === true
      ? partiesOfRole(state.parties, role).flatMap((party) =>
          partySignerIds(party, state.signatories[role]?.[party.id])
            .filter((signerId) => !signing.has(signerId))
            .map((signerId) => `signer "${signerId}" of party "${party.id}" must sign and has no signature field`),
        )
      : [],
  )
}

export function signatoryProblem(
  state: Pick<SigningState, 'form' | 'parties' | 'signers' | 'signatories'>,
  role: string,
  partyId: string,
  signatory: PartySignatory,
): string | undefined {
  if (!Object.hasOwn(state.form.parties ?? {}, role)) return `Role "${role}" not found in form`
  if (!ownValue(state.signers, signatory?.signerId))
    return `Signer with ID "${signatory?.signerId}" not found in registry`
  if (!partiesOfRole(state.parties, role).some((party) => party.id === partyId)) {
    return `party "${partyId}" not found for role "${role}"`
  }
  if (state.signatories[role]?.[partyId]?.some(({ signerId }) => signerId === signatory.signerId)) {
    return `signer "${signatory.signerId}" is already a signatory for party "${partyId}" in role "${role}"`
  }
  return undefined
}

export function captureProblem(state: SigningState, capture: SignatureCapture): string | undefined {
  const { role, partyId, signerId, locationId, type, timestamp } = capture
  if (!CAPTURE_TYPES.includes(type)) return `"${String(type)}" is not a capture type`
  if (typeof locationId !== 'string') return 'a capture needs a locationId'
  if (!isTimestamp(timestamp)) return `timestamp "${String(timestamp)}" is not an ISO 8601 date-time`
  const party = signingPartyProblem(state, capture)
  if (party) return party
  const place = slotProblem(state, locationId, signerId)
  if (place) return place
  const slot = state.signatureMap?.find((field) => field.id === locationId)
  if (slot && slot.type !== type) return `location "${locationId}" is a ${slot.type} field, not ${type}`
  const captured = state.captures.some(
    (existing) =>
      existing.role === role &&
      existing.partyId === partyId &&
      existing.signerId === signerId &&
      existing.locationId === locationId &&
      existing.type === type,
  )
  return captured ? `location "${locationId}" already has a ${type} capture for signer "${signerId}"` : undefined
}

function knownWitness(state: SigningState, witnessId: string): WitnessParty | undefined {
  return (
    state.witnesses.find((witness) => witness.id === witnessId) ??
    state.attestations.find((attestation) => attestation.witness?.id === witnessId)?.witness
  )
}

function witnessShapeProblem(witness: WitnessParty): string | undefined {
  if (typeof witness?.id !== 'string' || witness.id === '') return 'a witness needs an id'
  return personProblem(witness.party, `witness "${witness.id}"`)
}

export function witnessProblem(state: SigningState, witness: WitnessParty): string | undefined {
  const shape = witnessShapeProblem(witness)
  if (shape) return shape
  return knownWitness(state, witness.id) ? `Witness with ID "${witness.id}" already exists` : undefined
}

const targetLabel = ({ role, partyId, signerId, locationId }: AttestationTarget): string =>
  `signer "${signerId}" of party "${partyId}" in role "${role}"${locationId === undefined ? '' : ` at location "${locationId}"`}`

export function attestationProblem(state: SigningState, attestation: Attestation): string | undefined {
  const byReference = attestation.witnessId !== undefined
  const inline = attestation.witness !== undefined
  if (byReference && inline) return 'An attestation names its witness once: pass witnessId or witness, not both'
  if (!byReference && !inline) return 'An attestation must name its witness: pass witnessId or witness'
  if (inline) {
    const { witness } = attestation as { witness: WitnessParty }
    const shape = witnessShapeProblem(witness)
    if (shape) return shape
    const known = knownWitness(state, witness.id)
    if (known && !deepEqual(known, witness)) return `Witness ID "${witness.id}" already names another witness`
  } else if (!state.witnesses.some((witness) => witness.id === attestation.witnessId)) {
    return `Witness with ID "${attestation.witnessId}" not found`
  }
  const signature = validateSignature(attestation.signature)
  if (signature.issues) return `the witness signature is not valid: ${signature.issues[0]?.message ?? 'invalid'}`
  if (!Array.isArray(attestation.attestsTo) || attestation.attestsTo.length === 0) {
    return 'an attestation names at least one signature in attestsTo'
  }
  const witnessId = witnessIdOf(attestation)
  const attested = state.attestations
    .filter((existing) => witnessIdOf(existing) === witnessId)
    .flatMap((existing) => existing.attestsTo)
  for (const [index, target] of attestation.attestsTo.entries()) {
    const party = signingPartyProblem(state, target)
    if (party) return `attestsTo[${index}]: ${party}`
    const place = target.locationId === undefined ? undefined : slotProblem(state, target.locationId, target.signerId)
    if (place) return `attestsTo[${index}]: ${place}`
    if ([...attested, ...attestation.attestsTo.slice(0, index)].some((existing) => deepEqual(existing, target))) {
      return `witness "${witnessId}" already attests to ${targetLabel(target)}`
    }
  }
  return undefined
}

export function signatoriesOfUnchangedParties(
  signatories: SigningState['signatories'],
  before: SigningState['parties'],
  after: SigningState['parties'],
): SigningState['signatories'] {
  const kept: SigningState['signatories'] = {}
  for (const [role, byParty] of Object.entries(signatories)) {
    const previous = partiesOfRole(before, role)
    const current = partiesOfRole(after, role)
    const unchanged = Object.entries(byParty).filter(([partyId]) => {
      const party = current.find((candidate) => candidate.id === partyId)
      return (
        party !== undefined &&
        deepEqual(
          previous.find((candidate) => candidate.id === partyId),
          party,
        )
      )
    })
    if (unchanged.length > 0) kept[role] = Object.fromEntries(unchanged)
  }
  return kept
}
