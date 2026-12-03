import { execFile, execFileSync } from 'node:child_process'
import {
  existsSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'

const packageRoot = path.resolve(import.meta.dirname, '..')
const packagesRoot = path.resolve(packageRoot, '..')
const require = createRequire(import.meta.url)

const manifestDirectory = (name: string) => path.dirname(require.resolve(`${name}/package.json`))

export const COMPILERS = {
  'TypeScript 6': path.join(manifestDirectory('@typescript/typescript6'), 'bin/tsc6'),
  'TypeScript 7': path.join(manifestDirectory('typescript'), 'bin/tsc'),
} as const

export const RESOLUTIONS = {
  bundler: { module: 'esnext', moduleResolution: 'bundler' },
  node16: { module: 'node16', moduleResolution: 'node16' },
  nodenext: { module: 'nodenext', moduleResolution: 'nodenext' },
} as const

export interface Manifest {
  name: string
  private?: boolean
  publishConfig?: { access?: string }
  dependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  exports?: Record<string, string | { types?: string }>
}

const readManifest = (directory: string) =>
  JSON.parse(readFileSync(path.join(directory, 'package.json'), 'utf8')) as Manifest

export function publicLibraries(): { directory: string; manifest: Manifest }[] {
  return globSync('*/package.json', { cwd: packagesRoot })
    .sort()
    .map((file) => path.join(packagesRoot, path.dirname(file)))
    .map((directory) => ({ directory, manifest: readManifest(directory) }))
    .filter(({ manifest }) => manifest.private !== true && manifest.publishConfig?.access === 'public')
}

function link(target: string, location: string) {
  mkdirSync(path.dirname(location), { recursive: true })
  if (!existsSync(location)) symlinkSync(realpathSync(target), location, 'dir')
}

function bun(args: string[], cwd: string) {
  execFileSync(process.execPath, ['--no-env-file', ...args], { cwd, stdio: 'pipe' })
}

export interface Consumer {
  directory: string
  entries: string[]
}

export function createConsumer(): Consumer {
  const directory = mkdtempSync(path.join(realpathSync(tmpdir()), 'asterdoc-consumer-types-'))
  const tarballs = path.join(directory, 'tarballs')
  const modules = path.join(directory, 'node_modules')
  mkdirSync(tarballs)
  writeFileSync(
    path.join(directory, 'package.json'),
    JSON.stringify({ name: 'consumer', private: true, type: 'module' }),
  )

  const entries: string[] = []
  for (const library of publicLibraries()) {
    bun(['pm', 'pack', '--ignore-scripts', '--destination', tarballs], library.directory)
    const name = library.manifest.name
    const prefix = `${name.slice(1).replace('/', '-')}-`
    const tarball = readdirSync(tarballs).find(
      (file) => file.startsWith(prefix) && /^\d/.test(file.slice(prefix.length)),
    )
    if (!tarball) throw new Error(`bun pm pack wrote no tarball for ${name}`)
    const installed = path.join(modules, name)
    mkdirSync(installed, { recursive: true })
    execFileSync('tar', ['-xzf', path.join(tarballs, tarball), '-C', installed, '--strip-components=1'])

    const packed = readManifest(installed)
    for (const dependency of Object.keys({ ...packed.dependencies, ...packed.peerDependencies })) {
      if (dependency.startsWith('@asterdoc/')) continue
      link(path.join(library.directory, 'node_modules', dependency), path.join(installed, 'node_modules', dependency))
    }
    for (const [subpath, target] of Object.entries(packed.exports ?? {})) {
      if (typeof target === 'object' && target.types) entries.push(`${name}${subpath.slice(1)}`)
    }
  }
  for (const name of ['@types/node', '@types/react', '@types/react-dom']) {
    link(path.join(packageRoot, 'node_modules', name), path.join(modules, name))
  }
  writeFileSync(
    path.join(directory, 'entries.ts'),
    entries
      .map((entry, index) => `import * as m${index} from '${entry}'\nexport const e${index}: object = m${index}\n`)
      .join(''),
  )
  for (const file of ['usage.ts', 'misuse.ts']) {
    writeFileSync(path.join(directory, file), readFileSync(path.join(import.meta.dirname, 'fixtures', file), 'utf8'))
  }
  for (const [name, options] of Object.entries(RESOLUTIONS)) {
    writeFileSync(
      path.join(directory, `tsconfig.${name}.json`),
      JSON.stringify({
        compilerOptions: {
          ...options,
          target: 'es2022',
          lib: ['es2023', 'dom', 'dom.iterable'],
          jsx: 'react-jsx',
          types: ['node'],
          strict: true,
          noEmit: true,
          skipLibCheck: false,
        },
        files: ['entries.ts', 'usage.ts', 'misuse.ts'],
      }),
    )
  }
  return { directory, entries }
}

export function ownErrors(output: string): string[] {
  return output
    .split('\n')
    .filter((line) => /\berror TS\d+:/.test(line))
    .filter((line) => {
      const file = /^(.*?)\(\d+,\d+\): error/.exec(line)?.[1]
      if (file === undefined) return true
      if (/^(entries|usage)\.ts$/.test(file)) return true
      return /^node_modules\/@asterdoc\/[^/]+\/(?!node_modules\/)/.test(file)
    })
}

export function acceptedMisuse(output: string, source: string): string[] {
  const rejected = new Set([...output.matchAll(/^misuse\.ts\((\d+),\d+\): error/gm)].map((match) => Number(match[1])))
  return source
    .split('\n')
    .map((text, index) => ({ text, line: index + 1 }))
    .filter(({ text, line }) => text !== '' && !text.startsWith('import ') && !rejected.has(line))
    .map(({ text, line }) => `misuse.ts(${line}): the types accept ${text}`)
}

export async function typeCheck(
  consumer: Consumer,
  compiler: keyof typeof COMPILERS,
  resolution: keyof typeof RESOLUTIONS,
): Promise<string[]> {
  const { output, code } = await new Promise<{ output: string; code: number | null }>((resolve) => {
    const child = execFile(
      'node',
      [COMPILERS[compiler], '--pretty', 'false', '-p', `tsconfig.${resolution}.json`],
      { cwd: consumer.directory, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
      (_error, stdout, stderr) => resolve({ output: `${stdout}${stderr}`, code: child.exitCode }),
    )
  })
  if (code !== 0 && !/\berror TS\d+:/.test(output)) throw new Error(`${compiler} did not run: ${output}`)
  const misuse = readFileSync(path.join(consumer.directory, 'misuse.ts'), 'utf8')
  return [...ownErrors(output), ...acceptedMisuse(output, misuse)]
}
