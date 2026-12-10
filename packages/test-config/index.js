import { availableParallelism } from 'node:os'
import process from 'node:process'
import { DEFAULT_MAX_MEMORY_MB, DEFAULT_MAX_MINUTES } from './watchdog.js'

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

export const bunTestResults = '.turbo/bun-results.xml'

const GLOBAL_SETUP_FLAG = '--global-setup'
const LIMIT_FLAGS = { '--max-minutes': 'maxMinutes', '--max-memory-mb': 'maxMemoryMb' }

function limitValue(flag, value) {
  const number = Number(value)
  if (!Number.isFinite(number) || number <= 0) throw new Error(`${flag} needs a positive number`)
  return number
}

export function bunTestArgs(argv, env = process.env, cores = availableParallelism()) {
  const globalSetups = []
  const forwarded = []
  const limits = { maxMinutes: DEFAULT_MAX_MINUTES, maxMemoryMb: DEFAULT_MAX_MEMORY_MB }
  let serial = false
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const [name, value] = arg.split('=', 2)
    if (name in LIMIT_FLAGS) {
      limits[LIMIT_FLAGS[name]] = limitValue(name, arg.includes('=') ? value : argv[++i])
    } else if (arg === '--serial') {
      serial = true
    } else if (arg === GLOBAL_SETUP_FLAG) {
      if (argv[i + 1] === undefined || argv[i + 1].startsWith('-'))
        throw new Error(`${GLOBAL_SETUP_FLAG} needs a module`)
      globalSetups.push(argv[++i])
    } else if (arg.startsWith(`${GLOBAL_SETUP_FLAG}=`)) {
      const module = arg.slice(GLOBAL_SETUP_FLAG.length + 1)
      if (module === '') throw new Error(`${GLOBAL_SETUP_FLAG} needs a module`)
      globalSetups.push(module)
    } else if (arg === '--parallel' || arg.startsWith('--parallel=')) {
      throw new Error('sets its own worker count with --parallel; the budget sets it')
    } else {
      forwarded.push(arg)
    }
  }
  return {
    globalSetups,
    limits: { maxWallMs: limits.maxMinutes * 60_000, maxRssBytes: limits.maxMemoryMb * 1024 * 1024 },
    args: [
      '--no-env-file',
      'test',
      ...(serial ? [] : [`--parallel=${workerBudget(env, cores).maxWorkers}`]),
      '--reporter=junit',
      `--reporter-outfile=${bunTestResults}`,
      ...forwarded,
    ],
  }
}
