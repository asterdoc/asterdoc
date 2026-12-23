import type { Layer } from '@asterdoc/types'

export function layerBindingPath(
  layerKey: string,
  layer: Layer | undefined,
  bindingKey?: string,
  fallback?: readonly string[],
): string[] {
  if (layer?.kind === 'file') {
    if (layer.bindings) {
      return bindingKey !== undefined ? ['layers', layerKey, 'bindings', bindingKey] : ['layers', layerKey, 'bindings']
    }
    if (layer.bindingsFrom) {
      return ['layers', layerKey, 'bindingsFrom']
    }
  }
  if (fallback && fallback.length > 0) return [...fallback]
  return ['layers', layerKey]
}
