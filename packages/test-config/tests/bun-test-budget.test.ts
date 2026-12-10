import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { bunTestArgs, bunTestResults, TEST_SLOTS_ENV } from '../index.js'
import { parseRunnerArgs, resolveSetupModule, runWithGlobalSetups } from '../global-setup.js'

const runner = ['--no-env-file', 'test']
const junit = ['--reporter=junit', `--reporter-outfile=${bunTestResults}`]
const defaultLimits = { maxWallMs: 20 * 60_000, maxRssBytes: 4096 * 1024 * 1024 }

describe('bunTestArgs', () => {
  it('runs bun test with as many workers as a budgeted test run gets', () => {
    expect(bunTestArgs(['./tests'], {}, 15)).toEqual({
      globalSetups: [],
      limits: defaultLimits,
      args: [...runner, '--parallel=14', ...junit, './tests'],
    })
    expect(bunTestArgs(['./tests'], { [TEST_SLOTS_ENV]: '4' }, 15).args).toEqual([
      ...runner,
      '--parallel=3',
      ...junit,
      './tests',
    ])
  })

  it('takes global setup modules out of the arguments it passes to bun test', () => {
    expect(bunTestArgs(['--global-setup', './a.ts', '--global-setup=./b.ts', '-t', 'name'], {}, 2)).toEqual({
      globalSetups: ['./a.ts', './b.ts'],
      limits: defaultLimits,
      args: [...runner, '--parallel=1', ...junit, '-t', 'name'],
    })
  })

  it.each([[['--global-setup']], [['--global-setup', '--bail']], [['--global-setup=']]])(
    'refuses a global setup flag with no module (%j)',
    (argv) => {
      expect(() => bunTestArgs(argv, {}, 4)).toThrow('--global-setup needs a module')
    },
  )

  it('runs the files one after another in one process for a serial suite', () => {
    expect(bunTestArgs(['--serial', './tests/parity', '--timeout=600000'], {}, 15).args).toEqual([
      ...runner,
      ...junit,
      './tests/parity',
      '--timeout=600000',
    ])
  })

  it('takes the run limits out of the arguments it passes to bun test', () => {
    const command = bunTestArgs(['--max-minutes=90', '--max-memory-mb=8192', './tests'], {}, 4)
    expect(command.limits).toEqual({ maxWallMs: 90 * 60_000, maxRssBytes: 8192 * 1024 * 1024 })
    expect(command.args).toEqual([...runner, '--parallel=3', ...junit, './tests'])
  })

  it('takes a run limit written with a space, the same as with an equals sign', () => {
    const command = bunTestArgs(['--max-minutes', '90', '--max-memory-mb', '8192', './tests'], {}, 4)
    expect(command.limits).toEqual({ maxWallMs: 90 * 60_000, maxRssBytes: 8192 * 1024 * 1024 })
    expect(command.args).toEqual([...runner, '--parallel=3', ...junit, './tests'])
  })

  it.each([
    [['--max-minutes']],
    [['--max-minutes=0']],
    [['--max-memory-mb=-1']],
    [['--max-memory-mb=lots']],
    [['--max-minutes', './tests']],
    [['--max-memory-mb', '0']],
  ])('refuses a run limit that is not a positive number (%j)', (flags) => {
    expect(() => bunTestArgs(flags, {}, 4)).toThrow('needs a positive number')
  })

  it.each([['--parallel'], ['--parallel=8']])('refuses a worker count the budget does not set (%s)', (flag) => {
    expect(() => bunTestArgs([flag], {}, 4)).toThrow('the budget sets it')
  })
})

