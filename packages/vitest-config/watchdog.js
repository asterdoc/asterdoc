import { execFileSync, spawn } from 'node:child_process'
import process from 'node:process'

export const DEFAULT_MAX_MINUTES = 20
export const DEFAULT_MAX_MEMORY_MB = 4096
export const EXIT_WALL_LIMIT = 124
export const EXIT_MEMORY_LIMIT = 137

const groupKill = process.platform !== 'win32'

export function groupMemory(pgid, psOutput) {
  const sizes = []
  for (const line of psOutput.split('\n')) {
    const [, group, rss] = line.trim().split(/\s+/).map(Number)
    if (group === pgid && Number.isFinite(rss)) sizes.push(rss * 1024)
  }
  return sizes
}

function readProcessTable() {
  return execFileSync('ps', ['-Ao', 'pid=,pgid=,rss='], { encoding: 'utf8' })
}

function signalRun(child, signal) {
  if (!groupKill) {
    if (signal === 'SIGKILL' && child.exitCode === null) {
      spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
    } else child.kill(signal)
    return
  }
  try {
    process.kill(-child.pid, signal)
  } catch (error) {
    if (error.code !== 'ESRCH') throw error
  }
}

export function runWatched(command, args, { maxWallMs, maxRssBytes, pollMs = 1000, readTable = readProcessTable }) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: 'inherit', detached: groupKill })
    let reason = null

    const stop = (why) => {
      if (reason) return
      reason = why
      signalRun(child, 'SIGKILL')
    }

    const wall = setTimeout(() => stop('wall'), maxWallMs)
    const memory = groupKill
      ? setInterval(() => {
          const largest = Math.max(0, ...groupMemory(child.pid, readTable()))
          if (largest > maxRssBytes) stop('memory')
        }, pollMs)
      : null

    const forward = (signal) => signalRun(child, signal)
    process.on('SIGINT', forward)
    process.on('SIGTERM', forward)

    const settle = (result) => {
      clearTimeout(wall)
      if (memory) clearInterval(memory)
      process.off('SIGINT', forward)
      process.off('SIGTERM', forward)
      resolve(result)
    }

    child.on('error', (error) => settle({ status: 1, reason: null, error }))
    child.on('exit', (code) => {
      signalRun(child, 'SIGKILL')
      if (reason === 'wall') settle({ status: EXIT_WALL_LIMIT, reason })
      else if (reason === 'memory') settle({ status: EXIT_MEMORY_LIMIT, reason })
      else settle({ status: code ?? 1, reason: null })
    })
  })
}
