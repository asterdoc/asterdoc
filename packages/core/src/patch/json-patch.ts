import type { StandardSchemaV1 } from '@standard-schema/spec'
import type { Artifact } from '@asterdoc/types'
import type { ValidateOptions } from '@/types'
import { validate } from '@/validation/artifact'
import { parseJsonPointer, toJsonPointer } from './pointer'

/** RFC 6902 `add` operation. */
export interface JsonPatchAddOperation {
  readonly op: 'add'
  readonly path: string
  readonly value: unknown
}

/** RFC 6902 `remove` operation. */
export interface JsonPatchRemoveOperation {
  readonly op: 'remove'
  readonly path: string
}

/** RFC 6902 `replace` operation. */
export interface JsonPatchReplaceOperation {
  readonly op: 'replace'
  readonly path: string
  readonly value: unknown
}

/** RFC 6902 `move` operation. */
export interface JsonPatchMoveOperation {
  readonly op: 'move'
  readonly from: string
  readonly path: string
}

/** RFC 6902 `copy` operation. */
export interface JsonPatchCopyOperation {
  readonly op: 'copy'
  readonly from: string
  readonly path: string
}

/** RFC 6902 `test` operation. */
export interface JsonPatchTestOperation {
  readonly op: 'test'
  readonly path: string
  readonly value: unknown
}

/** One RFC 6902 JSON Patch operation. */
export type JsonPatchOperation =
  | JsonPatchAddOperation
  | JsonPatchRemoveOperation
  | JsonPatchReplaceOperation
  | JsonPatchMoveOperation
  | JsonPatchCopyOperation
  | JsonPatchTestOperation

/** Machine-readable failure reason for {@link JsonPatchError}. */
export type JsonPatchErrorCode =
  | 'invalid_patch'
  | 'invalid_operation'
  | 'invalid_pointer'
  | 'unsafe_key'
  | 'path_not_found'
  | 'index_out_of_bounds'
  | 'test_failed'
  | 'validation_failed'

/** Error thrown when an RFC 6902 patch cannot be applied or produces an invalid artifact. */
export class JsonPatchError extends Error {
  readonly code: JsonPatchErrorCode
  readonly operationIndex?: number
  readonly pointer?: string
  readonly issues?: readonly StandardSchemaV1.Issue[]

  constructor(
    code: JsonPatchErrorCode,
    message: string,
    details?: {
      operationIndex?: number
      pointer?: string
      issues?: readonly StandardSchemaV1.Issue[]
    },
  ) {
    super(message)
    this.name = 'JsonPatchError'
    this.code = code
    if (details?.operationIndex !== undefined) this.operationIndex = details.operationIndex
    if (details?.pointer !== undefined) this.pointer = details.pointer
    if (details?.issues !== undefined) this.issues = details.issues
  }
}

/** Options for {@link applyArtifactPatch} and {@link safeApplyArtifactPatch}. */
export interface ApplyArtifactPatchOptions extends ValidateOptions {
  /** Validate the patched artifact before returning. Defaults to `true`. */
  readonly validate?: boolean
}

/** Result returned by {@link safeApplyArtifactPatch}. */
export type SafeApplyArtifactPatchResult<T = Artifact> =
  { readonly success: true; readonly value: T } | { readonly success: false; readonly error: JsonPatchError }

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const VALID_OPS = new Set(['add', 'remove', 'replace', 'move', 'copy', 'test'])
const ARRAY_INDEX_PATTERN = /^(?:0|[1-9]\d*)$/

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function assertSafeKey(key: string, operationIndex: number, pointer: string): void {
  if (UNSAFE_KEYS.has(key)) {
    throw new JsonPatchError(
      'unsafe_key',
      `Operation ${operationIndex} targets disallowed key "${key}" at "${pointer}"`,
      { operationIndex, pointer },
    )
  }
}

function assertSafeValue(value: unknown, operationIndex: number, pointer: string): void {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      assertSafeValue(value[i], operationIndex, pointer)
    }
    return
  }
  if (!isRecord(value)) return
  for (const key of Object.keys(value)) {
    assertSafeKey(key, operationIndex, pointer)
    assertSafeValue(value[key], operationIndex, pointer)
  }
}

