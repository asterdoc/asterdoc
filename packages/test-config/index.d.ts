export declare const TEST_SLOTS_ENV: 'ASTERDOC_TEST_SLOTS'

export declare function testSlots(env?: Record<string, string | undefined>): number

export declare function workerBudget(
  env?: Record<string, string | undefined>,
  cores?: number,
): { maxWorkers: number; minWorkers: number }

export declare function defaultSlots(cores?: number): number

export declare function budgetedTurbo(
  argv: readonly string[],
  env?: Record<string, string | undefined>,
  cores?: number,
): { args: string[]; env: Record<string, string | undefined> }

export declare const bunTestResults: '.turbo/bun-results.xml'

export declare function bunTestArgs(
  argv: readonly string[],
  env?: Record<string, string | undefined>,
  cores?: number,
): { globalSetups: string[]; limits: { maxWallMs: number; maxRssBytes: number }; args: string[] }
