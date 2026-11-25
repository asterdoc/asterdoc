import { join } from 'node:path'
import { resolveToSource } from '@asterdoc/vitest-config/resolve-to-source'

resolveToSource({ '@asterdoc/react': join(import.meta.dirname, '../../src/index.ts') })