function parseOpPointer(pointer: string, operationIndex: number): string[] {
  let segments: string[]
  try {
    segments = parseJsonPointer(pointer)
  } catch (error) {
    throw new JsonPatchError(
      'invalid_pointer',
      `Operation ${operationIndex}: ${error instanceof Error ? error.message : String(error)}`,
      { operationIndex, pointer },
    )
  }
  for (const segment of segments) {
    assertSafeKey(segment, operationIndex, pointer)
  }
  return segments
}

function parseArrayIndex(
  token: string,
  length: number,
  allowEnd: boolean,
  operationIndex: number,
  pointer: string,
): number {
  if (token === '-') {
    if (allowEnd) return length
    throw new JsonPatchError(
      'index_out_of_bounds',
      `Operation ${operationIndex}: "-" append token is only valid for "add" at "${pointer}"`,
      { operationIndex, pointer },
    )
  }
  if (!ARRAY_INDEX_PATTERN.test(token)) {
    throw new JsonPatchError(
      'index_out_of_bounds',
      `Operation ${operationIndex}: "${token}" is not a valid array index at "${pointer}"`,
      { operationIndex, pointer },
    )
  }
  const index = Number(token)
  const max = allowEnd ? length : length - 1
  if (index < 0 || index > max) {
    throw new JsonPatchError(
      'index_out_of_bounds',
      `Operation ${operationIndex}: array index ${index} out of bounds (length ${length}) at "${pointer}"`,
      { operationIndex, pointer },
    )
  }
  return index
}

function resolveParent(
  root: unknown,
  segments: readonly string[],
  operationIndex: number,
  pointer: string,
): { parent: Record<string, unknown> | unknown[]; key: string } {
  let current: unknown = root
  for (let i = 0; i < segments.length - 1; i++) {
    const segment = segments[i]!
    const traversed = toJsonPointer(segments.slice(0, i + 1))
    if (Array.isArray(current)) {
      const index = parseArrayIndex(segment, current.length, false, operationIndex, traversed)
      current = current[index]
    } else if (isRecord(current)) {
      if (!Object.hasOwn(current, segment)) {
        throw new JsonPatchError(
          'path_not_found',
          `Operation ${operationIndex}: path "${traversed}" does not exist (resolving "${pointer}")`,
          { operationIndex, pointer: traversed },
        )
      }
      current = current[segment]
    } else {
      throw new JsonPatchError(
        'path_not_found',
        `Operation ${operationIndex}: cannot traverse non-container at "${toJsonPointer(segments.slice(0, i))}" (resolving "${pointer}")`,
        { operationIndex, pointer: traversed },
      )
    }
  }
  if (!Array.isArray(current) && !isRecord(current)) {
    throw new JsonPatchError(
      'path_not_found',
      `Operation ${operationIndex}: parent of "${pointer}" is not an object or array`,
      { operationIndex, pointer },
    )
  }
  return { parent: current, key: segments[segments.length - 1]! }
}

function getValueAt(root: unknown, segments: readonly string[], operationIndex: number, pointer: string): unknown {
  if (segments.length === 0) return root
  const { parent, key } = resolveParent(root, segments, operationIndex, pointer)
  if (Array.isArray(parent)) {
    const index = parseArrayIndex(key, parent.length, false, operationIndex, pointer)
    return parent[index]
  }
  if (!Object.hasOwn(parent, key)) {
    throw new JsonPatchError('path_not_found', `Operation ${operationIndex}: path "${pointer}" does not exist`, {
      operationIndex,
      pointer,
    })
  }
  return parent[key]
}

function addValueAt(
  root: unknown,
  segments: readonly string[],
  value: unknown,
  operationIndex: number,
  pointer: string,
): unknown {
  if (segments.length === 0) return value
  const { parent, key } = resolveParent(root, segments, operationIndex, pointer)
  if (Array.isArray(parent)) {
    const index = parseArrayIndex(key, parent.length, true, operationIndex, pointer)
    if (index === parent.length) parent.push(value)
    else parent.splice(index, 0, value)
    return root
  }
  parent[key] = value
  return root
}

