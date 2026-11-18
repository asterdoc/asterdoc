import { workerBudget } from '@asterdoc/vitest-config'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    ...workerBudget(),
    globals: true,
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      exclude: ['tests/**', 'node_modules/**', 'dist/**'],
    },
  },
})
