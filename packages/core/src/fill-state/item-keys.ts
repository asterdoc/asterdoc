export function keyTokens(key: string): string[] {
  return key.match(/[^.[\]]+/g) ?? []
}

export function valueAtKey(values: Record<string, unknown>, key: string): unknown {
  let value: unknown = values
  for (const token of keyTokens(key)) {
    if (value === null || typeof value !== 'object') return undefined
    value = (value as Record<string, unknown>)[token]
  }
  return value
}

export function carriesValue(value: unknown): boolean {
  if (value === null || value === undefined || value === '' || value === false) return false
  if (Array.isArray(value)) return value.some(carriesValue)
  if (typeof value === 'object') return Object.values(value).some(carriesValue)
  return true
}
