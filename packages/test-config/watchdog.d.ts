export declare const DEFAULT_MAX_MINUTES: number
export declare const DEFAULT_MAX_MEMORY_MB: number
export declare const EXIT_WALL_LIMIT: number
export declare const EXIT_MEMORY_LIMIT: number

export declare function groupMemory(pgid: number, psOutput: string): number[]

export declare function signalGroup(
  pgid: number,
  signal: NodeJS.Signals,
  deps?: { kill?: (pid: number, signal: NodeJS.Signals) => void; readTable?: () => string },
): void

export interface WatchedRun {
  status: number
  reason: 'wall' | 'memory' | null
  error?: Error
}

export declare function runWatched(
  command: string,
  args: readonly string[],
  limits: { maxWallMs: number; maxRssBytes: number; pollMs?: number; readTable?: () => string },
): Promise<WatchedRun>