function removeValueAt(
  root: unknown,
  segments: readonly string[],
  operationIndex: number,
  pointer: string,
): { root: unknown; removed: unknown } {
  if (segments.length === 0) {
    throw new JsonPatchError('invalid_operation', `Operation ${operationIndex}: cannot remove the root document`, {
      operationIndex,
      pointer,
    })
  }
  const { parent, key } = resolveParent(root, segments, operationIndex, pointer)
  if (Array.isArray(parent)) {
    const index = parseArrayIndex(key, parent.length, false, operationIndex, pointer)
    const [removed] = parent.splice(index, 1)
    return { root, removed }
  }
  if (!Object.hasOwn(parent, key)) {
    throw new JsonPatchError('path_not_found', `Operation ${operationIndex}: path "${pointer}" does not exist`, {
      operationIndex,
      pointer,
    })
  }
  const removed = parent[key]
  delete parent[key]
  return { root, removed }
}

function replaceValueAt(
  root: unknown,
  segments: readonly string[],
  value: unknown,
  operationIndex: number,
  pointer: string,
): unknown {
  if (segments.length === 0) return value
  const { parent, key } = resolveParent(root, segments, operationIndex, pointer)
  if (Array.isArray(parent)) {
    const index = parseArrayIndex(key, parent.length, false, operationIndex, pointer)
    parent[index] = value
    return root
  }
  if (!Object.hasOwn(parent, key)) {
    throw new JsonPatchError('path_not_found', `Operation ${operationIndex}: path "${pointer}" does not exist`, {
      operationIndex,
      pointer,
    })
  }
  parent[key] = value
  return root
}

function jsonDeepEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') return false
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false
    for (let i = 0; i < left.length; i++) {
      if (!jsonDeepEqual(left[i], right[i])) return false
    }
    return true
  }
  const leftKeys = Object.keys(left)
  const rightKeys = Object.keys(right)
  if (leftKeys.length !== rightKeys.length) return false
  for (const key of leftKeys) {
    if (!Object.hasOwn(right, key)) return false
    if (!jsonDeepEqual((left as Record<string, unknown>)[key], (right as Record<string, unknown>)[key])) return false
  }
  return true
}

function isProperPrefix(prefix: readonly string[], target: readonly string[]): boolean {
  return prefix.length < target.length && prefix.every((segment, index) => target[index] === segment)
}

function validateOperationShape(raw: unknown, operationIndex: number): JsonPatchOperation {
  if (!isRecord(raw)) {
    throw new JsonPatchError('invalid_operation', `Operation ${operationIndex} must be an object`, { operationIndex })
  }
  const op = raw.op
  if (typeof op !== 'string' || !VALID_OPS.has(op)) {
    throw new JsonPatchError(
      'invalid_operation',
      `Operation ${operationIndex} has invalid "op": ${JSON.stringify(op)}. Expected one of: add, remove, replace, move, copy, test`,
      { operationIndex },
    )
  }
  if (typeof raw.path !== 'string') {
    throw new JsonPatchError('invalid_operation', `Operation ${operationIndex} ("${op}") requires a string "path"`, {
      operationIndex,
    })
  }
  if (op === 'add' || op === 'replace' || op === 'test') {
    if (!Object.hasOwn(raw, 'value') || raw.value === undefined) {
      throw new JsonPatchError('invalid_operation', `Operation ${operationIndex} ("${op}") requires a "value"`, {
        operationIndex,
        pointer: raw.path,
      })
    }
  }
  if (op === 'move' || op === 'copy') {
    if (typeof raw.from !== 'string') {
      throw new JsonPatchError('invalid_operation', `Operation ${operationIndex} ("${op}") requires a string "from"`, {
        operationIndex,
        pointer: raw.path,
      })
    }
  }
  return raw as unknown as JsonPatchOperation
}

/**
 * Applies an RFC 6902 JSON Patch sequence to any JSON-compatible value without
 * mutating the input. Throws {@link JsonPatchError} on any failed operation,
 * leaving the original document untouched.
 */
