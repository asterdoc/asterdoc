import { workerBudget } from "@asterdoc/vitest-config";
import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    ...workerBudget(),
    globals: true,
    environment: "node",
    include: ["tests/**/*.test.{ts,tsx}"],
  },
  resolve: {
    alias: [
      { find: /^@asterdoc\/react$/, replacement: path.resolve(__dirname, "./src/index.ts") },
    ],
  },
});
