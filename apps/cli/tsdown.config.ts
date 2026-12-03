import { defineConfig, type Rolldown } from 'tsdown'
import { readFileSync } from 'node:fs'
import { basename, isAbsolute, resolve } from 'node:path'
import { BUILD_INPUTS_FILE, buildInputsFromModules, toolchainInputs } from './build-inputs.ts'

const configInputs: string[] = [
  'package.json',
  'tsdown.config.ts',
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

const recordBuildInputs: Rolldown.Plugin = {
  name: 'record-build-inputs',
  generateBundle() {
    const root = process.cwd()
    const modules = [...this.getModuleIds()].filter((id) => isAbsolute(id))
    this.emitFile({
      type: 'asset',
      fileName: basename(BUILD_INPUTS_FILE),
      source: `${JSON.stringify(buildInputsFromModules(root, modules, configInputs), null, 2)}\n`,
    })
  },
}

export default defineConfig({
  plugins: [recordBuildInputs],
  entry: ['src/index.ts'],
  fixedExtension: false,
  dts: false,
  target: 'es2022',
  nodeProtocol: 'strip',
  outputOptions: { comments: { jsdoc: false } },
  deps: {
    alwaysBundle: [/^@asterdoc\/(schemas|core|render)(\/|$)/, /^zod(\/|$)/],
    onlyBundle: false,
  },
  alias: {
    '@': resolve('../../packages/core/src'),
  },
  define: {
    __VERSION__: JSON.stringify(packageJson.version),
    __RENDERER_VERSIONS__: JSON.stringify(rendererVersions),
    __RENDERER_PEER_VERSIONS__: JSON.stringify(rendererPeerVersions),
  },
})
