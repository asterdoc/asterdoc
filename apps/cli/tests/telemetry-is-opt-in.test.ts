import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { runCli } from './setup/spawn-cli'

let server: Server
let received: string[] = []
let telemetryUrl = ''
let scratch = ''

beforeAll(async () => {
  server = createServer((request, response) => {
    received.push(request.url ?? '')
    request.resume()
    request.on('end', () => response.writeHead(202).end())
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  telemetryUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(async () => {
  await new Promise((done) => server.close(done))
})

beforeEach(async () => {
  received = []
  scratch = await fs.mkdtemp(path.join(tmpdir(), 'asterdoc-telemetry-'))
})

afterEach(async () => {
  await fs.rm(scratch, { recursive: true, force: true })
})

function initProject(env: Record<string, string | undefined>, flags: string[] = []) {
  const home = path.join(scratch, 'home')
  return runCli([...flags, 'init', '--yes', '--name', 'demo', 'proj'], {
    cwd: scratch,
    env: {
      HOME: home,
      USERPROFILE: home,
      NO_COLOR: '1',
      ASTERDOC_NO_UPDATE_CHECK: '1',
      ASTERDOC_TELEMETRY_URL: telemetryUrl,
      ASTERDOC_TELEMETRY: undefined,
      ASTERDOC_TELEMETRY_DISABLED: undefined,
      DO_NOT_TRACK: undefined,
      ...env,
    },
  })
}

describe('the built CLI sends telemetry only after an opt-in', () => {
  it('makes no network call to the telemetry host by default', async () => {
    const result = await initProject({})

    expect(result.exitCode, result.stdout + result.stderr).toBe(0)
    expect(received).toEqual([])
    const config = await fs.readFile(path.join(scratch, 'home', '.asterdoc', 'config.json'), 'utf-8').catch(() => '{}')
    expect(JSON.parse(config)).not.toHaveProperty('anonymousId')
  })

  it('sends the usage event when ASTERDOC_TELEMETRY=1 opts in', async () => {
    const result = await initProject({ ASTERDOC_TELEMETRY: '1' })

    expect(result.exitCode, result.stdout + result.stderr).toBe(0)
    expect(received).toEqual(['/v1/events/anonymous'])
  })

  it('makes no network call with --no-telemetry, also after ASTERDOC_TELEMETRY=1', async () => {
    const result = await initProject({ ASTERDOC_TELEMETRY: '1' }, ['--no-telemetry'])

    expect(result.exitCode, result.stdout + result.stderr).toBe(0)
    expect(received).toEqual([])
  })
})
