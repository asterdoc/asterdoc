import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, isAbsolute, join, resolve } from 'node:path'

export interface TsconfigChain {
  files: string[]
  compilerOptions: Record<string, unknown>
}

export function jsoncToJson(input: string): string {
  let output = ''
  let quoted = false
  let escaped = false
  for (let index = 0; index < input.length; index += 1) {
    const character = input[index]!
    const next = input[index + 1]
    if (quoted) {
      output += character
      if (escaped) escaped = false
      else if (character === '\\') escaped = true
      else if (character === '"') quoted = false
      continue
    }
    if (character === '"') {
      quoted = true
      output += character
      continue
    }
    if (character === '/' && next === '/') {
      while (index + 1 < input.length && input[index + 1] !== '\n') index += 1
      continue
    }
    if (character === '/' && next === '*') {
      index += 1
      while (index + 1 < input.length && !(input[index] === '*' && input[index + 1] === '/')) index += 1
      index += 1
      continue
    }
    if (character === ',') {
      let lookahead = index + 1
      while (/\s/.test(input[lookahead] ?? '')) lookahead += 1
      if (input[lookahead] === '}' || input[lookahead] === ']') continue
    }
    output += character
  }
  return output
}

export function findNearestTsconfig(fromDir: string): string | undefined {
  let dir = fromDir
  for (;;) {
    const candidate = join(dir, 'tsconfig.json')
    if (existsSync(candidate)) return candidate
    const parent = dirname(dir)
    if (parent === dir) return undefined
    dir = parent
  }
}

function resolveExtends(spec: string, fromFile: string): string {
  if (spec.startsWith('.') || isAbsolute(spec)) {
    const file = resolve(dirname(fromFile), spec)
    return existsSync(file) || file.endsWith('.json') ? file : `${file}.json`
  }
  const require = createRequire(fromFile)
  try {
    return require.resolve(spec)
  } catch {
    return require.resolve(join(spec, 'tsconfig.json'))
  }
}

export function readTsconfigChain(file: string, extending: string[] = []): TsconfigChain {
  if (extending.includes(file)) throw new Error(`${file} extends itself through ${extending.join(' > ')}`)
  const config = JSON.parse(jsoncToJson(readFileSync(file, 'utf8'))) as {
    extends?: string | string[]
    compilerOptions?: Record<string, unknown>
  }
  const files = [file]
  let compilerOptions: Record<string, unknown> = {}
  for (const base of config.extends === undefined ? [] : [config.extends].flat()) {
    const chain = readTsconfigChain(resolveExtends(base, file), [...extending, file])
    files.push(...chain.files)
    compilerOptions = { ...compilerOptions, ...chain.compilerOptions }
  }
  return { files, compilerOptions: { ...compilerOptions, ...config.compilerOptions } }
}
