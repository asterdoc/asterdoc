#!/usr/bin/env -S bun --no-env-file
import { spawnSync } from 'node:child_process'
import process from 'node:process'
import { budgetedTurbo } from './index.js'

let command
try {
  command = budgetedTurbo(process.argv.slice(2))
} catch (error) {
  process.stderr.write(`turbo-budget: ${error.message}\n`)
  process.exit(2)
}
const run = spawnSync('turbo', command.args, { stdio: 'inherit', env: command.env })
if (run.error) {
  process.stderr.write(`turbo-budget: could not start turbo: ${run.error.message}\n`)
  process.exit(1)
}
process.exit(run.status ?? 1)
