import { join } from 'node:path'
import { resolveToSource } from '@asterdoc/test-config/resolve-to-source'

resolveToSource({ '@asterdoc/react': join(import.meta.dirname, '../../src/index.ts') })
