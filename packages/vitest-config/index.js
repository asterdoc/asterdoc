import { availableParallelism } from 'node:os'
import process from 'node:process'

export const TEST_SLOTS_ENV = 'ASTERDOC_TEST_SLOTS'
const CORES_PER_SLOT = 4

const wholeNumber = (raw, source) => {
  if (!/^\d+$/.test(raw) || Number(raw) < 1) {
    throw new Error(`${source} must be a whole number of 1 or more, got "${raw}"`)
  }
  return Number(raw)
}

export function testSlots(env = process.env) {
  const raw = env[TEST_SLOTS_ENV]
  if (raw === undefined || raw === '') return 1
  return wholeNumber(raw, TEST_SLOTS_ENV)
}

export function workerBudget(env = process.env, cores = availableParallelism()) {
  const slots = testSlots(env)
  const workers = slots === 1 ? cores - 1 : Math.floor(cores / slots)
  return { maxWorkers: Math.max(1, workers), minWorkers: 1 }
}

export function defaultSlots(cores = availableParallelism()) {
  return Math.max(1, Math.ceil(cores / CORES_PER_SLOT))
}

export function budgetedTurbo(argv, env = process.env, cores = availableParallelism()) {
  const args = []
  let concurrency
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--concurrency') {
      if (argv[i + 1] === undefined) throw new Error('--concurrency needs a value')
      concurrency = wholeNumber(argv[++i], '--concurrency')
    } else if (arg.startsWith('--concurrency=')) {
      concurrency = wholeNumber(arg.slice('--concurrency='.length), '--concurrency')
    } else {
      args.push(arg)
    }
  }
  if (concurrency === undefined && env[TEST_SLOTS_ENV]) concurrency = testSlots(env)
  concurrency ??= defaultSlots(cores)
  return {
    args: [...args, `--concurrency=${concurrency}`],
    env: { ...env, [TEST_SLOTS_ENV]: String(concurrency) },
  }
}
