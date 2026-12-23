import {
  isAlias,
  isMap,
  isScalar,
  isSeq,
  LineCounter,
  parseDocument,
  visit,
  type Document,
  type Node,
  type YAMLMap,
} from 'yaml'
import { ASTERDOC_SCHEMA_URL, SCHEMA_VERSION, type SchemaVersion } from '@asterdoc/schemas'
import { validate } from '@/validation/artifact'
import { findSchemaVersionError } from '@/serialization/schema-version'
import { deepEqual } from '@/utils/equal'
import { SchemaMigrationError } from './errors'
import { convert, isObject, sourceVersion } from './convert'
import { MIGRATION_STEPS, type ArtifactObject, type MigrationStep } from './steps'

export interface MigrateOptions {
  /**
   * The version to migrate from when `$schema` names no published version:
   * it is missing, undated (`schema.json`), unpublished, or not an Asterdoc address.
   */
  from?: SchemaVersion
  /** The ordered steps to apply. Defaults to `MIGRATION_STEPS`. */
  steps?: readonly MigrationStep[]
}

/** The outcome of migrating one artifact. */
export type ArtifactMigration =
  | { readonly status: 'current'; readonly version: SchemaVersion; readonly artifact: ArtifactObject }
  | {
      readonly status: 'migrated'
      readonly from: SchemaVersion
      readonly to: SchemaVersion
      /** The steps applied, in order. Empty when only `$schema` was written. */
      readonly steps: readonly MigrationStep[]
      readonly artifact: ArtifactObject
    }

/**
 * Migrate a parsed artifact to the current schema version.
 *
 * Applies every step from the artifact's version to the current one, in
 * order, and writes the current dated `$schema`. The input is never changed.
 * Fails with `SchemaMigrationError` when the version cannot be read, a step
 * cannot convert a value, or the result does not validate.
 */
export function migrateArtifact(input: unknown, options: MigrateOptions = {}): ArtifactMigration {
  if (!isObject(input) || typeof input.kind !== 'string') {
    throw new SchemaMigrationError('not-an-artifact', 'Expected an artifact: an object with a "kind".')
  }
  const { version, declared } = sourceVersion(input, options.from)
  if (version === SCHEMA_VERSION && declared && !findSchemaVersionError(input, { required: true })) {
    return { status: 'current', version, artifact: input }
  }

  const { chain, artifact } = convert(input, version, options.steps ?? MIGRATION_STEPS)

  const result = validate(artifact)
  if (result.issues) {
    const details = result.issues
      .map((issue) => {
        const path = issue.path?.length
          ? issue.path.map((part) => (typeof part === 'object' ? String(part.key) : String(part))).join('.')
          : '(root)'
        return `${path}: ${issue.message}`
      })
      .join('; ')
    throw new SchemaMigrationError(
      'invalid-result',
      `The artifact migrated to ${SCHEMA_VERSION} does not validate: ${details}`,
    )
  }

  return { status: 'migrated', from: version, to: SCHEMA_VERSION, steps: chain, artifact }
}

// ============================================================================
// Files
// ============================================================================

export type ArtifactSourceFormat = 'json' | 'yaml'

export interface MigrateSourceOptions extends MigrateOptions {
  /** The content's format. Detected when omitted: JSON first, then YAML. */
  format?: ArtifactSourceFormat
}

/** The outcome of migrating one artifact file's content. */
export type ArtifactSourceMigration =
  | { readonly status: 'current'; readonly version: SchemaVersion; readonly content: string }
  | {
      readonly status: 'migrated'
      readonly from: SchemaVersion
      readonly to: SchemaVersion
      readonly steps: readonly MigrationStep[]
      /** The rewritten content, in the same format as the input. */
      readonly content: string
    }

function refuseMergeKeys(document: Document, lines: LineCounter): void {
  visit(document, {
    Pair(_, { key, value }) {
      if (!isScalar(key) || key.value !== '<<' || key.type !== 'PLAIN' || isScalar(value)) return
      throw new SchemaMigrationError(
        'unparseable',
        `The file uses the YAML merge key "<<"${lineOf(key, lines)}, which Asterdoc does not read. Write the merged keys out in that place; an alias of a whole value, such as "copy: *name", is read.`,
      )
    },
  })
}

function lineOf(node: Node, lines: LineCounter): string {
  return node.range ? ` on line ${lines.linePos(node.range[0]).line}` : ''
}

function refuseAliasesInsideTheirValue(document: Document, lines: LineCounter): void {
  visit(document, {
    Alias(_, node, path) {
      const source = node.resolve(document)
      if (source === undefined || !path.includes(source)) return
      throw new SchemaMigrationError(
        'unparseable',
        `The YAML alias "*${node.source}"${lineOf(node, lines)} is inside the value it names, so the value has no end.`,
      )
    },
  })
}

function valueOf(document: Document): unknown {
  try {
    return document.toJS()
  } catch (error) {
    if (!(error instanceof ReferenceError)) throw error
    throw new SchemaMigrationError(
      'unparseable',
      error.message.startsWith('Excessive alias count')
        ? 'The file uses its aliases too many times to be read. Write the value out in some of the places that use an alias.'
        : `The file is not valid YAML: ${error.message}`,
    )
  }
}

