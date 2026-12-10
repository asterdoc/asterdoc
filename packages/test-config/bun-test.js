#!/usr/bin/env -S bun --no-env-file
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { bunTestArgs } from './index.js'
import { runWatched } from './watchdog.js'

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
const run = await runWatched(bun, args, command.limits)
if (run.error) {
  process.stderr.write(`bun-test-budget: could not start bun: ${run.error.message}\n`)
  process.exit(1)
}
if (run.reason === 'wall') {
  process.stderr.write(
    `bun-test-budget: stopped the run after ${command.limits.maxWallMs / 60_000} minutes (--max-minutes)\n`,
  )
}
if (run.reason === 'memory') {
  process.stderr.write(
    `bun-test-budget: stopped the run: one process held more than ${command.limits.maxRssBytes / 1024 / 1024} MB (--max-memory-mb)\n`,
  )
}
process.exit(run.status)
