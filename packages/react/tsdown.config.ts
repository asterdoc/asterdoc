import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['src/index.ts', 'src/discovery/index.ts'],
  fixedExtension: false,
  dts: false,
  target: 'es2022',
  nodeProtocol: 'strip',
  outputOptions: { comments: { jsdoc: false } },
})
