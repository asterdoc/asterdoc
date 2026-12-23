/**
 * Authoring validation of what an artifact's layers refer to: the default
 * layer, the layer another takes its bindings from, and each signature slot's
 * party role, placement, and type. Every
 * problem here is one render or seal would hit, found from the definition
 * alone. Problems that depend on runtime options (a seal adapter, a renderer
 * override) are left to seal.
 */

import type { StandardSchemaV1 } from '@standard-schema/spec'
import type { Layer } from '@asterdoc/types'
import { isDocxMimeType, isPdfMimeType, isTextTemplateMimeType } from '@asterdoc/schemas'
import { textTemplateSigningDirectives, type SigningDirectiveUse } from '@asterdoc/render/text'
import { hasSignatureSlots, rolesWithSignatureSlot } from '@/artifacts/form/seal-slots'

/** An artifact that may declare layers, a default layer, and parties. */
interface LayeredArtifact {
  layers?: Record<string, Layer>
  defaultLayer?: string
  parties?: Record<string, { signature?: { required?: boolean } }>
}

/** Slot types 'flow' placement supports: the marks a signing directive draws. */
const FLOW_SLOT_TYPES: ReadonlySet<string> = new Set(['signature', 'initials'])

/**
 * Layers whose engines draw no flow marker: a PDF template has fixed
 * content, and core's seal passes signing markers to text renderers only.
 */
function noFlowEngine(mimeType: string): string | undefined {
  if (isPdfMimeType(mimeType)) return 'PDF'
  if (isDocxMimeType(mimeType)) return 'DOCX'
  return undefined
}

/**
 * Every 'flow' slot of a layer must be placed by a signing directive of its
 * type and location in the layer's template: seal() finds a flow slot only by
 * the marker that directive draws. A directive whose location is computed
 * could place any slot of its type, so it satisfies them all. Undefined
 * directives mean the template does not parse, which the template check
 * reports instead.
 */
export function flowPlacementIssues(
  key: string,
  layer: Layer,
  directives: SigningDirectiveUse[] | undefined,
): StandardSchemaV1.Issue[] {
  if (!directives) return []
  const issues: StandardSchemaV1.Issue[] = []
  for (const [slotId, slot] of Object.entries(layer.signatures ?? {})) {
    if (slot.placement !== 'flow' || !FLOW_SLOT_TYPES.has(slot.type)) continue
    const placed = directives.some(
      (use) => use.directive === slot.type && (use.location === undefined || use.location === slotId),
    )
    if (!placed) {
      issues.push({
        message: `Layer "${key}", slot "${slotId}": no {{${slot.type}(..., "${slotId}")}} in the template places this 'flow' slot`,
        path: ['layers', key, 'signatures', slotId],
      })
    }
  }
  return issues
}

function listed(names: string[]): string {
  return names.length > 0 ? names.map((name) => `"${name}"`).join(', ') : 'none'
}

function borrowedBindingIssues(layers: Record<string, Layer>): StandardSchemaV1.Issue[] {
  const bound = Object.keys(layers).filter((key) => {
    const layer = layers[key]!
    return isPdfMimeType(layer.mimeType) && 'bindings' in layer && layer.bindings !== undefined
  })
  return Object.entries(layers).flatMap(([key, layer]) => {
    const from = 'bindingsFrom' in layer ? layer.bindingsFrom : undefined
    if (from === undefined || bound.includes(key) || bound.includes(from)) return []
    const reason =
      from === key
        ? 'a layer cannot take its own bindings'
        : !Object.hasOwn(layers, from)
          ? 'no layer has that name'
          : 'that layer is not a PDF layer with bindings of its own'
    const sources = bound.filter((source) => source !== key)
    return [
      {
        message: `Layer "${key}" takes its bindings from "${from}", but ${reason}, so its boxes would print empty; PDF layers with bindings: ${listed(sources)}`,
        path: ['layers', key, 'bindingsFrom'],
      },
    ]
  })
}

/**
 * Check the default layer, every `bindingsFrom`, and every signature slot of an artifact's layers,
 * including that an inline template places each of its 'flow' slots.
 * `validateFileTemplates` checks the placement for file-backed templates.
 */
export function validateLayerReferences(artifact: LayeredArtifact): StandardSchemaV1.Issue[] {
  const layers = artifact.layers ?? {}
  const layerKeys = Object.keys(layers)
  const issues: StandardSchemaV1.Issue[] = []

  if (artifact.defaultLayer !== undefined && !Object.hasOwn(layers, artifact.defaultLayer)) {
    issues.push({
      message: `defaultLayer "${artifact.defaultLayer}" names no layer; declared layers: ${listed(layerKeys)}`,
      path: ['defaultLayer'],
    })
  }

  issues.push(...borrowedBindingIssues(layers))

  const parties = artifact.parties ?? {}
  const roles = Object.keys(parties)
  for (const [key, layer] of Object.entries(layers)) {
    if (!hasSignatureSlots(layer)) continue
    const slots = layer.signatures

    for (const [slotId, slot] of Object.entries(slots)) {
      const at = `Layer "${key}", slot "${slotId}"`
      const path = ['layers', key, 'signatures', slotId]
      if (!Object.hasOwn(parties, slot.party.role)) {
        issues.push({
          message: `${at}: party role "${slot.party.role}" is not declared; declared roles: ${listed(roles)}`,
          path,
        })
      }
      if (slot.placement !== 'flow') continue
      const engine = noFlowEngine(layer.mimeType)
      if (engine) {
        issues.push({
          message: `${at}: 'flow' placement needs a text-template layer; ${engine} layers use absolute or anchor placement`,
          path,
        })
      }
      if (!FLOW_SLOT_TYPES.has(slot.type)) {
        issues.push({ message: `${at}: 'flow' placement supports signature and initials, not "${slot.type}"`, path })
      }
    }

    if (layer.kind === 'inline' && isTextTemplateMimeType(layer.mimeType)) {
      issues.push(...flowPlacementIssues(key, layer, textTemplateSigningDirectives(layer.text)))
    }

    const placedRoles = rolesWithSignatureSlot(slots)
    for (const [role, party] of Object.entries(parties)) {
      if (party.signature?.required && !placedRoles.has(role)) {
        issues.push({
          message: `Layer "${key}": party role "${role}" requires a signature but no signature slot on this layer places it`,
          path: ['layers', key, 'signatures'],
        })
      }
    }
  }

  return issues
}
