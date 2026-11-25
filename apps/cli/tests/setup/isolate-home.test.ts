import { execFileSync } from 'node:child_process'
import { homedir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { asterdocHomePath, userHomeDir } from '../../src/utils/home'
import { NODE } from './node'
import { testHomeRoot } from './run-env'

const root = testHomeRoot()

function isUnderRoot(dir: string): boolean {
  const relative = path.relative(root, dir)
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
}

describe('test home isolation', () => {
  it('points the test process at a temporary home', () => {
    expect(isUnderRoot(homedir())).toBe(true)
    expect(isUnderRoot(process.env.HOME ?? '')).toBe(true)
    expect(path.basename(process.env.HOME ?? '')).toMatch(/^worker-/)
    expect(process.env.USERPROFILE).toBe(process.env.HOME)
    expect(isUnderRoot(process.env.XDG_CONFIG_HOME ?? '')).toBe(true)
    expect(isUnderRoot(process.env.XDG_CACHE_HOME ?? '')).toBe(true)
  })

  it('resolves the CLI home and ~/.asterdoc inside the temporary home', () => {
    expect(userHomeDir()).toBe(process.env.HOME)
    expect(isUnderRoot(asterdocHomePath('config.json'))).toBe(true)
  })

  it('passes the temporary home to spawned processes', () => {
    const childHome = execFileSync(NODE, ['-e', 'process.stdout.write(require("os").homedir())'], {
      env: process.env,
      encoding: 'utf-8',
    })
    expect(isUnderRoot(childHome)).toBe(true)
  })

  it('does not treat a path outside the temporary root as isolated', () => {
    expect(isUnderRoot(path.dirname(root))).toBe(false)
    expect(isUnderRoot(root)).toBe(false)
  })
})

describe('userHomeDir', () => {
  it('follows a HOME change at call time', () => {
    const original = process.env.HOME
    const other = path.join(root, 'other-home')
    try {
      process.env.HOME = other
      expect(userHomeDir()).toBe(other)
      expect(asterdocHomePath('cache')).toBe(path.join(other, '.asterdoc', 'cache'))
    } finally {
      process.env.HOME = original
    }
    expect(userHomeDir()).toBe(original)
  })

  it('reads USERPROFILE on Windows and ignores HOME there, as Node does', () => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
    const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE }
    try {
      Object.defineProperty(process, 'platform', { value: 'win32' })
      process.env.HOME = path.join(root, 'posix-home')
      process.env.USERPROFILE = path.join(root, 'windows-home')
      expect(userHomeDir()).toBe(path.join(root, 'windows-home'))
    } finally {
      Object.defineProperty(process, 'platform', platform)
      process.env.HOME = saved.HOME
      process.env.USERPROFILE = saved.USERPROFILE
    }
  })

  it('falls back to the system home when the variable is empty', () => {
    const saved = process.env.HOME
    try {
      process.env.HOME = ''
      expect(userHomeDir()).toBe(homedir())
    } finally {
      process.env.HOME = saved
    }
  })
})
