import { workerBudget } from "@asterdoc/vitest-config";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    ...workerBudget(),
    include: ["tests/**/*.test.ts"],
    environment: "node",
  },
});
