import { deepFreeze } from './clone'

const sealedDefinitions = new WeakSet<object>()
const definitionCaches = new WeakMap<object, Map<string, unknown>>()

export function sealDefinition<T extends object>(definition: T): T {
  deepFreeze(definition)
  sealedDefinitions.add(definition)
  return definition
}

export function cachedForDefinition<T>(definition: object, key: string, build: () => T): T {
  if (!sealedDefinitions.has(definition)) return build()
  let cache = definitionCaches.get(definition)
  if (cache === undefined) {
    cache = new Map()
    definitionCaches.set(definition, cache)
  }
  if (cache.has(key)) return cache.get(key) as T
  const value = build()
  cache.set(key, value)
  return value
}

export function derivedDefinition<T extends object>(definition: object, key: string, build: () => T): T {
  if (!sealedDefinitions.has(definition)) return build()
  return cachedForDefinition(definition, key, () => sealDefinition(build()))
}

export function frozenForDefinition<T extends object>(definition: object, key: string, build: () => T): T {
  if (!sealedDefinitions.has(definition)) return build()
  return cachedForDefinition(definition, key, () => deepFreeze(build()))
}
