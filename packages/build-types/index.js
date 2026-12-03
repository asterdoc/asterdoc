import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire, isBuiltin } from 'node:module'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { rolldown } from 'rolldown'
import { dts } from 'rolldown-plugin-dts'

const sourceExtension = /\.[cm]?tsx?$/

function compiler(cwd) {
  const manifest = createRequire(path.join(cwd, 'package.json')).resolve('typescript/package.json')
  return path.join(path.dirname(manifest), JSON.parse(readFileSync(manifest, 'utf8')).bin.tsc)
}

function runCompiler(cwd, args) {
  const result = spawnSync(process.execPath, [compiler(cwd), ...args], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`the TypeScript compiler failed\n${result.stdout}${result.stderr}`)
  return result.stdout
}

function entryMap(entry) {
  if (!Array.isArray(entry)) return Object.entries(entry)
  return entry.map((file) => [path.posix.relative('src', file).replace(sourceExtension, ''), file])
}

function externalPackages(manifest, config) {
  const names = new Set([
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.peerDependencies ?? {}),
    ...(config.external ?? []),
  ])
  return (id) => isBuiltin(id) || [...names].some((name) => id === name || id.startsWith(`${name}/`))
}

function aliases(cwd) {
  const { compilerOptions } = JSON.parse(runCompiler(cwd, ['-p', 'tsconfig.json', '--showConfig']))
  return Object.entries(compilerOptions.paths ?? {})
    .filter(([pattern]) => pattern.endsWith('/*'))
    .map(([pattern, [target]]) => ({ prefix: pattern.slice(0, -1), directory: target.slice(0, -1) }))
}

function resolveAliases(cwd, out) {
  const known = aliases(cwd)
  return {
    name: 'build-types:aliases',
    resolveId(id) {
      const alias = known.find(({ prefix }) => id.startsWith(prefix))
      if (!alias) return undefined
      const base = path.resolve(out, alias.directory, id.slice(alias.prefix.length).replace(/\.js$/, ''))
      const file = [`${base}.d.ts`, path.join(base, 'index.d.ts')].find((candidate) => existsSync(candidate))
      if (!file) throw new Error(`no declaration file for ${id}`)
      return file
    },
  }
}

export async function buildTypes(cwd) {
  const manifest = JSON.parse(readFileSync(path.join(cwd, 'package.json'), 'utf8'))
  const { default: config } = await import(pathToFileURL(path.join(cwd, 'tsup.config.ts')).href)
  mkdirSync(path.join(cwd, 'node_modules'), { recursive: true })
  const work = mkdtempSync(path.join(cwd, 'node_modules', '.build-types-'))
  const out = path.join(work, 'out')
  try {
    const project = path.join(work, 'tsconfig.json')
    writeFileSync(
      project,
      JSON.stringify({
        extends: '../../tsconfig.json',
        compilerOptions: {
          noEmit: false,
          declaration: true,
          declarationMap: false,
          emitDeclarationOnly: true,
          rootDir: '../..',
          outDir: './out',
        },
        include: ['../../src', '../../types'],
      }),
    )
    runCompiler(cwd, ['-p', project])
    const bundle = await rolldown({
      input: Object.fromEntries(
        entryMap(config.entry).map(([name, file]) => [name, path.join(out, file.replace(sourceExtension, '.d.ts'))]),
      ),
      cwd,
      platform: 'node',
      external: externalPackages(manifest, config),
      plugins: [
        resolveAliases(cwd, out),
        dts({ cwd, dtsOnly: true, generator: 'oxc', sourcemap: false, tsconfig: false }),
      ],
      onLog(level, log) {
        throw new Error(`${level}: ${log.message}`)
      },
    })
    await bundle.write({
      dir: path.join(cwd, 'dist'),
      format: 'es',
      chunkFileNames: ({ name }) => `${name.replace(/\.d$/, '')}-[hash].d.ts`,
    })
    await bundle.close()
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}
