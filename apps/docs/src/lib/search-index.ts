import { createFromSource } from 'fumadocs-core/search/server'
import { source } from '@/lib/source'

export const searchServer = createFromSource(source, {
  language: 'english',
})
