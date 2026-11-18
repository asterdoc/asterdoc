import { workerBudget } from "@asterdoc/vitest-config";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    ...workerBudget(),
    exclude: [...configDefaults.exclude, "tests/registry/**"],
  },
});
