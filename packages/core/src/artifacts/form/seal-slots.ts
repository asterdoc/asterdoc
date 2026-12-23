import type { Form, Layer, RuntimeParty, SignatureSlot, SigningField } from '@asterdoc/types'
import { partySignerIds } from '@/primitives/party'
import { ownValue } from '@/utils/own-value'

/**
 * Signature-slot planning for seal().
 *
 * A layer's `signatures` map declares every signing field once, with a
 * placement spec per slot. Planning turns those declarations into concrete
 * SigningFields (absolute placements) plus pending resolutions (anchor and
 * flow placements, resolved against the converted PDF by the placement
 * locator). Misconfiguration fails here, before any rendering, conversion,
 * or billing happens.
 */

/** Thrown before rendering when the seal configuration cannot succeed. */
export class SealConfigError extends Error {
  constructor(
    message: string,
    readonly problems: string[],
  ) {
    super(message)
    this.name = 'SealConfigError'
  }
}

export interface AnchorResolution {
  field: SigningField
  text: string
  occurrence?: number
  offsetX: number
  offsetY: number
}

export interface SlotPlan {
  /** Fully resolved fields (absolute placements), in slot declaration order. */
  resolved: SigningField[]
  /** Fields awaiting anchor-text resolution against the converted PDF. */
  anchors: AnchorResolution[]
  /** Fields awaiting marker resolution ('flow' placement). */
  flow: SigningField[]
  /** Slots skipped because their party index is unfilled. */
  skipped: string[]
  /** Signers of a role that needs no signature, for whom the layer has no signature slot. */
  unplaced: string[]
}

/** How a signature field's final position was determined. */
export type PlacementProvenance = 'declared' | 'anchor' | 'marker'

/**
 * Result of prepareSeal(): the signature map and the exact (un-flattened)
 * PDF it describes, without canonicalizing or changing the form's phase.
 */
export interface SealPreparation {
  /** Converted PDF the signature map's coordinates describe (pre-flatten). */
  pdf: Uint8Array
  signatureMap: SigningField[]
  /** Resolution source per field id. */
  provenance: Record<string, PlacementProvenance>
  warnings: string[]
}

export function rolesWithSignatureSlot(slots: Readonly<Record<string, SignatureSlot>>): ReadonlySet<string> {
  return new Set(
    Object.values(slots)
      .filter((slot) => slot.type === 'signature')
      .map((slot) => slot.party.role),
  )
}

interface PlanInput {
  formDef: Form
  slots: Record<string, SignatureSlot>
  partyValues: Record<string, RuntimeParty | RuntimeParty[]>
  signatoryValues: Record<string, Record<string, { signerId: string }[]>>
}

const partyArrayFor = (partyValues: Record<string, RuntimeParty | RuntimeParty[]>, role: string): RuntimeParty[] => {
  const parties = ownValue(partyValues, role)
  return Array.isArray(parties) ? parties : parties ? [parties] : []
}

/**
 * Validate slot declarations and split them by resolution strategy.
 *
 * Fails loud on authoring errors (unknown roles, required-signature parties
 * with no signature slot, required slots without signatories) and on a signer who
 * would have no place to sign: a slot binds one signer per party, so a party
 * that must sign needs a signature slot at its index and no more than one signatory.
 * Skips slots whose party index has no filled party: multi-party templates
 * legitimately declare more slots than a given fill uses.
 */
