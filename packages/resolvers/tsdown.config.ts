import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: {
    fs: 'src/fs/index.ts',
    http: 'src/http/index.ts',
    memory: 'src/memory/index.ts',
  },
  fixedExtension: false,
  dts: false,
  target: 'es2022',
  nodeProtocol: 'strip',
  outputOptions: { comments: { jsdoc: false } },
})
