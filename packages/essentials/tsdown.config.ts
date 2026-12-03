import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['src/index.ts', 'src/tax/index.ts', 'src/banking/index.ts', 'src/employment/index.ts'],
  fixedExtension: false,
  dts: false,
  target: 'es2022',
  outputOptions: { comments: { jsdoc: false } },
})
