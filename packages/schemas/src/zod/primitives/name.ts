/**
 * Artifact name pattern
 *
 * Letters and digits, with single hyphens between them: no leading, trailing
 * or consecutive hyphens, and no underscores. It is the name rule for artifact
 * files, registry item files and lock file references.
 *
 * A registry manifest is stricter: its item names are lowercase only
 * (`COORDINATE_SEGMENT_PATTERN`), because a name there is a segment of a
 * reference such as `@acme/w-9`. Every manifest name passes this pattern, so
 * a registry can never list a name that core refuses to load; an artifact
 * file whose name has a capital letter cannot be listed under that name.
 */
export const ARTIFACT_NAME_PATTERN = /^[A-Za-z0-9]([A-Za-z0-9]|-[A-Za-z0-9])*$/

/**
 * A camelCase identifier used for artifact-owned keys. The names every
 * JavaScript object already has, such as `constructor` and `toString`, are
 * refused, because a value under one cannot be told from a missing value.
 */
export const IDENTIFIER_PATTERN =
  /^(?!(?:constructor|hasOwnProperty|isPrototypeOf|propertyIsEnumerable|toLocaleString|toString|valueOf)$)[a-z][a-zA-Z0-9_]*$/

const EVERY_OBJECT_HAS =
  'constructor|hasOwnProperty|isPrototypeOf|propertyIsEnumerable|toLocaleString|toString|valueOf|__defineGetter__|__defineSetter__|__lookupGetter__|__lookupSetter__|__proto__'

export const FREE_NAME_RULE = 'A name every object already has, such as "constructor" or "toString", cannot be used'

export const FREE_NAME_PATTERN = new RegExp(`^(?!(?:${EVERY_OBJECT_HAS})$)`)

export const CONTENT_KEY_PATTERN = new RegExp(`${FREE_NAME_PATTERN.source}[a-zA-Z][a-zA-Z0-9_-]*$`)

/**
 * Registry namespace pattern
 *
 * An `@` followed by a letter or digit, then letters, digits, hyphens or
 * underscores. It is the one namespace rule for the project manifest, the
 * global config and artifact references.
 */
export const REGISTRY_NAMESPACE_PATTERN = /^@[a-zA-Z0-9][a-zA-Z0-9-_]*$/

/** A direct-URL install's namespace: `@` and the URL's lowercase hostname. */
const HOSTNAME_NAMESPACE_SOURCE = '@[a-z0-9-]+(?:\\.[a-z0-9-]+)+'

const unanchored = (pattern: RegExp) => pattern.source.slice(1, -1)

/**
 * Installed artifact reference pattern (`@namespace/name`), the key of each
 * lock file entry. The namespace is a registry namespace, or `@<hostname>` for
 * an artifact added by direct URL; the name follows the artifact name rule.
 */
export const ARTIFACT_REFERENCE_PATTERN = new RegExp(
  `^(?:${unanchored(REGISTRY_NAMESPACE_PATTERN)}|${HOSTNAME_NAMESPACE_SOURCE})/${unanchored(ARTIFACT_NAME_PATTERN)}$`,
)