export function buildSlotPlan({ formDef, slots, partyValues, signatoryValues }: PlanInput): SlotPlan {
  const problems: string[] = []
  const definedRoles = new Set(Object.keys(formDef.parties ?? {}))

  for (const [slotId, slot] of Object.entries(slots)) {
    if (!definedRoles.has(slot.party.role)) {
      problems.push(`slot "${slotId}" references unknown party role "${slot.party.role}"`)
    }
  }

  // Fail-loud formality: a party whose signature is required but that no
  // slot places would produce an unsignable "sealed" document.
  for (const [role, party] of Object.entries(formDef.parties ?? {})) {
    const requiresSignature = (party as { signature?: { required?: boolean } }).signature?.required
    if (!requiresSignature) continue
    if (!rolesWithSignatureSlot(slots).has(role)) {
      problems.push(`party role "${role}" requires a signature but no signature slot places it on this layer`)
    }
  }

  const hasPlace = (role: string, index: number, types: readonly SignatureSlot['type'][]): boolean =>
    Object.values(slots).some(
      (slot) => slot.party.role === role && (slot.party.index ?? 0) === index && types.includes(slot.type),
    )
  const unplaced: string[] = []
  for (const [role, party] of Object.entries(formDef.parties ?? {})) {
    const mustSign = party.signature?.required === true
    if (mustSign && !rolesWithSignatureSlot(slots).has(role)) continue
    for (const [index, filled] of partyArrayFor(partyValues, role).entries()) {
      const signatories = signatoryValues[role]?.[filled.id] ?? []
      const placed = hasPlace(role, index, mustSign ? ['signature'] : ['signature', 'initials'])
      const without = signatories.slice(placed ? 1 : 0).map(({ signerId }) => `"${signerId}"`)
      if (without.length === 0 && (placed || !mustSign)) continue
      const problem = placed
        ? `${role}[${index}] has ${signatories.length} signatories and one place to sign, so ${without.join(', ')} cannot sign`
        : `${role}[${index}] has no signature slot on this layer${without.length > 0 ? `, so ${without.join(', ')} cannot sign` : ''}`
      if (mustSign) problems.push(problem)
      else unplaced.push(problem)
    }
  }

  if (problems.length > 0) {
    throw new SealConfigError(
      `Cannot seal: ${problems.length} signature slot problem${problems.length === 1 ? '' : 's'}: ${problems.join('; ')}`,
      problems,
    )
  }

  // Signer bindings: "role:index" -> the party's first signer.
  const signerMap = new Map<string, string>()
  for (const roleId of Object.keys(partyValues)) {
    const partyArray = partyArrayFor(partyValues, roleId)
    for (let index = 0; index < partyArray.length; index++) {
      const party = partyArray[index]!
      const [signerId] = partySignerIds(party, signatoryValues[roleId]?.[party.id])
      if (signerId !== undefined) signerMap.set(`${roleId}:${index}`, signerId)
    }
  }

  const plan: SlotPlan = { resolved: [], anchors: [], flow: [], skipped: [], unplaced }
  const missingSignatories: string[] = []
  let signerIndex = 0

  for (const [slotId, slot] of Object.entries(slots)) {
    const partyIndex = slot.party.index ?? 0
    const partyArray = partyArrayFor(partyValues, slot.party.role)
    // A slot for an unfilled party index is not an error: templates declare
    // slots for the maximum cardinality (e.g. up to four tenants).
    if (partyIndex >= partyArray.length) {
      plan.skipped.push(`slot "${slotId}" skipped: ${slot.party.role}[${partyIndex}] is not filled`)
      continue
    }

    const signerId = signerMap.get(`${slot.party.role}:${partyIndex}`)
    if (!signerId) {
      if (slot.required !== false) {
        missingSignatories.push(`slot "${slotId}" (${slot.party.role}[${partyIndex}]) has no signatory`)
      }
      continue
    }

    const base: SigningField = {
      id: slotId,
      signerIndex: signerIndex++,
      signerId,
      type: slot.type,
      page: 1,
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      ...(slot.required !== undefined && { required: slot.required }),
      ...(slot.label && { label: slot.label }),
    }

    if (slot.placement === 'flow') {
      plan.flow.push(base)
    } else if ('anchor' in slot.placement) {
      plan.anchors.push({
        field: {
          ...base,
          width: slot.placement.width,
          height: slot.placement.height,
          anchor: {
            text: slot.placement.anchor.text,
            offsetX: slot.placement.anchor.offsetX ?? 0,
            offsetY: slot.placement.anchor.offsetY ?? 0,
          },
        },
        text: slot.placement.anchor.text,
        occurrence: slot.placement.anchor.occurrence,
        offsetX: slot.placement.anchor.offsetX ?? 0,
        offsetY: slot.placement.anchor.offsetY ?? 0,
      })
    } else {
      plan.resolved.push({
        ...base,
        page: slot.placement.page,
        x: slot.placement.x,
        y: slot.placement.y,
        width: slot.placement.width,
        height: slot.placement.height,
      })
    }
  }

  if (missingSignatories.length > 0) {
    throw new SealConfigError(
      `Cannot seal: ${missingSignatories.length} required slot${missingSignatories.length === 1 ? '' : 's'} without signatories: ${missingSignatories.join('; ')}`,
      missingSignatories,
    )
  }

  if (plan.resolved.length + plan.anchors.length + plan.flow.length === 0) {
    throw new SealConfigError(
      'Cannot seal: no signature slots could be mapped to signatories. Ensure parties have signatories assigned.' +
        (plan.skipped.length > 0 ? ` (${plan.skipped.join('; ')})` : ''),
      plan.skipped.length > 0 ? plan.skipped : ['no mappable slots'],
    )
  }

  return plan
}

/** True when the layer declares signature slots. */
export function hasSignatureSlots(
  layer: Layer | undefined,
): layer is Layer & { signatures: Record<string, SignatureSlot> } {
  return Boolean(layer?.signatures && Object.keys(layer.signatures).length > 0)
}
