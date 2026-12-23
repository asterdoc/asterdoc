export interface AsterdocToolsConfig {
  /** Default registry URL (e.g. 'https://registry.acme.com') */
  defaultRegistryUrl?: string
  /** Custom fetch implementation (for auth headers, test mocks, etc.) */
  fetch?: typeof globalThis.fetch
  /** Opt into loopback and other local-development addresses. */
  allowLocalDevelopment?: boolean
  /** Origin allowlist applied to every registry, artifact, instruction, and layer request. An empty list allows none; leave it out to allow every public origin. */
  approvedOrigins?: readonly string[]
  /** Maximum number of validated redirects followed for one request. */
  maxRedirects?: number
  /** Shared request context. Create one per request or tool turn. */
  context?: import('./context').ToolExecutionContext
  /** Abort all work associated with this tool call. */
  signal?: AbortSignal
  /** Maximum content bytes exposed to the model; application results stay complete. */
  maxOutputBytes?: number
}
