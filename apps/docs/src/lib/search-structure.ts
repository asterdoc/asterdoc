import { remarkStructureDefaultOptions } from 'fumadocs-core/mdx-plugins/remark-structure'
import type { StructureOptions } from 'fumadocs-core/mdx-plugins/remark-structure'

export const searchStructureOptions: StructureOptions = {
  types: [...remarkStructureDefaultOptions.types, 'code'],
}