describe('the global setup runner', () => {
  const root = mkdtempSync(join(tmpdir(), 'asterdoc-global-setup-'))
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  const setupModule = (name: string, body: string) => {
    const file = join(root, name)
    writeFileSync(file, body)
    return file
  }

  it('reads the bun binary, the setup modules and the test arguments', () => {
    expect(parseRunnerArgs(['/bin/bun', '--global-setup', 'a.ts', '--', 'test', '--bail'])).toEqual({
      bun: '/bin/bun',
      modules: ['a.ts'],
      testArgs: ['test', '--bail'],
    })
    expect(() => parseRunnerArgs(['/bin/bun', 'test'])).toThrow('usage')
    expect(() => parseRunnerArgs(['/bin/bun', '--other', 'x', '--'])).toThrow('unexpected argument --other')
  })

  it('passes each setup env to the later setups and the test run, then tears down in reverse', async () => {
    const log = join(root, 'order.log')
    const first = setupModule(
      'first.mjs',
      `import { appendFileSync } from 'node:fs'
export function setup() {
  return { env: { FIRST: 'one' }, teardown: () => appendFileSync(${JSON.stringify(log)}, 'first\\n') }
}`,
    )
    const second = setupModule(
      'second.mjs',
      `import { appendFileSync } from 'node:fs'
export function setup({ env }) {
  return { env: { SECOND: env.FIRST + '-two' }, teardown: () => appendFileSync(${JSON.stringify(log)}, 'second\\n') }
}`,
    )
    let seen: Record<string, string | undefined> = {}
    const status = await runWithGlobalSetups(
      { bun: 'bun', modules: [first, second], testArgs: ['test'] },
      {
        env: { KEEP: 'kept' },
        run: async (_bun, _args, env) => {
          seen = env
          return 3
        },
      },
    )
    expect(status).toBe(3)
    expect(seen).toMatchObject({ KEEP: 'kept', FIRST: 'one', SECOND: 'one-two' })
    expect(readFileSync(log, 'utf8')).toBe('second\nfirst\n')
  })

  it('tears down what it set up when a later setup fails, and runs no tests', async () => {
    const log = join(root, 'failed.log')
    const started = setupModule(
      'started.mjs',
      `import { appendFileSync } from 'node:fs'
export function setup() { return { teardown: () => appendFileSync(${JSON.stringify(log)}, 'torn down\\n') } }`,
    )
    const broken = setupModule('broken.mjs', `export function setup() { throw new Error('no registry') }`)
    let ran = false
    await expect(
      runWithGlobalSetups(
        { bun: 'bun', modules: [started, broken], testArgs: [] },
        {
          run: async () => {
            ran = true
            return 0
          },
        },
      ),
    ).rejects.toThrow('no registry')
    expect(ran).toBe(false)
    expect(readFileSync(log, 'utf8')).toBe('torn down\n')
  })

  it('loads a setup module by package name, through the package exports, from the run directory', async () => {
    const project = realpathSync(mkdtempSync(join(tmpdir(), 'asterdoc-setup-package-')))
    const pkg = join(project, 'node_modules', 'probe-fixtures')
    mkdirSync(join(pkg, 'src'), { recursive: true })
    writeFileSync(
      join(pkg, 'package.json'),
      '{"name":"probe-fixtures","type":"module","exports":{"./global-setup":"./src/setup.mjs"}}\n',
    )
    writeFileSync(
      join(pkg, 'src', 'setup.mjs'),
      `export function setup() { return { env: { FROM_PACKAGE: 'yes' } } }\n`,
    )
    expect(resolveSetupModule('probe-fixtures/global-setup', project)).toBe(join(pkg, 'src', 'setup.mjs'))
    expect(resolveSetupModule('./local.mjs', project)).toBe(join(project, 'local.mjs'))
    let seen: Record<string, string | undefined> = {}
    await runWithGlobalSetups(
      { bun: 'bun', modules: ['probe-fixtures/global-setup'], testArgs: [] },
      {
        cwd: project,
        env: {},
        run: async (_bun, _args, env) => {
          seen = env
          return 0
        },
      },
    )
    expect(seen.FROM_PACKAGE).toBe('yes')
    rmSync(project, { recursive: true, force: true })
  })

  it('refuses a package name the run directory cannot resolve, and runs no tests', async () => {
    let ran = false
    await expect(
      runWithGlobalSetups(
        { bun: 'bun', modules: ['no-such-fixtures/global-setup'], testArgs: [] },
        {
          cwd: root,
          run: async () => {
            ran = true
            return 0
          },
        },
      ),
    ).rejects.toThrow('no-such-fixtures/global-setup')
    expect(ran).toBe(false)
  })

  it('refuses a module that exports no setup function', async () => {
    const empty = setupModule('empty.mjs', 'export const nothing = 1\n')
    await expect(
      runWithGlobalSetups({ bun: 'bun', modules: [empty], testArgs: [] }, { run: async () => 0 }),
    ).rejects.toThrow('exports no setup function')
  })
})

describe('bun-test-budget', () => {
  const bin = fileURLToPath(new URL('../bun-test.js', import.meta.url))
  const project = mkdtempSync(join(tmpdir(), 'asterdoc-bun-test-budget-'))
  afterAll(() => rmSync(project, { recursive: true, force: true }))
  mkdirSync(join(project, 'tests'))
  writeFileSync(join(project, 'package.json'), '{"name":"probe","private":true,"type":"module"}\n')
  writeFileSync(
    join(project, 'setup.mjs'),
    `export function setup() { return { env: { PROBE_REGISTRY: 'http://probe' } } }\n`,
  )
  writeFileSync(
    join(project, 'tests', 'probe.test.ts'),
    `import { expect, it } from 'vitest'
it('reads the global setup env', () => { expect(process.env.PROBE_REGISTRY).toBe('http://probe') })\n`,
  )

  const run = (...args: string[]) =>
    spawnSync(process.execPath, ['--no-env-file', bin, ...args], { cwd: project, encoding: 'utf8' })

  it('runs the tests with the env a global setup returns', () => {
    const result = run('--global-setup', './setup.mjs', './tests')
    expect(result.stderr + result.stdout).toContain('1 pass')
    expect(result.status).toBe(0)
  })

  it('fails the run when the tests fail without the global setup', () => {
    const result = run('./tests')
    expect(result.stderr + result.stdout).toContain('1 fail')
    expect(result.status).toBe(1)
  })

  it('stops with a usage error before starting bun', () => {
    const result = run('--global-setup')
    expect(result.stderr).toContain('bun-test-budget: --global-setup needs a module')
    expect(result.status).toBe(2)
  })
})
