import { afterEach, beforeEach, describe, it, expect } from 'vitest'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const cliPath = path.resolve(__dirname, '../dist/index.js')
function run(args: string[], cwd: string) {
  const r = spawnSync('node', [cliPath, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, HOME: path.join(cwd, 'home'), DO_NOT_TRACK: '1', CI: '1' },
    timeout: 30000,
  })
  return { stdout: r.stdout, stderr: r.stderr, exitCode: r.status ?? -1 }
}

// Correct behavior: `init --dry-run` in a directory that already has a
// asterdoc.json should preview the SAME refusal a real run would give, not a
// success preview.
describe('init --dry-run previews the existing-project refusal', () => {
  let dir: string

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(tmpdir(), 'asterdoc-init-existing-'))
    fs.mkdirSync(path.join(dir, 'home'))
    fs.writeFileSync(path.join(dir, 'asterdoc.json'), '{}')
  })

  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

  it('a real run refuses (baseline)', () => {
    const r = run(['init', '--yes', '--name', 'Dupe'], dir)
    expect(r.exitCode).toBe(1)
    expect(r.stdout + r.stderr).toContain('already exists')
  })

  it('--dry-run previews the refusal instead of a success preview', () => {
    const r = run(['init', '--dry-run', '--yes', '--name', 'Dupe'], dir)
    const out = r.stdout + r.stderr
    // This is what SHOULD happen: dry-run tells the user it would refuse.
    expect(out).toContain('already exists')
  })
})
