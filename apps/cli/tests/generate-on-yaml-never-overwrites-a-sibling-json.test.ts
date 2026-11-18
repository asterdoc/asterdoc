import { describe, it, expect } from 'vitest'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { ASTERDOC_SCHEMA_URL } from '@asterdoc/schemas'
import { runCli } from './setup/spawn-cli'

describe('generate on YAML never silently overwrites a sibling .json', () => {
  it('leaves an existing, different form.json alone (or refuses)', async () => {
    const dir = await fs.mkdtemp(path.join(tmpdir(), 'asterdoc-generate-yaml-'))
    try {
      const yaml = `$schema: ${ASTERDOC_SCHEMA_URL}\nkind: form\nname: gen-118\nversion: 1.0.0\ntitle: Gen\nfields:\n  a:\n    type: text\n    label: A\n`
      const userJson = '{ "hand": "written", "keep": true }\n'
      await fs.writeFile(path.join(dir, 'form.yaml'), yaml)
      await fs.writeFile(path.join(dir, 'form.json'), userJson)

      const result = await runCli(['generate', 'form.yaml'], { cwd: dir, env: { NO_COLOR: '1' } })
      const after = await fs.readFile(path.join(dir, 'form.json'), 'utf8')

      expect(result.exitCode).toBe(1)
      expect(result.stderr).toContain('already exists with different content')
      expect(after).toBe(userJson)
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })
})
