import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'], // ESM only
  splitting: false,
  sourcemap: false,
  clean: true,
  preserveImportMeta: true, // Preserve JSON import attributes
  external: [
    // Zod types should be referenced, not bundled
    'zod',
  ],
})
