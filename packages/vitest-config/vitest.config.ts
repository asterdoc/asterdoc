import { defineConfig } from 'vitest/config'
import { workerBudget } from './index.js'

export default defineConfig({
  test: {
    ...workerBudget(),
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
})
