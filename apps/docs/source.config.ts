import { defineDocs, defineConfig } from 'fumadocs-mdx/config'
import { pageSchema } from 'fumadocs-core/source/schema'
import lastModified from 'fumadocs-mdx/plugins/last-modified'
import { z } from 'zod'

import { filterMdxComponent, stringifyMdxComponent } from './src/lib/markdown-components'
import { remarkSchemaVersion } from './src/lib/schema-version'
import { DOCS_FILES_WITHOUT_PLATFORM_API, remarkPlatformOnly } from './src/lib/docs-features'
import { searchStructureOptions } from './src/lib/search-structure'

const platformApiDocs = process.env.ASTERDOC_DOCS_PLATFORM_API === 'true'

export const docs = defineDocs({
  dir: 'content/docs',
  docs: {
    files: platformApiDocs ? ['**/*.{md,mdx}'] : [DOCS_FILES_WITHOUT_PLATFORM_API],
    schema: pageSchema.extend({
      ogTitle: z.string().optional(),
      ogDescription: z.string().optional(),
    }),
    postprocess: {
      includeProcessedMarkdown: {
        headingIds: false,
        filterElement: filterMdxComponent,
        stringify: stringifyMdxComponent,
      },
    },
  },
})

export default defineConfig({
  mdxOptions: {
    remarkPlugins: [[remarkPlatformOnly, { enabled: platformApiDocs }], remarkSchemaVersion],
    remarkStructureOptions: searchStructureOptions,
  },
  plugins: [lastModified()],
})
