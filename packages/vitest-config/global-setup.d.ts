export interface RunnerArgs {
  bun: string
  modules: string[]
  testArgs: string[]
}

export declare function resolveSetupModule(module: string, cwd: string): string

export declare function parseRunnerArgs(argv: readonly string[]): RunnerArgs

export declare function runWithGlobalSetups(
  runnerArgs: RunnerArgs,
  options?: {
    cwd?: string
    env?: Record<string, string | undefined>
    run?: (bun: string, args: string[], env: Record<string, string | undefined>) => Promise<number>
  },
): Promise<number>

export interface GlobalSetupResult {
  env?: Record<string, string>
  teardown?: () => unknown
}

export type GlobalSetup = (context: {
  env: Record<string, string | undefined>
}) => GlobalSetupResult | undefined | Promise<GlobalSetupResult | undefined>
