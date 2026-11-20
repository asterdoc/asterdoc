import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { findNearestTsconfig, readTsconfigChain } from '../../src/utils/tsconfig'

let root: string

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), 'asterdoc-cli-tsconfig-')))
})

afterEach(() => rm(root, { recursive: true, force: true }))

const write = async (file: string, content: unknown) => {
  const target = path.join(root, file)
  await mkdir(path.dirname(target), { recursive: true })
  await writeFile(target, typeof content === 'string' ? content : JSON.stringify(content))
  return target
}

describe('tsconfig chain', () => {
  it('merges an extends chain, with each file overriding the ones it extends', async () => {
    await write('base.json', { compilerOptions: { jsx: 'react', strict: true } })
    const file = await write('tsconfig.json', { extends: './base', compilerOptions: { jsx: 'react-jsx' } })
    expect(readTsconfigChain(file)).toEqual({
      files: [file, path.join(root, 'base.json')],
      compilerOptions: { jsx: 'react-jsx', strict: true },
    })
  })

  it('applies an extends list in order, the later entry winning', async () => {
    await write('a.json', { compilerOptions: { jsx: 'react' } })
    await write('b.json', { compilerOptions: { jsx: 'react-jsxdev' } })
    const file = await write('tsconfig.json', { extends: ['./a.json', './b.json'] })
    expect(readTsconfigChain(file).compilerOptions.jsx).toBe('react-jsxdev')
  })

  it('resolves an extends package from the node_modules beside the tsconfig, and reads comments and trailing commas', async () => {
    await write('node_modules/shared-config/package.json', { name: 'shared-config', version: '1.0.0' })
    const base = await write(
      'node_modules/shared-config/tsconfig.json',
      '{\n  // shared\n  "compilerOptions": { "jsx": "react-jsx", },\n}\n',
    )
    const file = await write('tsconfig.json', { extends: 'shared-config' })
    expect(readTsconfigChain(file)).toEqual({ files: [file, base], compilerOptions: { jsx: 'react-jsx' } })
  })

  it('refuses a chain that extends itself', async () => {
    await write('a.json', { extends: './tsconfig.json' })
    const file = await write('tsconfig.json', { extends: './a.json' })
    expect(() => readTsconfigChain(file)).toThrow(`${file} extends itself`)
  })

  it('refuses an extends that resolves to nothing', async () => {
    const file = await write('tsconfig.json', { extends: 'no-such-config' })
    expect(() => readTsconfigChain(file)).toThrow()
  })

  it('finds the nearest tsconfig above a folder, and none outside a project', async () => {
    const file = await write('tsconfig.json', {})
    await mkdir(path.join(root, 'a/b'), { recursive: true })
    expect(findNearestTsconfig(path.join(root, 'a/b'))).toBe(file)
    await rm(file)
    expect(findNearestTsconfig(path.join(root, 'a/b'))).toBeUndefined()
  })
})
