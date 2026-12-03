import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'], // ESM only
  splitting: false,
  sourcemap: false,
  clean: true,
  external: [
    // Workspace dependencies are installed separately by consumers.
    '@asterdoc/types',
  ],
})
