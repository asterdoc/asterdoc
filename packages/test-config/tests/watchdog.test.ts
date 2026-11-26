import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { EXIT_MEMORY_LIMIT, EXIT_WALL_LIMIT, groupMemory, runWatched } from '../watchdog.js'

const root = mkdtempSync(join(tmpdir(), 'asterdoc-watchdog-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const generous = { maxWallMs: 60_000, maxRssBytes: 4096 * 1024 * 1024, pollMs: 100 }

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe('groupMemory', () => {
  it('reads the resident memory of each process in one group, in bytes', () => {
    const table = ['  101   100  2048', '  102   100   512', '  201   200  9999', 'garbage'].join('\n')
    expect(groupMemory(100, table)).toEqual([2048 * 1024, 512 * 1024])
    expect(groupMemory(300, table)).toEqual([])
  })
})

describe('runWatched', () => {
  it('passes the exit status of a run that ends within its limits', async () => {
    expect(await runWatched('node', ['-e', 'process.exit(0)'], generous)).toEqual({ status: 0, reason: null })
    expect(await runWatched('node', ['-e', 'process.exit(3)'], generous)).toEqual({ status: 3, reason: null })
  })

  it('stops a run that never yields once it passes its wall limit', async () => {
    const started = Date.now()
    const run = await runWatched('node', ['-e', 'for (;;) {}'], { ...generous, maxWallMs: 1500 })
    expect(run).toEqual({ status: EXIT_WALL_LIMIT, reason: 'wall' })
    expect(Date.now() - started).toBeLessThan(10_000)
  })

  it('stops every process the run started, not only the first one', async () => {
    const pidFile = join(root, 'grandchild.pid')
    const parent = `const { spawn } = require('node:child_process')
const { writeFileSync } = require('node:fs')
const child = spawn(process.execPath, ['-e', 'for (;;) {}'], { stdio: 'ignore' })
writeFileSync(${JSON.stringify(pidFile)}, String(child.pid))
for (;;) {}`
    const run = await runWatched('node', ['-e', parent], { ...generous, maxWallMs: 2000 })
    expect(run.reason).toBe('wall')
    const grandchild = Number(readFileSync(pidFile, 'utf8'))
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(isRunning(grandchild)).toBe(false)
  })

  it('stops a run when one of its processes holds more memory than its cap', async () => {
    const grow = `const held = []
for (let i = 0; i < 12; i++) held.push(Buffer.alloc(50 * 1024 * 1024, 1))
setInterval(() => {}, 1000)`
    const run = await runWatched('node', ['-e', grow], {
      maxWallMs: 30_000,
      maxRssBytes: 200 * 1024 * 1024,
      pollMs: 100,
    })
    expect(run).toEqual({ status: EXIT_MEMORY_LIMIT, reason: 'memory' })
  })

  it('leaves a run alone while its memory stays under the cap', async () => {
    const small = `const held = Buffer.alloc(20 * 1024 * 1024, 1)
setTimeout(() => process.exit(held.length > 0 ? 0 : 1), 800)`
    const run = await runWatched('node', ['-e', small], {
      maxWallMs: 30_000,
      maxRssBytes: 512 * 1024 * 1024,
      pollMs: 100,
    })
    expect(run).toEqual({ status: 0, reason: null })
  })
})
