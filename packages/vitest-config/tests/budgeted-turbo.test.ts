import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { budgetedTurbo, defaultSlots, TEST_SLOTS_ENV } from '../index.js'

describe('budgetedTurbo', () => {
  it('gives turbo and every test run the same slot count', () => {
    const { args, env } = budgetedTurbo(['run', 'test', '--concurrency=2', '--force'], { PATH: '/bin' }, 15)
    expect(args).toEqual(['run', 'test', '--force', '--concurrency=2'])
    expect(env).toEqual({ PATH: '/bin', [TEST_SLOTS_ENV]: '2' })
  })

  it('reads a separated --concurrency value', () => {
    const { args, env } = budgetedTurbo(['run', 'test', '--concurrency', '7'], {}, 15)
    expect(args).toEqual(['run', 'test', '--concurrency=7'])
    expect(env[TEST_SLOTS_ENV]).toBe('7')
  })

  it('takes the slot count from the environment when no flag is given', () => {
    const { args, env } = budgetedTurbo(['run', 'test'], { [TEST_SLOTS_ENV]: '3' }, 15)
    expect(args).toEqual(['run', 'test', '--concurrency=3'])
    expect(env[TEST_SLOTS_ENV]).toBe('3')
  })

  it('lets the --concurrency flag win over the environment so the two cannot disagree', () => {
    const { args, env } = budgetedTurbo(['run', 'test', '--concurrency=5'], { [TEST_SLOTS_ENV]: '3' }, 15)
    expect(args).toEqual(['run', 'test', '--concurrency=5'])
    expect(env[TEST_SLOTS_ENV]).toBe('5')
  })

  it('uses one slot per four cores when nothing is given', () => {
    expect(defaultSlots(15)).toBe(4)
    expect(defaultSlots(8)).toBe(2)
    expect(defaultSlots(2)).toBe(1)
    expect(budgetedTurbo(['run', 'test'], {}, 15).args).toEqual(['run', 'test', '--concurrency=4'])
  })

  it.each(['0', '50%', 'two', '1.5'])('refuses the concurrency %j, which is not a whole slot count', (raw) => {
    expect(() => budgetedTurbo(['run', 'test', `--concurrency=${raw}`], {}, 15)).toThrow(
      '--concurrency must be a whole number of 1 or more',
    )
  })

  it('refuses a --concurrency flag with no value and a bad slot count in the environment', () => {
    expect(() => budgetedTurbo(['run', 'test', '--concurrency'], {}, 15)).toThrow('--concurrency needs a value')
    expect(() => budgetedTurbo(['run', 'test'], { [TEST_SLOTS_ENV]: 'x' }, 15)).toThrow(
      `${TEST_SLOTS_ENV} must be a whole number of 1 or more`,
    )
  })
})

describe('the turbo-budget command', () => {
  const bin = fileURLToPath(new URL('../bin.js', import.meta.url))
  const fakeBin = mkdtempSync(join(tmpdir(), 'turbo-budget-'))
  writeFileSync(join(fakeBin, 'turbo'), `#!/bin/sh\necho "slots=$${TEST_SLOTS_ENV} args=$*"\nexit 3\n`)
  chmodSync(join(fakeBin, 'turbo'), 0o755)
  const node = spawnSync('node', ['--print', 'process.execPath'], { encoding: 'utf8' }).stdout.trim()
  const run = (args: string[]) =>
    spawnSync(node, [bin, ...args], {
      encoding: 'utf8',
      env: { ...process.env, PATH: fakeBin, [TEST_SLOTS_ENV]: '' },
    })

  afterAll(() => rmSync(fakeBin, { recursive: true, force: true }))

  it("runs turbo with the slot count in its environment and passes on turbo's exit code", () => {
    const result = run(['run', 'test', '--concurrency=3'])
    expect(result.stdout.trim()).toBe('slots=3 args=run test --concurrency=3')
    expect(result.status).toBe(3)
  })

  it('does not start turbo when the concurrency is not a whole slot count', () => {
    const result = run(['run', 'test', '--concurrency=50%'])
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('turbo-budget: --concurrency must be a whole number of 1 or more')
    expect(result.status).toBe(2)
  })
})
