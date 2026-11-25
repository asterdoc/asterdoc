import { runCli as executeCliCommand } from '../setup/spawn-cli'
import { describe, it, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { NODE } from '../setup/node'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const packageVersion = (
  JSON.parse(readFileSync(path.resolve(__dirname, '../../package.json'), 'utf8')) as { version: string }
).version

describe('CLI about command', () => {
  it('should display full system information', async () => {
    const result = await executeCliCommand(['about'])

    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('Asterdoc CLI')
    expect(result.stdout).toMatch(/Version:/)
    expect(result.stdout).toMatch(/Platform:/)
    expect(result.stdout).toMatch(/Node Version:/)
    expect(result.stdout).toMatch(/Working Dir:/)
  })

  it('shows the package version', async () => {
    const result = await executeCliCommand(['about'])

    expect(result.exitCode).toBe(0)
    expect(result.stdout).toMatch(new RegExp(`Version:\\s+${packageVersion.replaceAll('.', '\\.')}\\b`))
  })

  it('should show the current platform', async () => {
    const result = await executeCliCommand(['about'])

    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain(process.platform)
  })

  it('should show the version of the node that runs it', async () => {
    const result = await executeCliCommand(['about'])

    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain(execFileSync(NODE, ['--version'], { encoding: 'utf8' }).trim())
  })
})
