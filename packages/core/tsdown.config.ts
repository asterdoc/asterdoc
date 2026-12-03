import { readFileSync } from 'node:fs'
import { defineConfig } from 'tsdown'

const packageJson = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }

export default defineConfig({
  entry: ['src/index.ts', 'src/compose.ts'],
  fixedExtension: false,
  dts: false,
  target: 'es2022',
  outputOptions: { comments: { jsdoc: false } },
  define: {
    __ASTERDOC_CORE_VERSION__: JSON.stringify(packageJson.version),
  },
})
