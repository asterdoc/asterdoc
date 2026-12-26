/**
 * Schema version identity.
 *
 * Each version of the artifact schema is identified by a date and published
 * at a dated address, such as `https://schema.asterdoc.com/2026-11-17.json`.
 * Every change to the artifact schema creates a new dated version, and each
 * one ships with a migration step from the version before it. The current version
 * is the latest entry in `SCHEMA_VERSIONS`.
 */

/** Every published schema version, oldest first. The last entry is current. */
export const SCHEMA_VERSIONS = [
  '2026-10-28',
  '2026-11-06',
  '2026-11-10',
  '2026-11-12',
  '2026-11-17',
  '2026-11-26',
  '2026-12-04',
  '2026-12-22',
  '2026-12-23',
  '2026-12-25',
] as const

/** A published, dated schema version. */
export type SchemaVersion = (typeof SCHEMA_VERSIONS)[number]

/** The current schema version: the latest dated version. */
export const SCHEMA_VERSION = '2026-12-25' as const satisfies SchemaVersion

export const SCHEMA_BASE = 'https://schema.asterdoc.com'

/** Stable schema addresses used by CLI-owned configuration files. */
export const MANIFEST_SCHEMA_ID = `${SCHEMA_BASE}/manifest.json`
export const CONFIG_SCHEMA_ID = `${SCHEMA_BASE}/config.json`
export const LOCK_SCHEMA_ID = `${SCHEMA_BASE}/lock.json`
export const REGISTRY_SCHEMA_ID = `${SCHEMA_BASE}/registry.json`
export const REGISTRY_ITEM_SCHEMA_ID = `${SCHEMA_BASE}/registry-item.json`

/** Undated address of the latest bundle, kept for editors that follow it. */
export const SCHEMA_ROOT_ID = `${SCHEMA_BASE}/schema.json`

/** Dated address of the current version's bundle. */
export const SCHEMA_VERSIONED_ID = `${SCHEMA_BASE}/${SCHEMA_VERSION}.json`

// For individual schema URLs
export const schemaId = (name: string) => `${SCHEMA_BASE}/${SCHEMA_VERSION}/${name}.json`

/** The dated address of one schema version's bundle. */
export function schemaVersionUrl(version: SchemaVersion): string {
  return `${SCHEMA_BASE}/${version}.json`
}

/** Whether a string names a published schema version. */
export function isSchemaVersion(value: string): value is SchemaVersion {
  return (SCHEMA_VERSIONS as readonly string[]).includes(value)
}

/**
 * What an artifact's `$schema` address says about its schema version.
 *
 * - `known`: a dated Asterdoc address of a published version.
 * - `undated`: an Asterdoc address that names no version, such as `schema.json`.
 * - `unknown-version`: a dated Asterdoc address of a version that was never published.
 * - `foreign`: an address that is not an Asterdoc schema address.
 */
export type SchemaAddress =
  | { readonly kind: 'known'; readonly version: SchemaVersion }
  | { readonly kind: 'undated' }
  | { readonly kind: 'unknown-version'; readonly version: string }
  | { readonly kind: 'foreign' }

const DATED_ADDRESS = /^([0-9]{4}-[0-9]{2}-[0-9]{2})(?:\.json|\/[a-z][a-z0-9-]*\.json)$/

/**
 * Read the schema version an artifact's `$schema` address names.
 *
 * Both the dated bundle (`<base>/2026-11-06.json`) and a dated individual
 * schema (`<base>/2026-11-06/form.json`) name that version.
 */
export function readSchemaAddress(address: string): SchemaAddress {
  const prefix = `${SCHEMA_BASE}/`
  if (!address.startsWith(prefix)) return { kind: 'foreign' }
  const rest = address.slice(prefix.length)
  const match = DATED_ADDRESS.exec(rest)
  if (!match) return { kind: 'undated' }
  const version = match[1] as string
  return isSchemaVersion(version) ? { kind: 'known', version } : { kind: 'unknown-version', version }
}
