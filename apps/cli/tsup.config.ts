import { defineConfig, type Options } from 'tsup'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { BUILD_INPUTS_FILE, buildInputsFromMetafile, toolchainInputs } from './build-inputs'

const configInputs: string[] = [
  'package.json',
  'tsup.config.ts',
  'build-inputs.ts',
  'src/utils/tsconfig.ts',
  ...toolchainInputs(process.cwd()),
]
const readJson = (file: string) => {
  configInputs.push(file)
  return JSON.parse(readFileSync(resolve(file), 'utf-8'))
}

const packageJson = readJson('./package.json')

const rendererVersions = {
  '@asterdoc/react': readJson('../../packages/react/package.json').version,
  '@asterdoc/react-pdf': readJson('../../packages/react-pdf/package.json').version,
}
const rendererPeerVersions = {
  '@asterdoc/react': {
    react: readJson('../../packages/react/node_modules/react/package.json').version,
    'react-dom': readJson('../../packages/react/node_modules/react-dom/package.json').version,
  },
  '@asterdoc/react-pdf': {
    react: readJson('../../packages/react-pdf/node_modules/react/package.json').version,
    'react-dom': readJson('../../packages/react-pdf/node_modules/react-dom/package.json').version,
  },
}

const recordBuildInputs: NonNullable<Options['esbuildPlugins']>[number] = {
  name: 'record-build-inputs',
  setup(build) {
    build.initialOptions.metafile = true
    build.onEnd((result) => {
      if (!result.metafile) return
      const root = process.cwd()
      const file = resolve(root, BUILD_INPUTS_FILE)
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(
        file,
        `${JSON.stringify(buildInputsFromMetafile(root, Object.keys(result.metafile.inputs), configInputs), null, 2)}\n`,
      )
    })
  },
}

export default defineConfig({
  esbuildPlugins: [recordBuildInputs],
  entry: ['src/index.ts'],
  format: ['esm'],
  splitting: true,
  dts: false,
  clean: true,
  // Bundle JSON files from dependencies
  loader: {
    '.json': 'json',
  },
  // Don't externalize workspace packages that need to be bundled
  noExternal: ['@asterdoc/schemas', '@asterdoc/core', '@asterdoc/render', 'zod'],
  // Deps that must remain external (CJS or Node-provided).
  external: ['fast-glob', 'safe-regex'],
  // Resolve @/* path alias used internally by @asterdoc/core
  esbuildOptions(options) {
    options.alias = {
      '@': resolve('../../packages/core/src'),
    }
  },
  // Inject constants at build time
  define: {
    __VERSION__: JSON.stringify(packageJson.version),
    __RENDERER_VERSIONS__: JSON.stringify(rendererVersions),
    __RENDERER_PEER_VERSIONS__: JSON.stringify(rendererPeerVersions),
  },
})
