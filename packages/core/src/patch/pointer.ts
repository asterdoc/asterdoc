export type JsonPointerSegment = string | number

/**
 * Escapes one reference token for an RFC 6901 JSON Pointer (`~` -> `~0`, `/` -> `~1`).
 */
export function escapeJsonPointerSegment(segment: JsonPointerSegment): string {
  return String(segment).replace(/~/g, '~0').replace(/\//g, '~1')
}

/**
 * Unescapes one RFC 6901 JSON Pointer reference token (`~1` -> `/`, `~0` -> `~`).
 * Throws when the token contains an invalid `~` escape sequence.
 */
export function unescapeJsonPointerSegment(segment: string): string {
  if (/~(?![01])/.test(segment)) {
    throw new Error(`Invalid JSON Pointer escape sequence in segment "${segment}"`)
  }
  return segment.replace(/~1/g, '/').replace(/~0/g, '~')
}

/**
 * Formats path segments as an RFC 6901 JSON Pointer string.
 * An empty segment list returns `""` (the root document).
 */
export function toJsonPointer(segments: readonly JsonPointerSegment[]): string {
  if (segments.length === 0) return ''
  return `/${segments.map(escapeJsonPointerSegment).join('/')}`
}

/**
 * Parses an RFC 6901 JSON Pointer string into unescaped reference tokens.
 * `""` returns `[]`. Throws on non-empty pointers that do not begin with `/`
 * or contain invalid `~` escape sequences.
 */
export function parseJsonPointer(pointer: string): string[] {
  if (pointer === '') return []
  if (!pointer.startsWith('/')) {
    throw new Error(`Invalid JSON Pointer "${pointer}": non-empty pointers must start with "/"`)
  }
  return pointer.slice(1).split('/').map(unescapeJsonPointerSegment)
}
