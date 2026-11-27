import { DOCS_ORIGIN, handleDiscoveryRequest, withHomepageLinks } from '@asterdoc/agent-discovery'
import { AGENT_SEARCH_PATH } from '@/lib/agent-search'
import { redirectMovedPage } from '@/lib/moved-pages'

export function createDocsEntry(options: {
  platformApi: boolean
  docs: (request: Request) => Promise<Response>
  search: (request: Request) => Promise<Response>
}): (request: Request) => Promise<Response> {
  return async (request) => {
    if (new URL(request.url).pathname === AGENT_SEARCH_PATH) return options.search(request)
    return (
      (options.platformApi ? handleDiscoveryRequest(request, DOCS_ORIGIN) : null) ??
      redirectMovedPage(request) ??
      withHomepageLinks(
        request,
        await options.docs(request),
        { href: '/llms.txt', type: 'text/plain' },
        { apiCatalog: options.platformApi },
      )
    )
  }
}
