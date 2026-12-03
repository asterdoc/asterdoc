import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['src/index.ts', 'src/chromium.ts', 'src/check.ts', 'src/formatter.ts'],
  fixedExtension: false,
  dts: false,
  target: 'es2022',
  nodeProtocol: 'strip',
  outputOptions: { comments: { jsdoc: false } },
})
