import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { readTsconfigChain } from './src/utils/tsconfig'

export const BUILD_INPUTS_FILE = 'dist/build-inputs.json'

export interface BuildInputs {
  hash: string
  inputs: string[]
}

export function hashInputs(root: string, inputs: string[]): string {
  const hash = createHash('sha256')
  for (const input of [...inputs].sort()) {
    hash.update(input).update('\0')
    const file = path.resolve(root, input)
    hash.update(existsSync(file) ? readFileSync(file) : 'missing').update('\0')
  }
  return hash.digest('hex')
}

const SKIPPED_DIRS = new Set(['node_modules', 'dist', 'tests', 'coverage', '.turbo'])
const SKIPPED_FILES = /^(README|LICENSE|CHANGELOG)|^(eslint|vitest)\.config\./

function packageFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return SKIPPED_DIRS.has(entry.name) ? [] : packageFiles(path.join(dir, entry.name))
    return entry.isFile() && !SKIPPED_FILES.test(entry.name) ? [path.join(dir, entry.name)] : []
  })
}

function workspacePackageRoot(file: string): string | undefined {
  const parts = file.split(path.sep)
  if (parts.includes('node_modules')) return undefined
  const dist = parts.lastIndexOf('dist')
  return dist > 0 ? parts.slice(0, dist).join(path.sep) : undefined
}

export function frameworkLockfile(root: string): string {
  for (let dir = path.resolve(root); ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, 'pnpm-workspace.yaml'))) {
      const lockfile = path.join(dir, 'pnpm-lock.yaml')
      if (!existsSync(lockfile)) throw new Error(`build-inputs: ${dir} has a pnpm-workspace.yaml but no pnpm-lock.yaml`)
      return lockfile
    }
    const bunLockfile = path.join(dir, 'bun.lock')
    if (existsSync(bunLockfile)) return bunLockfile
    if (path.dirname(dir) === dir) throw new Error(`build-inputs: no workspace lockfile above ${root}`)
  }
}

export function toolchainInputs(root: string): string[] {
  const require = createRequire(path.join(root, 'package.json'))
  const tsup = realpathSync(require.resolve('tsup/package.json'))
  const esbuild = createRequire(tsup).resolve('esbuild/package.json')
  return [...readTsconfigChain(path.join(root, 'tsconfig.json')).files, frameworkLockfile(root), tsup, esbuild]
}

export function buildInputsFromMetafile(root: string, metafileInputs: string[], configInputs: string[]): BuildInputs {
  const files = metafileInputs.filter((input) => existsSync(path.resolve(root, input)))
  const packages = new Set(
    files.map((file) => workspacePackageRoot(path.resolve(root, file))).filter((dir) => dir !== undefined),
  )
  const sources = [...packages].flatMap((dir) => packageFiles(dir))
  const relative = (input: string) => path.relative(root, path.resolve(root, input))
  const inputs = [...new Set([...files, ...sources, ...configInputs].map(relative))].sort()
  return { hash: hashInputs(root, inputs), inputs }
}

export function readBuildInputs(root: string): BuildInputs | undefined {
  const file = path.join(root, BUILD_INPUTS_FILE)
  if (!existsSync(file)) return undefined
  return JSON.parse(readFileSync(file, 'utf8')) as BuildInputs
}
