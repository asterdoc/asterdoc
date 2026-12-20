import { randomBytes } from 'node:crypto'
import { rename, unlink, writeFile } from 'node:fs/promises'
import { parse, toYAML, upgradeArtifact, validate, type Artifact } from '@asterdoc/core'
import { isScalar, parseDocument } from 'yaml'
import type { LocalFileSystem } from './local-fs.js'

export type ArtifactSourceFormat = 'json' | 'yaml'

export interface ArtifactFileReference {
  path: string
  checksum?: string
  propertyPath: string[]
}

/**
 * An artifact file's definition as stored, and the same definition upgraded
 * in memory to the current schema version. Readers use `artifact`; a command
 * that edits the file or serves it uses `stored`, so the file keeps its
 * `$schema`.
 */
export interface ArtifactFileDefinition<T = unknown> {
  stored: T
  artifact: T
}

/**
 * Parse an artifact file's content (JSON or YAML) and apply the schema
 * version rule for artifact files: `$schema` must be present and readable by
 * this SDK.
 */
export function parseArtifactFile(raw: string): ArtifactFileDefinition {
  const stored = parse(raw)
  return { stored, artifact: upgradeArtifact(stored, { required: true }).artifact }
}

/** Parse and structurally validate one artifact source. */
export function loadValidatedArtifact(raw: string): ArtifactFileDefinition<Artifact> {
  const { stored, artifact } = parseArtifactFile(raw)
  const result = validate(artifact)
  if (result.issues) {
    const details = result.issues
      .map((issue) => {
        const location = issue.path?.length ? issue.path.map(String).join('.') : 'root'
        return `${location}: ${issue.message}`
      })
      .join(', ')
    throw new Error(`Invalid artifact: ${details}`)
  }
  return { stored: stored as Artifact, artifact: artifact as Artifact }
}

/** Infer the serialized artifact format from its file name. */
export function artifactSourceFormatOf(filePath: string): ArtifactSourceFormat {
  return /\.ya?ml$/i.test(filePath) ? 'yaml' : 'json'
}

/** Serialize a newly-created artifact in the requested source format. */
export function serializeArtifactFile(value: unknown, format: ArtifactSourceFormat): string {
  return format === 'yaml' ? toYAML(value) : `${JSON.stringify(value, null, 2)}\n`
}

/** Resolve an artifact/data output format from flags, a file name, and a fallback. */
export function outputFormatOf(options: {
  json?: boolean
  yaml?: boolean
  filePath?: string
  fallback?: ArtifactSourceFormat
}): ArtifactSourceFormat {
  if (options.json) return 'json'
  if (options.yaml) return 'yaml'
  if (options.filePath) return artifactSourceFormatOf(options.filePath)
  return options.fallback ?? 'json'
}

export function formatArtifactEdit(filePath: string, original: string, artifact: unknown): string {
  if (artifactSourceFormatOf(filePath) === 'json') {
    return serializeArtifactFile(artifact, 'json')
  }

  const document = parseDocument(original)
  syncYamlDocument(document, document.toJS(), artifact, [])
  return document.toString()
}

export async function writeFileAtomic(filePath: string, content: string): Promise<void> {
  const tempPath = `${filePath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
  try {
    await writeFile(tempPath, content, 'utf-8')
    await rename(tempPath, filePath)
  } catch (error) {
    await unlink(tempPath).catch(() => {})
    throw error
  }
}

/** Validate and write an edited artifact while retaining YAML comments. */
export async function writeArtifactEdit(
  storage: LocalFileSystem,
  filePath: string,
  original: string,
  artifact: Artifact,
): Promise<void> {
  const validation = validate(artifact)
  if (validation.issues) {
    const details = validation.issues
      .map((issue) => {
        const location = issue.path?.length ? issue.path.map(String).join('.') : 'root'
        return `${location}: ${issue.message}`
      })
      .join(', ')
    throw new Error(`Edited artifact is invalid: ${details}`)
  }

  await storage.writeFile(filePath, formatArtifactEdit(filePath, original, artifact))
}

function deepEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((value, index) => deepEqual(value, right[index]))
  }
  if (isRecord(left) && isRecord(right)) {
    const keys = Object.keys(left)
    return (
      keys.length === Object.keys(right).length &&
      keys.every((key) => Object.hasOwn(right, key) && deepEqual(left[key], right[key]))
    )
  }
  return false
}

function syncYamlDocument(
  document: ReturnType<typeof parseDocument>,
  before: unknown,
  after: unknown,
  path: (string | number)[],
): void {
  if (isRecord(before) && isRecord(after)) {
    for (const key of Object.keys(before)) {
      if (!Object.hasOwn(after, key)) document.deleteIn([...path, key])
    }
    for (const [key, value] of Object.entries(after)) {
      if (!Object.hasOwn(before, key)) document.setIn([...path, key], document.createNode(value))
      else syncYamlDocument(document, before[key], value, [...path, key])
    }
    return
  }
  if (Array.isArray(before) && Array.isArray(after) && before.length === after.length) {
    for (let index = 0; index < after.length; index++) {
      syncYamlDocument(document, before[index], after[index], [...path, index])
    }
    return
  }
  if (deepEqual(before, after)) return
  const node = document.getIn(path, true)
  if (isScalar(node) && (after === null || typeof after !== 'object')) {
    node.value = after
  } else {
    document.setIn(path, document.createNode(after))
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Walk every local file referenced by an artifact, including nested inline bundles. */
export function* fileReferencesOf(artifact: Artifact, prefix: string[] = []): Generator<ArtifactFileReference> {
  if ('layers' in artifact && artifact.layers) {
    for (const [key, layer] of Object.entries(artifact.layers)) {
      if (layer.kind !== 'file') continue
      yield { path: layer.path, checksum: layer.checksum, propertyPath: [...prefix, 'layers', key] }
      if (typeof layer.font === 'object') {
        yield { path: layer.font.path, checksum: layer.font.checksum, propertyPath: [...prefix, 'layers', key, 'font'] }
      }
    }
  }

  const record = artifact as unknown as Record<string, unknown>
  for (const field of ['instructions', 'agentInstructions'] as const) {
    const ref = record[field] as { kind?: string; path?: string; checksum?: string } | undefined
    if (ref?.kind === 'file' && ref.path) {
      yield { path: ref.path, checksum: ref.checksum, propertyPath: [...prefix, field] }
    }
  }

  if (artifact.kind === 'bundle') {
    for (const [index, item] of artifact.contents.entries()) {
      if (item.type === 'path') {
        yield { path: item.path, propertyPath: [...prefix, 'contents', String(index)] }
      } else if (item.type === 'inline') {
        yield* fileReferencesOf(item.artifact, [...prefix, 'contents', String(index), 'artifact'])
      }
    }
  }
}
