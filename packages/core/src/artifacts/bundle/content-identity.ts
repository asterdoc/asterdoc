import { parseArtifactCoordinate } from '@asterdoc/schemas'
import type { BundleContentItem } from '@asterdoc/types'

export interface ArtifactIdentity {
  name?: string
  edition?: { key: string }
  version?: string
}

function declaredIdentity(item: BundleContentItem): { name?: string; edition?: string; version?: string } | undefined {
  if (item.type === 'inline') {
    const { name, edition, version } = item.artifact
    return { name, edition: edition?.key, version }
  }
  if (item.type !== 'registry') return undefined
  return { name: parseArtifactCoordinate(item.slug)?.name, edition: item.edition, version: item.version }
}

export function contentIdentityProblem(
  item: BundleContentItem,
  supplied: ArtifactIdentity | undefined,
): string | undefined {
  const wanted = declaredIdentity(item)
  if (!wanted?.name) return undefined
  if (supplied?.name !== wanted.name) {
    return `is the artifact "${supplied?.name ?? 'unnamed'}" but the bundle declares "${wanted.name}"`
  }
  if (wanted.edition !== undefined && supplied.edition?.key !== wanted.edition) {
    return `is "${wanted.name}" edition ${supplied.edition?.key ?? 'unstated'} but the bundle declares edition ${wanted.edition}`
  }
  if (wanted.version !== undefined && supplied.version !== wanted.version) {
    return `is "${wanted.name}" version ${supplied.version ?? 'unstated'} but the bundle declares version ${wanted.version}`
  }
  return undefined
}
