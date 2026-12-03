#!/usr/bin/env node
import process from 'node:process'
import { buildTypes } from './index.js'

try {
  await buildTypes(process.cwd())
} catch (error) {
  process.stderr.write(`build-types: ${error.message}\n`)
  process.exitCode = 1
}
