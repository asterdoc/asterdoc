import { availableParallelism } from 'node:os'
import process from 'node:process'
import { describe, expect, it } from 'vitest'
import { TEST_SLOTS_ENV, testSlots, workerBudget } from '../index.js'

describe('workerBudget', () => {
  it('gives one test run every core but one when no slot count is set, as vitest does', () => {
    expect(workerBudget({}, 15)).toEqual({ maxWorkers: 14, minWorkers: 1 })
    expect(workerBudget({ [TEST_SLOTS_ENV]: '' }, 8)).toEqual({ maxWorkers: 7, minWorkers: 1 })
    expect(workerBudget({ [TEST_SLOTS_ENV]: '1' }, 8)).toEqual({ maxWorkers: 7, minWorkers: 1 })
  })

  it('keeps one worker on a one-core machine', () => {
    expect(workerBudget({}, 1)).toEqual({ maxWorkers: 1, minWorkers: 1 })
  })

  it('divides the cores between the test slots of the full check', () => {
    expect(workerBudget({ [TEST_SLOTS_ENV]: '4' }, 15).maxWorkers).toBe(3)
    expect(workerBudget({ [TEST_SLOTS_ENV]: '2' }, 15).maxWorkers).toBe(7)
    expect(workerBudget({ [TEST_SLOTS_ENV]: '7' }, 8).maxWorkers).toBe(1)
  })

  it('keeps at least one worker when there are more slots than cores', () => {
    expect(workerBudget({ [TEST_SLOTS_ENV]: '16' }, 8)).toEqual({ maxWorkers: 1, minWorkers: 1 })
  })

  it('reads the machine and the process environment by default', () => {
    const before = process.env[TEST_SLOTS_ENV]
    process.env[TEST_SLOTS_ENV] = '2'
    try {
      expect(workerBudget().maxWorkers).toBe(Math.max(1, Math.floor(availableParallelism() / 2)))
    } finally {
      if (before === undefined) delete process.env[TEST_SLOTS_ENV]
      else process.env[TEST_SLOTS_ENV] = before
    }
  })
})

describe('testSlots', () => {
  it('reads a whole number of slots', () => {
    expect(testSlots({ [TEST_SLOTS_ENV]: '3' })).toBe(3)
  })

  it.each(['0', '-2', '2.5', 'four', ' 2', '1e1'])('refuses the slot count %j', (raw) => {
    expect(() => testSlots({ [TEST_SLOTS_ENV]: raw })).toThrow(
      `${TEST_SLOTS_ENV} must be a whole number of 1 or more, got "${raw}"`,
    )
  })
})
