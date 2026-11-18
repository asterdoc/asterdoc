import { workerBudget } from "@asterdoc/vitest-config";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    ...workerBudget(),
    silent: true,
    globals: true,
    environment: "node",
    include: ["tests/**/*.test.ts"],
    passWithNoTests: true,
  },
});
