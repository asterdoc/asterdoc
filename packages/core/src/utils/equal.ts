function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function deepEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((value, index) => deepEqual(value, right[index]))
  }
  if (!isRecord(left) || !isRecord(right)) return false
  const members = (value: Record<string, unknown>) => Object.keys(value).filter((key) => value[key] !== undefined)
  const keys = members(left)
  return keys.length === members(right).length && keys.every((key) => deepEqual(left[key], right[key]))
}
