import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['src/index.ts'],
  fixedExtension: false,
  dts: false,
  target: 'es2022',
  outputOptions: { comments: { jsdoc: false } },
})
