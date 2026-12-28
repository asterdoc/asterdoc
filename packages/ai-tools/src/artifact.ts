import type { FormPayload } from './contracts'
import type { AsterdocToolsConfig } from './config'
import { createHttpResolver } from '@asterdoc/resolvers/http'
import { bytesToBase64, fetchPolicyFromConfig, MAX_LAYER_FILE_SIZE, safeFetch } from './registry-client'
import { truncateContent } from './model-output'

export type ArtifactKind = 'form' | 'document' | 'bundle' | 'checklist'

export function artifactKind(artifact: Record<string, unknown>): ArtifactKind | undefined {
  const kind = artifact.kind
  return kind === 'form' || kind === 'document' || kind === 'bundle' || kind === 'checklist' ? kind : undefined
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function asFormPayload(value: unknown): FormPayload {
  if (!isRecord(value)) return { fields: {} }
  const fields = isRecord(value.fields) ? structuredClone(value.fields) : {}
  const payload: FormPayload = { fields }
  if (isRecord(value.parties)) payload.parties = structuredClone(value.parties)
  if (isRecord(value.annexes)) payload.annexes = structuredClone(value.annexes)
  for (const [key, entry] of Object.entries(value)) {
    if (!(key in payload)) payload[key] = structuredClone(entry)
  }
  return payload
}

export function asChecklistPayload(value: unknown): Record<string, boolean | string> {
  if (!isRecord(value)) return {}
  return structuredClone(value) as Record<string, boolean | string>
}

type FormDraftView = {
  fields: Record<string, unknown>
  givenFields: Record<string, unknown>
  parties: Record<string, unknown>
  annexes: Record<string, unknown>
  signers?: Record<string, unknown>
  signatories?: Record<string, unknown>
}

function draftPayload(draft: FormDraftView, fields: Record<string, unknown>): FormPayload {
  const payload: FormPayload = {
    fields: structuredClone(fields),
    parties: structuredClone(draft.parties),
  }
  if (Object.keys(draft.annexes).length > 0) payload.annexes = structuredClone(draft.annexes)
  if (draft.signers && Object.keys(draft.signers).length > 0) payload.signers = structuredClone(draft.signers)
  if (draft.signatories && Object.keys(draft.signatories).length > 0)
    payload.signatories = structuredClone(draft.signatories)
  return payload
}

export function formDraftPayload(draft: FormDraftView): FormPayload {
  return draftPayload(draft, draft.givenFields)
}

export function formDraftValues(draft: FormDraftView): FormPayload {
  return draftPayload(draft, draft.fields)
}

export function contextSnapshot(value: unknown): Record<string, unknown> | undefined {
  if (!isRecord(value)) return undefined
  return structuredClone(value)
}

type ContextOptions = import('@asterdoc/core').RuntimeContextOptions

/** The party roles a tool input names for a fill. */
export interface FillRolesInput {
  as?: string[]
  given?: string[]
}

/**
 * The context of a fill: the clock of the evaluation context, and the party
 * roles. Roles stated in the input replace the roles of the evaluation
 * context as a pair; with none stated, the roles of the context stay.
 */
export function contextOptions(value: unknown, roles: FillRolesInput = {}): { context?: ContextOptions } | undefined {
  const snapshot = contextSnapshot(value)
  const source = roles.as !== undefined || roles.given !== undefined ? roles : (snapshot ?? {})
  const context = {
    ...(snapshot && { asOf: snapshot.asOf }),
    ...(source.as !== undefined && { as: source.as }),
    ...(source.given !== undefined && { given: source.given }),
  } as ContextOptions
  return Object.keys(context).length > 0 ? { context } : undefined
}

export function encodeOutput(bytes: Uint8Array | string): {
  content: string
  encoding: 'utf-8' | 'base64'
  byte_length: number
} {
  if (typeof bytes === 'string')
    return { content: bytes, encoding: 'utf-8', byte_length: new TextEncoder().encode(bytes).byteLength }
  return { content: bytesToBase64(bytes), encoding: 'base64', byte_length: bytes.byteLength }
}

/**
 * The resolver for an artifact's layer files: each path is read beneath the
 * artifact's `base_url`, through the tools' fetch policy. `undefined` when
 * there is no base URL.
 */
export function layerFileResolver(
  base_url: string | undefined,
  config?: AsterdocToolsConfig,
): ReturnType<typeof createHttpResolver> | undefined {
  if (!base_url) return undefined
  const policy = fetchPolicyFromConfig(config)
  return createHttpResolver({
    baseUrl: base_url,
    fetch: (url) => safeFetch(url, MAX_LAYER_FILE_SIZE, config?.fetch, policy),
  })
}

export function boundedPresentation(
  value: { content?: string; encoding?: 'utf-8' | 'base64'; byte_length?: number },
  options: { max_bytes?: number; include_content?: boolean } | undefined,
): { content?: string; byte_length?: number; truncated?: boolean } {
  if (!value.content) return { byte_length: value.byte_length }
  const maxBytes = options?.max_bytes
  const includeContent = options?.include_content !== false
  if (!includeContent) return { byte_length: value.byte_length, truncated: true }
  if (!maxBytes || !Number.isFinite(maxBytes)) return { content: value.content, byte_length: value.byte_length }
  const bounded = truncateContent(value.content, value.encoding ?? 'utf-8', maxBytes)
  return {
    content: bounded.content,
    byte_length: value.byte_length,
    ...(bounded.truncated ? { truncated: true } : {}),
  }
}
