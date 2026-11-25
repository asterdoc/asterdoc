/**
 * Global setup: creates one temporary root for the per-worker home directories
 * (see `isolate-home.ts`) and removes it after the run.
 *
 * Tests must never read or write the real `~/.asterdoc`. Tests read the root
 * with `testHomeRoot()` from `run-env.ts`.
 */

import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { GlobalSetup } from '@asterdoc/vitest-config/global-setup'
import { TEST_HOME_ROOT } from './run-env'

export const setup: GlobalSetup = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'asterdoc-cli-home-')))
  const startHome = join(root, 'start')
  mkdirSync(join(startHome, '.config'), { recursive: true })
  mkdirSync(join(startHome, '.cache'), { recursive: true })
  return {
    env: {
      [TEST_HOME_ROOT]: root,
      HOME: startHome,
      USERPROFILE: startHome,
      XDG_CONFIG_HOME: join(startHome, '.config'),
      XDG_CACHE_HOME: join(startHome, '.cache'),
    },
    teardown: () => rmSync(root, { recursive: true, force: true }),
  }
}
