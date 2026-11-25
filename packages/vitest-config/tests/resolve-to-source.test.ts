import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolveToSource } from '../resolve-to-source.js'

const source = join(import.meta.dirname, 'fixtures', 'resolve-to-source', 'source.ts')
resolveToSource({ '@asterdoc/resolve-to-source-probe': source })

describe('resolveToSource', () => {
  const probe = '@asterdoc/resolve-to-source-probe'

  it('resolves the named package to its source file for every importer', async () => {
    const loaded = (await import(probe)) as { from: string }
    expect(loaded.from).toBe('source')
  })

  it('leaves a longer specifier that starts with the name alone', async () => {
    await expect(import(`${probe}/other`)).rejects.toThrow()
  })

  it('refuses a relative path, which would resolve against each importer', () => {
    expect(() => resolveToSource({ '@asterdoc/x': './src/index.ts' })).toThrow('must map to an absolute path')
  })
})
