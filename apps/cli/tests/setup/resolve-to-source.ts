import { join } from 'node:path'
import { resolveToSource } from '@asterdoc/vitest-config/resolve-to-source'

resolveToSource({ '@asterdoc/core': join(import.meta.dirname, '../../../../packages/core/src/index.ts') })
