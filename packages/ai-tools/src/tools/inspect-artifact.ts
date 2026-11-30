import type { FieldChild, FormField } from '@asterdoc/core'
import type { AsterdocToolsConfig } from '../config'
import { InspectArtifactInputSchema, type InspectArtifactInput, type InspectArtifactOutput } from '../contracts'
import { artifactKind, isRecord } from '../artifact'
import { errorFromUnknown } from '../errors'
import { resolveSource } from '../resolve-source'

type SectionName = 'metadata' | 'fields' | 'parties' | 'annexes' | 'items' | 'layers'

function boundedValue(value: unknown, max: number, depth = 0): unknown {
  if (depth >= 4) return '[nested value omitted]'
  if (Array.isArray(value)) return value.slice(0, max).map((entry) => boundedValue(entry, max, depth + 1))
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value)
        .slice(0, max)
        .map(([key, entry]) => [key, boundedValue(entry, max, depth + 1)]),
    )
  }
  return value
}

function entries(value: unknown, max: number): { value: unknown[]; truncated: boolean } {
  if (Array.isArray(value))
    return { value: value.slice(0, max).map((entry) => boundedValue(entry, max)), truncated: value.length > max }
  if (isRecord(value)) {
    const values = Object.entries(value)
      .slice(0, max)
      .map(([id, definition]) => {
        const projection = boundedValue(definition, max)
        return { id, ...(isRecord(projection) ? projection : { value: projection }) }
      })
    return { value: values, truncated: Object.keys(value).length > max }
  }
  return { value: [], truncated: false }
}

interface Describe {
  guidance: (field: unknown) => string | undefined
  children: (field: FormField, key: string) => FieldChild[]
}
type Owners = readonly string[] | null | undefined

interface Ownership {
  fieldOwners(key: string): Owners
  partyOwners(roleId: string): Owners
  annexOwners(annexId: string): Owners
}

function filledBy(owners: Owners): { filled_by?: string[] | null } {
  return owners === undefined ? {} : { filled_by: owners === null ? null : [...owners] }
}

function ownedEntries(
  value: unknown,
  max: number,
  owners: ((id: string) => Owners) | undefined,
): { value: unknown[]; truncated: boolean } {
  const result = entries(value, max)
  if (owners === undefined) return result
  return {
    ...result,
    value: result.value.map((entry) => {
      if (!isRecord(entry) || typeof entry.id !== 'string') return entry
      const rest = Object.fromEntries(Object.entries(entry).filter(([key]) => key !== 'filledBy'))
      return { ...rest, ...filledBy(owners(entry.id)) }
    }),
  }
}

function fieldSummary(
  definition: unknown,
  max: number,
  describe: Describe,
  ownership: Ownership | undefined,
  key: string,
  depth = 0,
): unknown {
  if (!isRecord(definition)) return definition
  const summary: Record<string, unknown> = { ...filledBy(ownership?.fieldOwners(key)) }
  for (const key of [
    'type',
    'label',
    'description',
    'required',
    'default',
    'min',
    'max',
    'minLength',
    'maxLength',
    'mask',
    'enum',
    'format',
    'items',
    'country',
    'codes',
  ]) {
    if (definition[key] !== undefined) summary[key] = boundedValue(definition[key], max, depth)
  }
  const input = describe.guidance(definition)
  if (input !== undefined) summary.input = input
  if (depth < 4) {
    const children = describe.children(definition as unknown as FormField, key)
    const fields = children.filter((child): child is Extract<FieldChild, { in: 'fields' }> => child.in === 'fields')
    if (definition.type === 'fieldset') {
      summary.fields = Object.fromEntries(
        fields
          .slice(0, max)
          .map((child) => [child.id, fieldSummary(child.field, max, describe, ownership, child.key, depth + 1)]),
      )
      if (fields.length > max) summary.fields_truncated = true
    }
    const item = children.find((child) => child.in === 'item')
    if (item !== undefined) summary.item = fieldSummary(item.field, max, describe, ownership, item.key, depth + 1)
  }
  return summary
}

function inspectSections(
  artifact: Record<string, unknown>,
  requested: SectionName[],
  max: number,
  describe: Describe,
  ownership: Ownership | undefined,
): { sections: Record<string, unknown>; truncated: boolean } {
  let truncated = false
  const sections: Record<string, unknown> = {}
  for (const section of requested) {
    if (section === 'metadata') {
      sections.metadata = {
        name: artifact.name,
        version: artifact.version,
        title: artifact.title,
        description: artifact.description,
        code: artifact.code,
        issuer: artifact.issuer,
        edition: artifact.edition,
        language: artifact.language,
      }
      continue
    }
    if (section === 'fields') {
      const fields = isRecord(artifact.fields)
        ? Object.fromEntries(
            Object.entries(artifact.fields)
              .slice(0, max)
              .map(([id, value]) => [id, fieldSummary(value, max, describe, ownership, id)]),
          )
        : {}
      sections.fields = fields
      truncated ||= isRecord(artifact.fields) && Object.keys(artifact.fields).length > max
      continue
    }
    if (section === 'parties' || section === 'annexes') {
      const result = ownedEntries(
        artifact[section],
        max,
        ownership && (section === 'parties' ? ownership.partyOwners : ownership.annexOwners),
      )
      sections[section] = result.value
      truncated ||= result.truncated
      continue
    }
    if (section === 'items') {
      const result = entries(artifact.items, max)
      sections.items = result.value
      truncated ||= result.truncated
      continue
    }
    const layerValue = isRecord(artifact.layers) ? artifact.layers : {}
    const result = entries(layerValue, max)
    sections.layers = result.value.map((entry) => {
      if (!isRecord(entry)) return entry
      const { id, kind, mimeType, path, title, description } = entry
      return { id, kind, mime_type: mimeType, path, title, description }
    })
    truncated ||= result.truncated
  }
  return { sections, truncated }
}

export async function executeInspectArtifact(
  input: InspectArtifactInput | Record<string, unknown>,
  config?: AsterdocToolsConfig,
): Promise<InspectArtifactOutput> {
  try {
    const normalized = InspectArtifactInputSchema.parse(input)
    const { fieldChildren, fieldInputGuidance, formOwnership, isForm, validate } = await import('@asterdoc/core')
    const { artifact } = await resolveSource(normalized, config)
    const sections = (normalized.sections ?? [
      'metadata',
      'fields',
      'parties',
      'annexes',
      'items',
      'layers',
    ]) as SectionName[]
    const ownership = isForm(artifact) && validate(artifact).issues === undefined ? formOwnership(artifact) : undefined
    const projection = inspectSections(
      artifact,
      sections,
      normalized.max_items ?? 100,
      { guidance: fieldInputGuidance, children: fieldChildren },
      ownership,
    )
    return {
      artifact_kind: artifactKind(artifact),
      name: typeof artifact.name === 'string' ? artifact.name : undefined,
      version: typeof artifact.version === 'string' ? artifact.version : undefined,
      title: typeof artifact.title === 'string' ? artifact.title : undefined,
      description: typeof artifact.description === 'string' ? artifact.description : undefined,
      sections: projection.sections,
      truncated: projection.truncated,
    }
  } catch (error) {
    return { sections: {}, truncated: false, error: errorFromUnknown(error, 'inspect_error') }
  }
}
