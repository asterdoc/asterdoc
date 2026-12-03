import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/index.ts', 'src/phone.ts', 'src/regions.ts'],
  format: ['esm'],
  splitting: false,
  sourcemap: false,
  clean: true,
  external: ['@asterdoc/types', 'libphonenumber-js'],
})
