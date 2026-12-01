import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import manifest from '../../package.json' with { type: 'json' }
import {
  BUILD_INPUTS_FILE,
  buildInputsFromMetafile,
  frameworkLockfile,
  readBuildInputs,
  toolchainInputs,
} from '../../build-inputs'
import { builtCliProblem } from './built-cli'
import { builtCliChecked } from './run-env'

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

let root: string

async function build(): Promise<void> {
  await mkdir(path.join(root, 'dist'), { recursive: true })
  await writeFile(path.join(root, 'dist/index.js'), 'export {}\n')
  const recorded = buildInputsFromMetafile(
    root,
    ['src/index.ts', '../shared/lib.ts', '../render/dist/index.js'],
    ['package.json'],
  )
  await writeFile(path.join(root, BUILD_INPUTS_FILE), JSON.stringify(recorded))
}

beforeEach(async () => {
  const parent = await mkdtemp(path.join(tmpdir(), 'asterdoc-cli-build-inputs-'))
  root = path.join(parent, 'cli')
  await mkdir(path.join(root, 'src'), { recursive: true })
  await mkdir(path.join(parent, 'shared'), { recursive: true })
  await writeFile(path.join(root, 'src/index.ts'), 'export const a = 1\n')
  await writeFile(path.join(parent, 'shared/lib.ts'), 'export const b = 2\n')
  await writeFile(path.join(root, 'package.json'), '{"version":"1.0.0"}\n')
  const renderFiles: Array<[string, string]> = [
    ['render/package.json', '{"name":"render"}\n'],
    ['render/src/index.ts', 'export const c = 5\n'],
    ['render/dist/index.js', 'export const c = 5\n'],
    ['render/tests/index.test.ts', 'test\n'],
    ['render/README.md', 'Render\n'],
  ]
  for (const [file, content] of renderFiles) {
    await mkdir(path.dirname(path.join(parent, file)), { recursive: true })
    await writeFile(path.join(parent, file), content)
  }
})

afterEach(() => rm(path.dirname(root), { recursive: true, force: true }))

