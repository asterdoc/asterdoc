import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { isAbsolute, join, resolve } from 'node:path'

export function resolveSetupModule(module, cwd) {
  if (module.startsWith('.') || isAbsolute(module)) return resolve(cwd, module)
  return createRequire(join(cwd, 'package.json')).resolve(module)
}

export function parseRunnerArgs(argv) {
  const [bun, ...rest] = argv
  const separator = rest.indexOf('--')
  if (bun === undefined || separator === -1)
    throw new Error('usage: global-setup.js <bun> [--global-setup <module>]... -- <bun test args>')
  const modules = []
  const own = rest.slice(0, separator)
  for (let i = 0; i < own.length; i += 2) {
    if (own[i] !== '--global-setup' || own[i + 1] === undefined) throw new Error(`unexpected argument ${own[i]}`)
    modules.push(own[i + 1])
  }
  return { bun, modules, testArgs: rest.slice(separator + 1) }
}

export async function runWithGlobalSetups(
  { bun, modules, testArgs },
  { cwd = process.cwd(), env = process.env, run } = {},
) {
  const teardowns = []
  let childEnv = { ...env }
  try {
    for (const module of modules) {
      const url = pathToFileURL(resolveSetupModule(module, cwd)).href
      const { setup } = await import(url)
      if (typeof setup !== 'function') throw new Error(`${module} exports no setup function`)
      const result = (await setup({ env: childEnv })) ?? {}
      if (result.env) childEnv = { ...childEnv, ...result.env }
      if (result.teardown) teardowns.push(result.teardown)
    }
    return await (run ?? spawnBun)(bun, testArgs, childEnv)
  } finally {
    for (const teardown of teardowns.reverse()) await teardown()
  }
}

function spawnBun(bun, args, env) {
  return new Promise((done, fail) => {
    const child = spawn(bun, args, { stdio: 'inherit', env })
    const forward = (signal) => child.kill(signal)
    process.on('SIGINT', forward)
    process.on('SIGTERM', forward)
    child.once('error', fail)
    child.once('close', (code, signal) => {
      process.off('SIGINT', forward)
      process.off('SIGTERM', forward)
      done(code ?? (signal ? 1 : 0))
    })
  })
}

if (import.meta.main) {
  try {
    process.exitCode = await runWithGlobalSetups(parseRunnerArgs(process.argv.slice(2)))
  } catch (error) {
    process.stderr.write(
      `bun-test-budget: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
    )
    process.exitCode = 1
  }
}
