import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: [
    'src/index.ts',
    'src/get-registry.ts',
    'src/get-artifact.ts',
    'src/inspect-artifact.ts',
    'src/validate-artifact.ts',
    'src/validate-input.ts',
    'src/fill.ts',
    'src/get-fill-state.ts',
    'src/update-fill.ts',
    'src/render.ts',
    'src/extract.ts',
  ],
  fixedExtension: false,
  dts: false,
  target: 'es2022',
  outputOptions: { comments: { jsdoc: false } },
})
