import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

export const REACT_PROJECT_PACKAGES = [
  '@asterdoc/components',
  '@asterdoc/react',
  '@asterdoc/react-pdf',
  'react',
  'react-dom',
]

export interface ProjectOptions {
  loader?: boolean
  without?: string
  tsconfig?: boolean
}

export async function linkPackage(name: string, intoNodeModules: string): Promise<void> {
  const target = path.join(intoNodeModules, name)
  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.symlink(await fs.realpath(path.join(packageRoot, 'node_modules', name)), target, 'dir')
}

export async function writeReactProject(dir: string, options: ProjectOptions = {}): Promise<void> {
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({ name: 'asterdoc-test-project', type: 'module' }))
  if (options.tsconfig ?? true)
    await fs.writeFile(path.join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions: { jsx: 'react-jsx' } }))
  const nodeModules = path.join(dir, 'node_modules')
  for (const name of REACT_PROJECT_PACKAGES) {
    if (name !== options.without) await linkPackage(name, nodeModules)
  }
  if (options.loader ?? true) await linkPackage('tsx', nodeModules)
}

export async function createReactProject(prefix: string, options: ProjectOptions = {}): Promise<string> {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), `asterdoc-${prefix}-`)))
  await writeReactProject(dir, options)
  return dir
}
