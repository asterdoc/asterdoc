import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['src/index.ts', 'src/phone.ts', 'src/regions.ts'],
  fixedExtension: false,
  dts: false,
  target: 'es2022',
  outputOptions: { comments: { jsdoc: false } },
  deps: { onlyBundle: ['cldr-core', 'cldr-subdivisions-full'] },
})
