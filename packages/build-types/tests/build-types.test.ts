import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { buildTypes } from '../index.js'

const packageRoot = path.resolve(import.meta.dirname, '..')
let directory: string | undefined

afterEach(() => {
  if (directory) rmSync(directory, { recursive: true, force: true })
  directory = undefined
})

function project(files: Record<string, string>, entry: string[] | Record<string, string> = ['src/index.ts']) {
  directory = mkdtempSync(path.join(realpathSync(tmpdir()), 'asterdoc-build-types-'))
  const all: Record<string, string> = {
    'package.json': JSON.stringify({ name: 'fixture', type: 'module', dependencies: { dependency: '1.0.0' } }),
    'tsconfig.json': JSON.stringify({
      compilerOptions: {
        target: 'es2022',
        module: 'esnext',
        moduleResolution: 'bundler',
        strict: true,
        noEmit: true,
        types: [],
        paths: { '@/*': ['./src/*'] },
      },
      include: ['src'],
    }),
    'tsdown.config.ts': `export default { entry: ${JSON.stringify(entry)} }`,
    'node_modules/dependency/package.json': JSON.stringify({ name: 'dependency', types: 'index.d.ts' }),
    'node_modules/dependency/index.d.ts': 'export interface Kept { a: string }\n',
    'node_modules/bundled/package.json': JSON.stringify({ name: 'bundled', types: 'index.d.ts' }),
    'node_modules/bundled/index.d.ts': 'export interface Inlined { b: string }\n',
    ...files,
  }
  for (const [file, content] of Object.entries(all)) {
    mkdirSync(path.dirname(path.join(directory, file)), { recursive: true })
    writeFileSync(path.join(directory, file), content)
  }
  symlinkSync(
    realpathSync(path.join(packageRoot, 'node_modules/typescript')),
    path.join(directory, 'node_modules/typescript'),
  )
  return directory
}

const output = (root: string, file: string) => readFileSync(path.join(root, 'dist', file), 'utf8')
const leftovers = (root: string) =>
  readdirSync(path.join(root, 'node_modules')).filter((name) => name.startsWith('.build-types'))

describe('buildTypes', () => {
  it('bundles local files and keeps the comments on exported types', async () => {
    const root = project({
      'src/index.ts': "export { make } from './make'\nexport type { Shape } from '@/shape'\n",
      'src/make.ts':
        "import type { Shape } from './shape'\n/** Makes a shape. */\nexport function make(): Shape { return { size: 1 } }\n",
      'src/shape.ts': '/** A shape. */\nexport interface Shape {\n  /** Its size. */\n  size: number\n}\n',
    })
    await buildTypes(root)
    const declaration = output(root, 'index.d.ts')
    for (const comment of ['Makes a shape.', 'A shape.', 'Its size.']) expect(declaration).toContain(comment)
    expect(declaration).not.toContain('from ')
    expect(leftovers(root)).toEqual([])
  })

  it('keeps a dependency as an import and bundles every other type', async () => {
    const root = project({
      'src/index.ts':
        "import type { Kept } from 'dependency'\nimport type { Inlined } from 'bundled'\nexport interface Both { kept: Kept; inlined: Inlined }\n",
    })
    await buildTypes(root)
    const declaration = output(root, 'index.d.ts')
    expect(declaration).toMatch(/from ["']dependency["']/)
    expect(declaration).toContain('interface Inlined')
    expect(declaration).not.toMatch(/from ["']bundled["']/)
  })

  it('writes one file per entry and shares the rest with file endings', async () => {
    const root = project(
      {
        'src/index.ts': "export type { Shared } from './shared'\nexport type One = 1\n",
        'src/two/index.ts': "export type { Shared } from '../shared'\n",
        'src/shared.ts': 'export interface Shared { c: string }\n',
      },
      ['src/index.ts', 'src/two/index.ts'],
    )
    await buildTypes(root)
    expect(existsSync(path.join(root, 'dist/two/index.d.ts'))).toBe(true)
    expect(output(root, 'two/index.d.ts')).toMatch(/from ["']\.\.\/shared-[\w-]+\.js["']/)
  })

  it('uses the names of an entry map', async () => {
    const root = project({ 'src/fs/index.ts': 'export type Fs = 1\n' }, { fs: 'src/fs/index.ts' })
    await buildTypes(root)
    expect(output(root, 'fs.d.ts')).toContain('Fs')
  })

  it('fails on a type error and leaves no temporary files', async () => {
    const root = project({ 'src/index.ts': "export const size: number = 'large'\n" })
    await expect(buildTypes(root)).rejects.toThrow(/TS2322/)
    expect(existsSync(path.join(root, 'dist/index.d.ts'))).toBe(false)
    expect(leftovers(root)).toEqual([])
  })

  it('fails when an entry does not exist', async () => {
    const root = project({ 'src/index.ts': 'export type One = 1\n' }, ['src/missing.ts'])
    await expect(buildTypes(root)).rejects.toThrow(/missing/)
  })
})
