import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { stripVTControlCharacters } from 'node:util'
import { onTestFinished, TestRunner } from 'vitest'
import { NODE } from './node'

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

export type CliTarget = 'dist' | 'shim'

export interface PromptReply {
  prompt: string
  reply: string
}

export interface CliRunOptions {
  cwd?: string
  env?: Record<string, string | undefined>
  timeout?: number
  input?: string | PromptReply[]
  stdin?: string
  target?: CliTarget
  nodeArgs?: string[]
}

export interface CliResult {
  stdout: string
  stderr: string
  exitCode: number
}

export interface PromptReplies {
  readonly next: PromptReply | undefined
  readonly last: PromptReply | undefined
  take(stdout: string): string | undefined
}

export function promptReplies(replies: PromptReply[]): PromptReplies {
  const pending = [...replies]
  let answered = 0
  let last: PromptReply | undefined
  return {
    get next() {
      return pending[0]
    },
    get last() {
      return last
    },
    take(stdout) {
      const next = pending[0]
      if (!next) return undefined
      const since = stdout.slice(answered)
      const confirmed = last === undefined ? 0 : since.indexOf('\n') + 1
      if (last !== undefined && confirmed === 0) return undefined
      if (!stripVTControlCharacters(since.slice(confirmed)).includes(next.prompt)) return undefined
      pending.shift()
      answered = stdout.length
      last = next
      return next.reply
    },
  }
}

export function runCli(args: string[], options: CliRunOptions = {}): Promise<CliResult> {
  const entry =
    options.target === 'shim'
      ? path.resolve(packageRoot, '../cli-shim/bin.js')
      : path.join(packageRoot, 'dist/index.js')
  const input = options.input ?? options.stdin

  const inheritedEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'FORCE_COLOR'))

  return new Promise((resolve, reject) => {
    const child = spawn(NODE, [...(options.nodeArgs ?? []), entry, ...args], {
      cwd: options.cwd ?? process.cwd(),
      env: { ...inheritedEnv, ASTERDOC_TELEMETRY_DISABLED: '1', ...options.env },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')

    let stdout = ''
    let stderr = ''
    let settled = false
    const replies = Array.isArray(input) ? promptReplies(input) : undefined
    const waiting = (): string => (replies?.next ? `, waiting for the prompt "${replies.next.prompt}"` : '')
    const fail = (error: Error): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      child.kill()
      reject(error)
    }

    const timeout = options.timeout ?? 60_000
    const timer = setTimeout(() => fail(new Error(`Command timed out after ${timeout}ms${waiting()}`)), timeout)

    if (TestRunner.getCurrentTest()) {
      onTestFinished(async () => {
        if (settled) return
        const error = new Error(`The test ended while the command still ran${waiting()}`)
        const closed = new Promise((done) => child.once('close', done))
        fail(error)
        await closed
        throw error
      })
    }

    child.stdin.on('error', (error) => {
      const prompt = replies?.last ? ` to the prompt "${replies.last.prompt}"` : ''
      fail(new Error(`Could not write the input${prompt}: ${error.message}\n${stdout}${stderr}`))
    })
    if (!replies) child.stdin.end(input)
    else if (!replies.next) child.stdin.end()

    child.stdout.on('data', (chunk: string) => {
      stdout += chunk
      const reply = replies?.take(stdout)
      if (reply === undefined) return
      child.stdin.write(reply)
      if (!replies?.next) child.stdin.end()
    })
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk
    })
    child.on('error', fail)
    child.on('close', (code) => {
      if (replies?.next)
        fail(new Error(`Command exited before the prompt "${replies.next.prompt}" showed\n${stdout}${stderr}`))
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ stdout, stderr, exitCode: code ?? 0 })
    })
  })
}
