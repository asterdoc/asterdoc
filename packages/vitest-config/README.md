# @asterdoc/vitest-config

Shared test settings for Asterdoc packages: one worker budget for the whole machine. The framework's tests run on `bun test` through `bun-test-budget`; the rest of the monorepo still runs Vitest with `workerBudget()` until it moves too.

## Worker budget

A full check runs several test tasks at the same time. Each Vitest run starts its own worker pool, and by default each pool is the size of the machine. `workerBudget()` divides the cores between the test tasks that run together, so that turbo slots × workers ≈ cores.

```ts
import { workerBudget } from "@asterdoc/vitest-config";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    ...workerBudget(),
  },
});
```

- `ASTERDOC_TEST_SLOTS` is the number of test tasks that run at the same time.
- Unset (or `1`): one run gets every core but one, as Vitest's own default. This is the case when you run one package's tests.
- `ASTERDOC_TEST_SLOTS=4` on 15 cores: each run gets 3 workers. More slots than cores: 1 worker.
- Any other value than a whole number of 1 or more stops the run with an error.
- `minWorkers` is always 1. Vitest 2 refuses a `maxWorkers` below its default `minWorkers`.

Spread `workerBudget()` in every Vitest config that a package's `test` script uses, and set no other worker count (`maxWorkers`, `minWorkers`, `poolOptions.*.maxForks`, `maxThreads` and the like) in it. The monorepo's `scripts/graph-check.mjs` refuses a config that does not.

## `turbo-budget`

`turbo-budget` runs turbo and sets `--concurrency` and `ASTERDOC_TEST_SLOTS` from one number, so the two cannot disagree:

```sh
turbo-budget run check-types lint test --concurrency=4
```

- `--concurrency=<n>` (or `--concurrency <n>`) sets both.
- Without the flag, `ASTERDOC_TEST_SLOTS` sets both.
- Without either, the count is one slot for each 4 cores, rounded up (4 on 15 cores, 2 on 8).

Run every full test run through it. `ASTERDOC_TEST_SLOTS` is a turbo pass-through variable (`globalPassThroughEnv`), so it does not change cache keys.

## `bun-test-budget`

A package whose tests run on `bun test` uses `bun-test-budget` as its `test` script instead of calling `bun test` itself:

```json
{ "scripts": { "test": "bun-test-budget ./tests" } }
```

- It runs `bun test` with as many parallel workers as `workerBudget()` gives a Vitest run, so the two runners share one budget. Each test file runs in a fresh global, as in Vitest. A `--parallel` flag of its own is refused; `--serial` runs the files one after another in one process, for a suite that shares a browser or a packed install.
- It runs the bun this package depends on (the version the repo pins), never the first `bun` on `PATH`, and loads no `.env` file.
- It runs `bun test` in its own process group, and kills the whole group when the run lasts longer than `--max-minutes` (default 20) or when any one process in it holds more than `--max-memory-mb` of memory (default 4096). `bun test`'s own `--timeout` cannot stop a test that never yields, such as an infinite loop; this stops it, with every worker it started. The run then exits with 124 (time) or 137 (memory) and says which limit it hit. On Windows only the time limit applies; it stops the whole process tree with `taskkill /T`.
- Every other argument goes to `bun test`. Preloads go in the package's `bunfig.toml` under `[test]`; `bun test` reads only the `bunfig.toml` of the directory it runs in.
- Tests import from `"vitest"`, which `bun test` provides. For their types, a package lists `bun-types` and adds `"bun-types/vitest"` to `compilerOptions.types`, and does not install Vitest.

The monorepo's `scripts/graph-check.mjs` refuses a `test` script that runs `bun test` directly.

### Global setup

`--global-setup <module>` (repeatable) runs a module once before the test processes start, as Vitest's `globalSetup` did:

```ts
import type { GlobalSetup } from "@asterdoc/vitest-config/global-setup";

export const setup: GlobalSetup = async ({ env }) => {
  const server = await startServer();
  return { env: { SERVER_URL: server.url }, teardown: server.close };
};
```

- The module is a path relative to the run directory, or a package name that the run directory resolves through the package's `exports`.
- `env` is what the test processes receive on top of the current environment; a later setup sees the env of the earlier ones. Tests read the values from `process.env`.
- Teardowns run in reverse order after the tests, and also when a later setup fails. A failed setup runs no tests.

### Resolving a package to its source

`bun test` applies a tsconfig's `paths` only to the files under that tsconfig. When a package's tests import modules from elsewhere that import the package by name, `resolveToSource` from `@asterdoc/vitest-config/resolve-to-source`, called in a test preload, points that name at the source for every module in the run, as Vitest's `resolve.alias` did. Paths must be absolute.

## Not budgeted

- Vitest projects on `@cloudflare/vitest-pool-workers` (`vitest.workers.config.ts`) run their files in one workerd process managed by miniflare. That pool reads no worker count (only `singleWorker` and `isolatedStorage`), so the budget has nothing to set there.
- `node --test` suites keep the default concurrency of Node's test runner.
