/**
 * Global setup: starts the test registry before all tests.
 *
 * The registry listens on a port the operating system picks, so CLI test runs
 * in parallel (for example from two worktrees) do not collide. Tests read its
 * base URL with `testRegistryUrl()` from `run-env.ts`.
 *
 * To run the tests against a registry you started yourself, set
 * TEST_REGISTRY_URL (for example `http://127.0.0.1:4567` after
 * `bun run test-registry`). Setup then checks that it answers and starts none.
 */

import type { GlobalSetup } from '@asterdoc/test-config/global-setup'
import { startTestRegistry } from '../../test-registry/server'
import { TEST_REGISTRY_URL } from './run-env'

async function assertRegistryAnswers(url: string): Promise<void> {
  const indexUrl = `${url.replace(/\/+$/, '')}/registry.json`
  let status: string
  try {
    const res = await fetch(indexUrl, { signal: AbortSignal.timeout(2000) })
    if (res.ok) return
    status = `HTTP ${res.status}`
  } catch (error) {
    status = error instanceof Error ? error.message : String(error)
  }
  throw new Error(`TEST_REGISTRY_URL is set, but ${indexUrl} does not answer (${status})`)
}

export const setup: GlobalSetup = async ({ env }) => {
  const override = env[TEST_REGISTRY_URL]
  if (override) {
    await assertRegistryAnswers(override)
    return { env: { [TEST_REGISTRY_URL]: override.replace(/\/+$/, '') } }
  }

  const registry = await startTestRegistry()
  return { env: { [TEST_REGISTRY_URL]: registry.url }, teardown: registry.close }
}
