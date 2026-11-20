import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { jsxRuntimeProblem } from '../../src/utils/ts-loader'

const notDefined = new ReferenceError('React is not defined')
let root: string
let composition: string

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'asterdoc-cli-jsx-runtime-'))
  composition = path.join(root, 'src', 'composition.tsx')
  await mkdir(path.dirname(composition), { recursive: true })
})

afterEach(() => rm(root, { recursive: true, force: true }))

const tsconfig = async (file: string, content: unknown) => {
  const target = path.join(root, file)
  await writeFile(target, typeof content === 'string' ? content : JSON.stringify(content))
  return target
}

describe('JSX runtime problem', () => {
  it('names the missing tsconfig when none is above the composition', () => {
    expect(jsxRuntimeProblem(notDefined, composition)?.message).toBe(
      `Could not transform the JSX in ${composition}: the file does not import React, and no tsconfig.json is in ${path.dirname(composition)} or a folder above it. Add one with { "compilerOptions": { "jsx": "react-jsx" } }, or import React in the composition.`,
    )
  })

  it('names a tsconfig that sets no jsx', async () => {
    const file = await tsconfig('tsconfig.json', { compilerOptions: { strict: true } })
    expect(jsxRuntimeProblem(notDefined, composition)?.message).toContain(
      `and ${file} does not set compilerOptions.jsx. Set it to "react-jsx" there`,
    )
  })

  it('names the classic jsx setting a tsconfig takes from the one it extends', async () => {
    await tsconfig('base.json', { compilerOptions: { jsx: 'react' } })
    const file = await tsconfig('tsconfig.json', { extends: './base.json' })
    expect(jsxRuntimeProblem(notDefined, composition)?.message).toContain(
      `and ${file} sets compilerOptions.jsx to "react". Set it to "react-jsx" there`,
    )
  })

  it.each([
    ['sets', { compilerOptions: { jsx: 'react-jsx' } }],
    ['extends', { extends: './base.json' }],
  ])('says the composition must import React when its tsconfig %s the automatic runtime', async (_label, content) => {
    await tsconfig('base.json', { compilerOptions: { jsx: 'react-jsx' } })
    const file = await tsconfig('tsconfig.json', content)
    const message = jsxRuntimeProblem(notDefined, composition)?.message
    expect(message).toBe(
      `Could not run ${composition}: it, or a module it imports, uses React without importing it. ${file} sets compilerOptions.jsx to "react-jsx", so JSX needs no import, but every other use of React (such as React.useMemo) does. Import React where it is used.`,
    )
    expect(message).not.toContain('Set it to')
  })

  it('says the tsconfig could not be read instead of guessing its setting', async () => {
    const file = await tsconfig('tsconfig.json', { extends: 'no-such-config' })
    expect(jsxRuntimeProblem(notDefined, composition)?.message).toContain(`and ${file} could not be read (`)
  })

  it('leaves any other error to be reported as it is', () => {
    expect(jsxRuntimeProblem(new Error('Cannot find module ./missing'), composition)).toBeUndefined()
    expect(jsxRuntimeProblem(new ReferenceError('Reactive is not defined'), composition)).toBeUndefined()
  })
})
