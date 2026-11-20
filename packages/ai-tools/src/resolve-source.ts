import type { AsterdocToolsConfig } from './config'
import { SourceSchema, type SourceInput } from './contracts'
import {
  fetchPolicyFromConfig,
  fetchRegistryArtifact,
  MAX_ITEM_SIZE,
  registryUrlFromConfig,
  safeFetch,
} from './registry-client'

export interface ResolvedSource {
  /** The artifact upgraded in memory to the current schema version. */
  artifact: Record<string, unknown>
  /** The artifact as given or served, at the schema version it declares. */
  stored: Record<string, unknown>
  base_url?: string
  artifact_url?: string
}

class MissingRegistryUrlError extends Error {
  readonly code = 'missing_registry_url'
}

function requireRegistryUrl(input: string | undefined, config?: AsterdocToolsConfig): string {
  const registryUrl = registryUrlFromConfig(input, config)
  if (!registryUrl) throw new MissingRegistryUrlError('registry_url is required, or configure defaultRegistryUrl.')
  return registryUrl
}

function artifactBaseUrl(artifactUrl: string): string {
  const url = new URL(artifactUrl)
  url.pathname = url.pathname.slice(0, url.pathname.lastIndexOf('/') + 1)
  url.search = ''
  url.hash = ''
  return url.toString().replace(/\/$/, '')
}

/**
 * Resolve the artifact a tool works on, under the rules every loading surface
 * applies. An artifact read from a URL or a registry is a file, so it must
 * carry `$schema`. An inline artifact is an object, as with `load` of an object:
 * it may omit `$schema`. An earlier version is upgraded in memory: tools read
 * `artifact`, and `stored` keeps the artifact as given. A version newer than
 * this SDK knows, or one that cannot be upgraded, is refused.
 */
export async function resolveSource(
  input: SourceInput | Record<string, unknown>,
  config?: AsterdocToolsConfig,
): Promise<ResolvedSource> {
  const resolved = await resolveUncheckedSource(input, config)
  const { upgradeArtifact } = await import('@asterdoc/core')
  const { artifact } = upgradeArtifact(resolved.artifact, { required: resolved.artifact_url !== undefined })
  return { ...resolved, artifact, stored: resolved.artifact }
}

async function resolveUncheckedSource(
  input: SourceInput | Record<string, unknown>,
  config?: AsterdocToolsConfig,
): Promise<Omit<ResolvedSource, 'stored'>> {
  const source = SourceSchema.parse(input)
  if (source.source === 'artifact') {
    return { artifact: source.artifact, base_url: source.base_url }
  }

  if (source.source === 'url') {
    const response = await safeFetch(source.url, MAX_ITEM_SIZE, config?.fetch, fetchPolicyFromConfig(config))
    const artifact = await response.json()
    if (!artifact || typeof artifact !== 'object' || Array.isArray(artifact)) {
      throw new Error('Artifact URL must return a JSON object')
    }
    const finalArtifactUrl = response.url || source.url
    return {
      artifact: artifact as Record<string, unknown>,
      base_url: artifactBaseUrl(finalArtifactUrl),
      artifact_url: finalArtifactUrl,
    }
  }

  const registryUrl = requireRegistryUrl(source.registry_url, config)
  const fetched = await fetchRegistryArtifact(
    registryUrl,
    { name: source.artifact_name, edition: source.edition, version: source.version },
    config?.fetch,
    config,
  )
  return { artifact: fetched.artifact, base_url: fetched.baseUrl, artifact_url: fetched.artifactUrl }
}
