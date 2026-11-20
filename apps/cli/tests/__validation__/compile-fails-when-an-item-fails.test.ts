import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { runCli } from '../setup/spawn-cli.js'

describe('compile fails when an item fails', () => {
  it('exits nonzero for a missing artifact', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'asterdoc-registry-compile-'))
    try {
      await writeFile(
        path.join(root, 'registry.config.json'),
        JSON.stringify({ name: 'test', sources: ['ghost.json'] }),
      )
      const result = await runCli(['registry', 'compile'], { cwd: root })
      expect(result.stdout + result.stderr).toContain('ghost')
      expect(result.exitCode).toBe(1)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
