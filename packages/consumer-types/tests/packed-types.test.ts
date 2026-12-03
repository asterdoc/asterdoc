import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import {
  acceptedMisuse,
  COMPILERS,
  type Consumer,
  createConsumer,
  ownErrors,
  publicLibraries,
  RESOLUTIONS,
  typeCheck,
} from './consumer'

const compilers = Object.keys(COMPILERS) as (keyof typeof COMPILERS)[]
const resolutions = Object.keys(RESOLUTIONS) as (keyof typeof RESOLUTIONS)[]
const cases = compilers.flatMap((compiler) => resolutions.map((resolution) => [compiler, resolution] as const))

let consumer: Consumer

beforeAll(() => {
  consumer = createConsumer()
})

afterAll(() => {
  if (consumer) rmSync(consumer.directory, { recursive: true, force: true })
})

describe('the packed libraries', () => {
  it('includes every public library and its entry points', () => {
    const names = publicLibraries().map(({ manifest }) => manifest.name)
    expect(names).toContain('@asterdoc/format')
    for (const name of names) {
      expect(consumer.entries.some((entry) => entry === name || entry.startsWith(`${name}/`))).toBe(true)
    }
  })

  it.each(cases)('type-check on %s with %s resolution', async (compiler, resolution) => {
    expect(await typeCheck(consumer, compiler, resolution)).toEqual([])
  })
})

describe('a broken declaration', () => {
  const restore: (() => void)[] = []

  afterEach(() => {
    for (const undo of restore.splice(0)) undo()
  })

  function edit(file: string, change: (source: string) => string) {
    const target = path.join(consumer.directory, 'node_modules', file)
    const original = readFileSync(target, 'utf8')
    const changed = change(original)
    if (changed === original) throw new Error(`the edit did not change ${file}`)
    writeFileSync(target, changed)
    restore.push(() => writeFileSync(target, original))
  }

  it.each(cases)('that points at a missing type fails on %s with %s resolution', async (compiler, resolution) => {
    edit(
      '@asterdoc/format/dist/index.d.ts',
      (source) =>
        `${source.replace('options?: FormatterOptions', 'options?: broken_exports.FormatterOptions')}\ndeclare namespace broken_exports {}\n`,
    )
    const errors = await typeCheck(consumer, compiler, resolution)
    expect(errors.some((line) => line.includes("has no exported member 'FormatterOptions'"))).toBe(true)
  })

  it.each(compilers)('that turns a public type into any fails on %s', async (compiler) => {
    edit('@asterdoc/format/dist/index.d.ts', (source) => source.replace('options?: FormatterOptions', 'options?: any'))
    const errors = await typeCheck(consumer, compiler, 'nodenext')
    expect(errors.some((line) => line.includes('the types accept createFormatter(5)'))).toBe(true)
  })

  it.each(compilers)('that imports an undeclared package fails on %s', async (compiler) => {
    edit('@asterdoc/expr/dist/index.d.ts', (source) => `import type { X } from 'not-a-dependency'\n${source}`)
    const errors = await typeCheck(consumer, compiler, 'bundler')
    expect(errors.some((line) => line.includes("'not-a-dependency'"))).toBe(true)
  })

  it.each(compilers)('that loses a file ending fails on %s with node16 resolution', async (compiler) => {
    edit('@asterdoc/core/dist/index.d.ts', (source) => source.replace(/from "(\.\/[^"]+)\.js"/, 'from "$1"'))
    const errors = await typeCheck(consumer, compiler, 'node16')
    expect(errors.some((line) => line.startsWith('node_modules/@asterdoc/core/'))).toBe(true)
  })
})

describe('ownErrors', () => {
  it('keeps errors in our packages, the test project and the compiler setup', () => {
    const own = [
      "node_modules/@asterdoc/format/dist/index.d.ts(1,2): error TS2694: Namespace 'x' has no exported member 'Y'.",
      "usage.ts(3,1): error TS2322: Type 'string' is not assignable to type 'number'.",
      "error TS2688: Cannot find type definition file for 'node'.",
    ]
    expect(ownErrors(own.join('\n'))).toEqual(own)
  })

  it('drops errors in the types of another package', () => {
    expect(
      ownErrors(
        [
          "node_modules/@asterdoc/ai-sdk/node_modules/ai/index.d.ts(1,2): error TS2307: Cannot find module 'x'.",
          "../.bun/ai/index.d.ts(1,2): error TS2307: Cannot find module 'x'.",
        ].join('\n'),
      ),
    ).toEqual([])
  })
})

describe('acceptedMisuse', () => {
  const source = "import { f } from 'f'\n\nf(1)\nf(2)\n"

  it('reports each wrong line that the compiler let through', () => {
    expect(acceptedMisuse('misuse.ts(3,3): error TS2345: no', source)).toEqual(['misuse.ts(4): the types accept f(2)'])
  })

  it('reports nothing when every wrong line fails', () => {
    expect(acceptedMisuse('misuse.ts(3,3): error TS2345: no\nmisuse.ts(4,3): error TS2345: no', source)).toEqual([])
  })
})
