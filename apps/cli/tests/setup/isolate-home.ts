/**
 * Test preload (bunfig.toml): points each test file at its own temporary home
 * before any test module loads. Every in-process config call and every spawned CLI
 * inherits it, so no test can touch the real `~/.asterdoc`.
 *
 * A test that needs a specific home still sets its own HOME on the child it spawns.
 */

import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, relative } from 'node:path'
import { userHomeDir } from '../../src/utils/home'
import { testHomeRoot } from './run-env'

const root = testHomeRoot()
const home = join(root, `worker-${process.env.BUN_TEST_WORKER_ID ?? process.pid}`)

mkdirSync(join(home, '.config'), { recursive: true })
mkdirSync(join(home, '.cache'), { recursive: true })

process.env.HOME = home
process.env.USERPROFILE = home
process.env.XDG_CONFIG_HOME = join(home, '.config')
process.env.XDG_CACHE_HOME = join(home, '.cache')

if (userHomeDir() !== home) {
  throw new Error(`Test home isolation failed: the CLI home is ${userHomeDir()}, expected ${home}`)
}
if (relative(root, homedir()).startsWith('..')) {
  throw new Error(`Test home isolation failed: os.homedir() is ${homedir()}, outside ${root}`)
}