describe('built CLI check before the run', () => {
  it('is a global setup of this test run', () => {
    for (const script of ['test', 'test:watch', 'test:coverage', 'test:perf'] as const) {
      expect(manifest.scripts[script]).toContain('--global-setup ./tests/setup/built-cli.ts')
    }
    expect(builtCliChecked()).toBe(packageRoot)
  })

  it('accepts the build of this package', () => {
    expect(builtCliProblem(packageRoot)).toBeUndefined()
  })

  it('accepts a build whose inputs are unchanged', async () => {
    await build()
    expect(builtCliProblem(root)).toBeUndefined()
  })

  it('names the build command when the dist entry is missing', () => {
    const problem = builtCliProblem(root)
    expect(problem).toContain(path.join(root, 'dist/index.js'))
    expect(problem).toContain("Run 'pnpm exec turbo run build --filter=@asterdoc/cli' first")
  })

  it('names the build command when the build recorded no inputs', async () => {
    await build()
    await rm(path.join(root, BUILD_INPUTS_FILE))
    const problem = builtCliProblem(root)
    expect(problem).toContain(BUILD_INPUTS_FILE)
    expect(problem).toContain("Run 'pnpm exec turbo run build --filter=@asterdoc/cli' first")
  })

  it.each([
    ['a source of this package changes', 'src/index.ts', 'export const a = 3\n'],
    ['a bundled source of another package changes', '../shared/lib.ts', 'export const b = 4\n'],
    ['the package manifest changes', 'package.json', '{"version":"1.0.1"}\n'],
    ['a source of a package bundled from its dist changes', '../render/src/index.ts', 'export const c = 6\n'],
    ['the dist of a bundled package changes', '../render/dist/index.js', 'export const c = 6\n'],
    ['the manifest of a bundled package changes', '../render/package.json', '{"name":"render","version":"2.0.0"}\n'],
  ])('refuses the build when %s', async (_label, file, content) => {
    await build()
    await writeFile(path.resolve(root, file), content)
    const problem = builtCliProblem(root)
    expect(problem).toContain('was built from other sources than the ones here')
    expect(problem).toContain("Run 'pnpm exec turbo run build --filter=@asterdoc/cli' first")
  })

  it('refuses the build when a recorded input is deleted', async () => {
    await build()
    await rm(path.join(root, 'src/index.ts'))
    expect(builtCliProblem(root)).toContain('was built from other sources than the ones here')
  })

  it.each([
    ['tests', '../render/tests/index.test.ts'],
    ['readme', '../render/README.md'],
  ])('accepts the build when only the %s of a bundled package changes', async (_label, file) => {
    await build()
    await writeFile(path.resolve(root, file), 'changed\n')
    expect(builtCliProblem(root)).toBeUndefined()
  })

  it('records the toolchain, the tsconfig chain and the sources of the packages bundled from their dist', () => {
    const inputs = readBuildInputs(packageRoot)?.inputs ?? []
    for (const expected of [
      'tsconfig.json',
      '../../packages/typescript-config/base.json',
      '../../packages/render/src/index.ts',
      '../../packages/schemas/src/index.ts',
    ]) {
      expect(inputs).toContain(expected)
    }
    expect(inputs.filter((input) => /(?:pnpm-lock\.yaml|bun\.lock)$/.test(input))).toEqual([
      path.relative(packageRoot, frameworkLockfile(packageRoot)),
    ])
    expect(inputs.some((input) => /[/]tsup[/]package\.json$/.test(input))).toBe(true)
    expect(inputs.some((input) => /[/]esbuild[/]package\.json$/.test(input))).toBe(true)
  })

  describe('with the framework lockfile inside a larger workspace', () => {
    let monorepo: string
    let cli: string

    beforeEach(async () => {
      monorepo = await mkdtemp(path.join(tmpdir(), 'asterdoc-cli-lockfile-'))
      cli = path.join(monorepo, 'framework/apps/cli')
      await mkdir(path.join(cli, 'dist'), { recursive: true })
      await writeFile(path.join(monorepo, 'pnpm-workspace.yaml'), "packages: ['framework/**', 'platform/**']\n")
      await writeFile(
        path.join(monorepo, 'pnpm-lock.yaml'),
        'importers:\n  framework/apps/cli: {}\n  platform/api: {}\n',
      )
      await writeFile(path.join(monorepo, 'framework/pnpm-workspace.yaml'), "packages: ['apps/*']\n")
      await writeFile(path.join(monorepo, 'framework/pnpm-lock.yaml'), 'importers:\n  apps/cli: {}\n')
      await writeFile(path.join(cli, 'dist/index.js'), 'export {}\n')
      await writeFile(
        path.join(cli, BUILD_INPUTS_FILE),
        JSON.stringify(buildInputsFromMetafile(cli, [], [frameworkLockfile(cli)])),
      )
    })

    afterEach(() => rm(monorepo, { recursive: true, force: true }))

    it('records the framework lockfile, not the one of the workspace around it', () => {
      expect(frameworkLockfile(cli)).toBe(path.join(monorepo, 'framework/pnpm-lock.yaml'))
      expect(readBuildInputs(cli)?.inputs).toEqual(['../../pnpm-lock.yaml'])
    })

    it('refuses the build when the framework lockfile changes', async () => {
      await writeFile(
        path.join(monorepo, 'framework/pnpm-lock.yaml'),
        'importers:\n  apps/cli:\n    dependencies: { tsup: 8.6.0 }\n',
      )
      expect(builtCliProblem(cli)).toContain('was built from other sources than the ones here')
    })

    it('accepts the build when only a part of the root lockfile outside the framework changes', async () => {
      await writeFile(
        path.join(monorepo, 'pnpm-lock.yaml'),
        'importers:\n  framework/apps/cli: {}\n  platform/api:\n    dependencies: { hono: 4.0.0 }\n',
      )
      expect(builtCliProblem(cli)).toBeUndefined()
    })

    it('refuses to record a workspace with no lockfile', async () => {
      await rm(path.join(monorepo, 'framework/pnpm-lock.yaml'))
      expect(() => frameworkLockfile(cli)).toThrow('has a pnpm-workspace.yaml but no pnpm-lock.yaml')
    })

    it('records the standalone Bun lockfile before the surrounding pnpm workspace', async () => {
      await rm(path.join(monorepo, 'framework/pnpm-workspace.yaml'))
      const lockfile = path.join(monorepo, 'framework/bun.lock')
      await writeFile(lockfile, '{}\n')
      expect(frameworkLockfile(cli)).toBe(lockfile)
    })
  })

  it('refuses to record a toolchain it cannot find', () => {
    expect(() => toolchainInputs(root)).toThrow()
  })

  it('takes the same content as the same build, whatever the file times', async () => {
    await build()
    await writeFile(path.join(root, 'src/index.ts'), 'export const a = 1\n')
    expect(builtCliProblem(root)).toBeUndefined()
  })
})
