/**
 * The test registry's port and the global setup that passes its URL on.
 *
 * A fixed port made CLI test runs from two worktrees collide, so the registry
 * now listens on a port the operating system picks, and setup hands the URL
 * to tests. TEST_REGISTRY_URL points setup at a registry started by hand.
 */

import { afterEach, describe, expect, it } from 'vitest'
import { startTestRegistry, type TestRegistry } from '../../test-registry/server'
import { TEST_REGISTRY_URL, testRegistryUrl } from './run-env'
import { setup } from './test-registry-server'

const started: TestRegistry[] = []

afterEach(async () => {
  await Promise.all(started.splice(0).map((registry) => registry.close()))
})

function portOf(url: string): number {
  return Number(new URL(url).port)
}

/** Runs setup with the given environment, and returns the URL it passes on and its teardown. */
async function runSetup(env: Record<string, string | undefined>): Promise<{ url: string; teardown: () => unknown }> {
  const result = await setup({ env })
  const url = result?.env?.[TEST_REGISTRY_URL]
  if (!url) throw new Error('setup passed on no registry URL')
  return { url, teardown: result?.teardown ?? (() => undefined) }
}

describe('startTestRegistry', () => {
  it('starts two registries at once on two different free ports that both serve the index', async () => {
    started.push(...(await Promise.all([startTestRegistry(), startTestRegistry()])))
    const [first, second] = started
    expect(portOf(first!.url)).toBeGreaterThan(0)
    expect(portOf(second!.url)).toBeGreaterThan(0)
    expect(portOf(first!.url)).not.toBe(portOf(second!.url))

    for (const registry of started) {
      const res = await fetch(`${registry.url}/registry.json`)
      expect(res.ok).toBe(true)
      expect((await res.json()).name).toBeDefined()
    }
  })

  it('refuses a port another registry already listens on', async () => {
    const first = await startTestRegistry()
    started.push(first)
    await expect(startTestRegistry({ port: portOf(first.url) })).rejects.toMatchObject({ code: 'EADDRINUSE' })
  })
})

describe('global setup', () => {
  it('passes the URL of the registry the suite started to the tests', async () => {
    const url = testRegistryUrl()
    expect(portOf(url)).toBeGreaterThan(0)
    const res = await fetch(`${url}/registry.json`)
    expect(res.ok).toBe(true)
  })

  it('starts its own registry on a free port when no override is set, and stops it in teardown', async () => {
    const { url, teardown } = await runSetup({})
    expect(url).not.toBe(testRegistryUrl())
    expect((await fetch(`${url}/registry.json`)).ok).toBe(true)

    await teardown()
    await expect(fetch(`${url}/registry.json`)).rejects.toThrow()
  })

  it('uses a TEST_REGISTRY_URL that answers, and leaves it running in teardown', async () => {
    const manual = await startTestRegistry()
    started.push(manual)
    const { url, teardown } = await runSetup({ [TEST_REGISTRY_URL]: `${manual.url}/` })
    expect(url).toBe(manual.url)

    await teardown()
    expect((await fetch(`${manual.url}/registry.json`)).ok).toBe(true)
  })

  it('refuses a TEST_REGISTRY_URL that does not answer', async () => {
    const gone = await startTestRegistry()
    await gone.close()
    await expect(runSetup({ [TEST_REGISTRY_URL]: gone.url })).rejects.toThrow(
      /TEST_REGISTRY_URL is set, but .* does not answer/,
    )
  })
})
