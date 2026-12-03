import { defineConfig } from 'tsdown'

const publicEntries = ['src/index.ts', 'src/text.ts', 'src/text/field-formatter.ts', 'src/pdf.ts', 'src/docx.ts']
const providerCarryingModules = ['src/default-formatter.ts']

export default defineConfig({
  entry: [...publicEntries, ...providerCarryingModules],
  fixedExtension: false,
  dts: false,
  target: 'es2022',
  outputOptions: { comments: { jsdoc: false } },
})
