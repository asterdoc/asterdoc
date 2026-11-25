#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { bunTestArgs } from './index.js'

let command
try {
  command = bunTestArgs(process.argv.slice(2))
} catch (error) {
  process.stderr.write(`bun-test-budget: ${error.message}\n`)
  process.exit(2)
}
const bunPackage = createRequire(import.meta.url).resolve('bun/package.json')
const bun = join(dirname(bunPackage), 'bin', 'bun.exe')
const args =
  command.globalSetups.length === 0
    ? command.args
    : [
        '--no-env-file',
        join(dirname(fileURLToPath(import.meta.url)), 'global-setup.js'),
        bun,
        ...command.globalSetups.flatMap((module) => ['--global-setup', module]),
        '--',
        ...command.args,
      ]
const run = spawnSync(bun, args, { stdio: 'inherit' })
if (run.error) {
  process.stderr.write(`bun-test-budget: could not start bun: ${run.error.message}\n`)
  process.exit(1)
}
process.exit(run.status ?? 1)