function parseSource(
  content: string,
  format: ArtifactSourceFormat | undefined,
): { value: unknown; document?: Document } {
  if (format !== 'yaml') {
    try {
      return { value: JSON.parse(content) }
    } catch (error) {
      if (format === 'json') {
        throw new SchemaMigrationError('unparseable', `The file is not valid JSON: ${(error as Error).message}`)
      }
    }
  }
  const lines = new LineCounter()
  const document = parseDocument(content, { lineCounter: lines })
  if (document.errors.length > 0) {
    const reason = document.errors[0]?.message ?? 'unknown error'
    throw new SchemaMigrationError(
      'unparseable',
      `The file is not valid ${format === 'yaml' ? 'YAML' : 'JSON or YAML'}: ${reason}`,
    )
  }
  refuseMergeKeys(document, lines)
  refuseAliasesInsideTheirValue(document, lines)
  return { value: valueOf(document), document }
}

function pairOf(map: YAMLMap, key: string) {
  return map.items.find((pair) => String(isScalar(pair.key) ? pair.key.value : pair.key) === key)
}

function patchNode(document: Document, node: unknown, before: unknown, after: unknown): unknown {
  if (isAlias(node) || deepEqual(before, after)) return node
  if (isMap(node) && isObject(before) && isObject(after)) {
    for (const key of Object.keys(before)) {
      const pair = key in after ? undefined : pairOf(node, key)
      if (pair) node.items.splice(node.items.indexOf(pair), 1)
    }
    for (const [key, value] of Object.entries(after)) {
      const pair = pairOf(node, key)
      if (pair) pair.value = patchNode(document, pair.value, before[key], value)
      else node.set(key, document.createNode(value))
    }
    return node
  }
  if (isSeq(node) && Array.isArray(before) && Array.isArray(after) && before.length === after.length) {
    node.items = after.map((value, index) => patchNode(document, node.items[index], before[index], value))
    return node
  }
  // A changed scalar keeps its node, so its comments and quoting survive.
  if (isScalar(node) && (after === null || typeof after !== 'object')) {
    node.value = after
    return node
  }
  return document.createNode(after)
}

function settleAliases(document: Document, node: unknown, value: unknown): unknown {
  if (isAlias(node)) {
    const source = node.resolve(document)
    if (source && deepEqual(source.toJS(document), value)) return node
    const written = document.createNode(value)
    written.comment = node.comment
    written.commentBefore = node.commentBefore
    return written
  }
  if (isMap(node) && isObject(value)) {
    for (const pair of node.items) {
      const key = String(isScalar(pair.key) ? pair.key.value : pair.key)
      pair.value = settleAliases(document, pair.value, value[key])
    }
  } else if (isSeq(node) && Array.isArray(value)) {
    node.items = node.items.map((item, index) => settleAliases(document, item, value[index]))
  }
  return node
}

/** The editor's schema comment, pointed at an Asterdoc schema address. */
const LANGUAGE_SERVER_SCHEMA = /^(#\s*yaml-language-server:\s*\$schema=)https:\/\/schema\.asterdoc\.com\/\S+/m

function writeYaml(document: Document, before: unknown, after: ArtifactObject): string {
  document.contents = settleAliases(
    document,
    patchNode(document, document.contents, before, after),
    after,
  ) as typeof document.contents
  const root = document.contents
  if (isMap(root)) {
    const index = root.items.findIndex((pair) => (isScalar(pair.key) ? pair.key.value : pair.key) === '$schema')
    const [pair] = index > 0 ? root.items.splice(index, 1) : []
    const first = root.items[0]
    if (pair && first) {
      // A comment above the first key heads the file; it stays above $schema.
      const key = isScalar(pair.key) ? pair.key : document.createNode(pair.key)
      if (isScalar(first.key) && first.key.commentBefore) {
        key.commentBefore = first.key.commentBefore
        first.key.commentBefore = undefined
      }
      pair.key = key
      root.items.unshift(pair)
    }
  }
  return document.toString().replace(LANGUAGE_SERVER_SCHEMA, `$1${ASTERDOC_SCHEMA_URL}`)
}

function writeJson(original: string, after: ArtifactObject): string {
  const indent = /^([ \t]+)"/m.exec(original)?.[1] ?? 2
  const text = JSON.stringify(after, null, indent)
  return original.endsWith('\n') ? `${text}\n` : text
}

/**
 * Migrate an artifact file's content to the current schema version.
 *
 * The result keeps the input's format: JSON keeps its indentation, and YAML
 * keeps its comments and layout apart from the values that change.
 */
export function migrateArtifactSource(content: string, options: MigrateSourceOptions = {}): ArtifactSourceMigration {
  const parsed = parseSource(content, options.format)
  const migration = migrateArtifact(parsed.value, options)
  if (migration.status === 'current') return { status: 'current', version: migration.version, content }
  const rewritten = parsed.document
    ? writeYaml(parsed.document, parsed.value, migration.artifact)
    : writeJson(content, migration.artifact)
  return { status: 'migrated', from: migration.from, to: migration.to, steps: migration.steps, content: rewritten }
}
