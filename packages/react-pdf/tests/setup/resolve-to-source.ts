import { join } from 'node:path'
import { resolveToSource } from '@asterdoc/vitest-config/resolve-to-source'

const src = join(import.meta.dirname, '../../src')

resolveToSource({
  '@asterdoc/react-pdf': join(src, 'index.ts'),
  '@asterdoc/react-pdf/check': join(src, 'check.ts'),
  '@asterdoc/react-pdf/chromium': join(src, 'chromium.ts'),
})
