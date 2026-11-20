import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { GlobalSetupContext } from 'vitest/node'
import { BUILD_INPUTS_FILE, hashInputs, readBuildInputs } from '../../build-inputs'

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const rebuild =
  "Run 'pnpm exec turbo run build --filter=@asterdoc/cli' first, which also builds the packages the CLI bundles, or run the tests through 'pnpm exec turbo run test --filter=@asterdoc/cli', which builds before testing."

export function builtCliProblem(root: string): string | undefined {
  const entry = path.join(root, 'dist/index.js')
  if (!existsSync(entry)) return `The CLI tests run the built CLI, and ${entry} does not exist. ${rebuild}`
  const recorded = readBuildInputs(root)
  if (!recorded)
    return `The CLI tests run the built CLI, and ${path.join(root, BUILD_INPUTS_FILE)} does not exist, so the build cannot be matched to its sources. ${rebuild}`
  if (hashInputs(root, recorded.inputs) !== recorded.hash) {
    return `The CLI tests run the built CLI, and ${entry} was built from other sources than the ones here. ${rebuild}`
  }
  return undefined
}

declare module 'vitest' {
  export interface ProvidedContext {
    builtCliChecked: string
  }
}

export function setup({ provide }: GlobalSetupContext): void {
  const problem = builtCliProblem(packageRoot)
  if (problem) throw new Error(problem)
  provide('builtCliChecked', packageRoot)
}
