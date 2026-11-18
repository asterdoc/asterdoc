# @asterdoc/vitest-config

Shared Vitest settings for Asterdoc packages: one worker budget for the whole machine.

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

## Not budgeted

- Vitest projects on `@cloudflare/vitest-pool-workers` (`vitest.workers.config.ts`) run their files in one workerd process managed by miniflare. That pool reads no worker count (only `singleWorker` and `isolatedStorage`), so the budget has nothing to set there.
- `node --test` suites keep the default concurrency of Node's test runner.