export function applyJsonPatch<T = unknown>(document: T, ops: readonly JsonPatchOperation[]): T {
  if (!Array.isArray(ops)) {
    throw new JsonPatchError('invalid_patch', 'JSON Patch must be an array of operations')
  }

  let current: unknown = structuredClone(document)

  for (let index = 0; index < ops.length; index++) {
    const operation = validateOperationShape(ops[index], index)
    const pathSegments = parseOpPointer(operation.path, index)

    switch (operation.op) {
      case 'add': {
        assertSafeValue(operation.value, index, operation.path)
        current = addValueAt(current, pathSegments, structuredClone(operation.value), index, operation.path)
        break
      }
      case 'remove': {
        current = removeValueAt(current, pathSegments, index, operation.path).root
        break
      }
      case 'replace': {
        assertSafeValue(operation.value, index, operation.path)
        current = replaceValueAt(current, pathSegments, structuredClone(operation.value), index, operation.path)
        break
      }
      case 'move': {
        const fromSegments = parseOpPointer(operation.from, index)
        if (isProperPrefix(fromSegments, pathSegments)) {
          throw new JsonPatchError(
            'invalid_operation',
            `Operation ${index}: cannot move "${operation.from}" into its own child "${operation.path}"`,
            { operationIndex: index, pointer: operation.path },
          )
        }
        if (fromSegments.length === pathSegments.length && fromSegments.every((seg, i) => pathSegments[i] === seg)) {
          getValueAt(current, fromSegments, index, operation.from)
          break
        }
        const { root, removed } = removeValueAt(current, fromSegments, index, operation.from)
        current = addValueAt(root, pathSegments, removed, index, operation.path)
        break
      }
      case 'copy': {
        const fromSegments = parseOpPointer(operation.from, index)
        const copied = structuredClone(getValueAt(current, fromSegments, index, operation.from))
        current = addValueAt(current, pathSegments, copied, index, operation.path)
        break
      }
      case 'test': {
        const actual = getValueAt(current, pathSegments, index, operation.path)
        if (!jsonDeepEqual(actual, operation.value)) {
          throw new JsonPatchError('test_failed', `Operation ${index}: test failed at "${operation.path}"`, {
            operationIndex: index,
            pointer: operation.path,
          })
        }
        break
      }
    }
  }

  return current as T
}

function formatIssueSummary(issues: readonly StandardSchemaV1.Issue[]): string {
  return issues
    .map((issue) => {
      const segments = issue.path?.map((part) =>
        typeof part === 'object' && part !== null && 'key' in part ? String(part.key) : String(part),
      )
      const location = segments && segments.length > 0 ? toJsonPointer(segments) : '(root)'
      return `${location}: ${issue.message}`
    })
    .join('; ')
}

/**
 * Applies an RFC 6902 JSON Patch sequence to an artifact atomically without
 * mutating the input. By default, validates the patched artifact with
 * {@link validate} before returning and throws {@link JsonPatchError} on patch
 * or validation failure.
 */
export function applyArtifactPatch<T = Artifact>(
  artifact: T,
  ops: readonly JsonPatchOperation[],
  options: ApplyArtifactPatchOptions = {},
): T {
  const { validate: shouldValidate = true, ...validateOptions } = options
  const patched = applyJsonPatch(artifact, ops)

  if (shouldValidate) {
    const result = validate<T>(patched, validateOptions)
    if (result.issues) {
      throw new JsonPatchError(
        'validation_failed',
        `Patched artifact failed validation: ${formatIssueSummary(result.issues)}`,
        { issues: result.issues },
      )
    }
  }

  return patched
}

/**
 * Safe variant of {@link applyArtifactPatch} returning a discriminated result
 * instead of throwing {@link JsonPatchError}.
 */
export function safeApplyArtifactPatch<T = Artifact>(
  artifact: T,
  ops: readonly JsonPatchOperation[],
  options: ApplyArtifactPatchOptions = {},
): SafeApplyArtifactPatchResult<T> {
  try {
    return { success: true, value: applyArtifactPatch(artifact, ops, options) }
  } catch (error) {
    if (error instanceof JsonPatchError) {
      return { success: false, error }
    }
    return {
      success: false,
      error: new JsonPatchError('invalid_patch', error instanceof Error ? error.message : String(error)),
    }
  }
}
