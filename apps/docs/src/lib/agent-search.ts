import { DOCS_ORIGIN } from '@asterdoc/agent-discovery'
import { canonicalDocsUrl, canonicalMarkdownUrl } from '@/lib/canonical-url'

export const AGENT_SEARCH_PATH = '/.well-known/search'
export const AGENT_SEARCH_ENDPOINT = `${DOCS_ORIGIN}${AGENT_SEARCH_PATH}?q={query}`
export const AGENT_SEARCH_INSTRUCTIONS =
  'Search the Asterdoc docs with a few keywords instead of crawling pages. The endpoint returns Markdown passages with links; open a page link for the full page as Markdown.'

const MAX_QUERY_LENGTH = 200
const MAX_PAGES = 8
const MAX_PASSAGES_PER_PAGE = 3
const MAX_PASSAGE_LENGTH = 600

export interface SearchHit {
  url: string
  type: 'page' | 'heading' | 'text'
  content: string
  breadcrumbs?: string[]
}

export interface SearchLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>
}

export interface AgentSearchOptions {
  search(query: string): Promise<SearchHit[]>
  limiter?: SearchLimiter
}

interface PageResult {
  url: string
  title: string
  breadcrumbs: string[]
  passages: { url: string; heading: boolean; content: string }[]
}

function plain(content: string): string {
  return content.replace(/<\/?mark>/g, '').trim()
}

function clip(content: string): string {
  if (content.length <= MAX_PASSAGE_LENGTH) return content
  const cut = content.slice(0, MAX_PASSAGE_LENGTH)
  const fenced = (cut.match(/^```/gm) ?? []).length % 2 === 1
  return `${cut.trimEnd()}…${fenced ? '\n```' : ''}`
}

function sectionUrl(url: string): string {
  const [path = '/', hash] = url.split('#')
  return hash ? `${canonicalDocsUrl(path)}#${hash}` : canonicalDocsUrl(path)
}

function groupByPage(hits: SearchHit[]): PageResult[] {
  const pages = new Map<string, PageResult>()
  for (const hit of hits) {
    const path = hit.url.split('#')[0] ?? hit.url
    let page = pages.get(path)
    if (!page) {
      if (pages.size === MAX_PAGES) continue
      page = { url: path, title: hit.type === 'page' ? plain(hit.content) : path, breadcrumbs: [], passages: [] }
      pages.set(path, page)
    }
    if (hit.type === 'page') {
      page.title = plain(hit.content)
      page.breadcrumbs = (hit.breadcrumbs ?? []).map(plain)
    } else if (page.passages.length < MAX_PASSAGES_PER_PAGE) {
      page.passages.push({
        url: sectionUrl(hit.url),
        heading: hit.type === 'heading',
        content: clip(plain(hit.content)),
      })
    }
  }
  return [...pages.values()]
}

export function agentSearchMarkdown(query: string, hits: SearchHit[]): string {
  const pages = groupByPage(hits)
  const lines = [`# Asterdoc docs search: ${query}`, '']
  if (pages.length === 0) {
    lines.push('No page matches. Try fewer or different keywords.', '', `All pages: ${DOCS_ORIGIN}/llms.txt`)
    return `${lines.join('\n')}\n`
  }
  lines.push(
    `${pages.length} best ${pages.length === 1 ? 'page' : 'pages'}, best first. Open a Markdown link for the full page.`,
  )
  pages.forEach((page, index) => {
    lines.push('', `## ${index + 1}. ${page.title}`, '', `Markdown: ${canonicalMarkdownUrl(page.url)}`)
    if (page.breadcrumbs.length > 0) lines.push(`Section: ${page.breadcrumbs.join(' > ')}`)
    for (const passage of page.passages) {
      lines.push('', passage.heading ? `### ${passage.content}` : passage.content, '', `Link: ${passage.url}`)
    }
  })
  return `${lines.join('\n')}\n`
}

function markdown(request: Request, content: string, status: number, headers: Record<string, string> = {}): Response {
  return new Response(request.method === 'HEAD' ? null : content, {
    status,
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      ...headers,
    },
  })
}

function usage(request: Request, problem: string): Response {
  return markdown(request, `# Bad request\n\n${problem}\n\nUsage: GET ${AGENT_SEARCH_ENDPOINT}\n`, 400, {
    'Cache-Control': 'no-store',
  })
}

export function createAgentSearch(options: AgentSearchOptions): (request: Request) => Promise<Response> {
  return async (request) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return markdown(request, '# Method not allowed\n\nUse GET.\n', 405, {
        Allow: 'GET, HEAD',
        'Cache-Control': 'no-store',
      })
    }
    const query = (new URL(request.url).searchParams.get('q') ?? '').replace(/\s+/g, ' ').trim()
    if (!query) return usage(request, 'Give the search words in the `q` query parameter.')
    if (query.length > MAX_QUERY_LENGTH)
      return usage(request, `Keep the query to ${MAX_QUERY_LENGTH} characters or fewer.`)

    if (options.limiter) {
      const key = request.headers.get('cf-connecting-ip') ?? 'unknown'
      const { success } = await options.limiter.limit({ key })
      if (!success) {
        return markdown(request, '# Too many requests\n\nWait a minute, then search again.\n', 429, {
          'Retry-After': '60',
          'Cache-Control': 'no-store',
        })
      }
    }

    return markdown(request, agentSearchMarkdown(query, await options.search(query)), 200, {
      'Cache-Control': 'public, max-age=300',
    })
  }
}
