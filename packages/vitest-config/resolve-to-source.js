import { plugin } from 'bun'
import { isAbsolute } from 'node:path'

const exactly = (specifier) => new RegExp(`^${specifier.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}$`)

export function resolveToSource(entries) {
  const pairs = Object.entries(entries)
  for (const [specifier, path] of pairs) {
    if (!isAbsolute(path)) throw new Error(`resolveToSource: ${specifier} must map to an absolute path, got ${path}`)
  }
  plugin({
    name: 'asterdoc-resolve-to-source',
    setup(build) {
      for (const [specifier, path] of pairs) build.onResolve({ filter: exactly(specifier) }, () => ({ path }))
    },
  })
}
