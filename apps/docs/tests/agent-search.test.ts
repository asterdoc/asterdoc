import { structure } from 'fumadocs-core/mdx-plugins/remark-structure'
import { describe, expect, test } from 'vitest'

import docsConfig from '../source.config'
import { AGENT_SEARCH_ENDPOINT, type SearchHit, agentSearchMarkdown, createAgentSearch } from '@/lib/agent-search'
import { createDocsEntry } from '@/lib/docs-entry'
import { llmsIndex } from '@/lib/llms-index'
import { searchStructureOptions } from '@/lib/search-structure'

const HITS: SearchHit[] = [
  { url: '/sdk/artifacts/form', type: 'page', content: 'Form', breadcrumbs: ['Docs', 'SDK', 'Artifacts'] },
  {
    url: '/sdk/artifacts/form#extracting-data-from-a-filled-pdf',
    type: 'heading',
    content: 'Extracting data from a <mark>fill</mark>ed <mark>PDF</mark>',
  },
  { url: '/sdk/artifacts/form#fill-state', type: 'text', content: 'Progressive <mark>fill</mark>ing of a form' },
  { url: '/guides/pdf', type: 'page', content: 'PDF guide' },
]

function request(query: string | null, init: RequestInit & { ip?: string } = {}): Request {
  const url = new URL('https://docs.asterdoc.com/.well-known/search')
  if (query !== null) url.searchParams.set('q', query)
  return new Request(url, { ...init, headers: init.ip ? { 'cf-connecting-ip': init.ip } : {} })
}

describe('agent search results', () => {
  test('groups hits by page, best first, with absolute Markdown and section links and no highlight tags', () => {
    const markdown = agentSearchMarkdown('fill pdf', HITS)
    expect(markdown).toContain('# Asterdoc docs search: fill pdf')
    expect(markdown).toContain('2 best pages, best first.')
    expect(markdown.indexOf('## 1. Form')).toBeLessThan(markdown.indexOf('## 2. PDF guide'))
    expect(markdown).toContain('Markdown: https://docs.asterdoc.com/sdk/artifacts/form.md')
    expect(markdown).toContain('Section: Docs > SDK > Artifacts')
    expect(markdown).toContain('### Extracting data from a filled PDF')
    expect(markdown).toContain('Link: https://docs.asterdoc.com/sdk/artifacts/form/#extracting-data-from-a-filled-pdf')
    expect(markdown).toContain('Progressive filling of a form')
    expect(markdown).not.toContain('<mark>')
  })

  test('keeps at most eight pages and three passages a page', () => {
    const many: SearchHit[] = Array.from({ length: 12 }, (_, page) => [
      { url: `/p${page}`, type: 'page' as const, content: `Page ${page}` },
      ...Array.from({ length: 5 }, (_, n) => ({ url: `/p${page}#s${n}`, type: 'text' as const, content: `text ${n}` })),
    ]).flat()
    const markdown = agentSearchMarkdown('text', many)
    expect(markdown).toContain('## 8. Page 7')
    expect(markdown).not.toContain('Page 8')
    expect(markdown.split('\n').filter((line) => line.startsWith('Link: https://docs.asterdoc.com/p0/'))).toHaveLength(
      3,
    )
  })

  test('clips a long passage and closes a code fence it cuts open', () => {
    const code = `\`\`\`ts\n${'const value = 1\n'.repeat(100)}\`\`\``
    const markdown = agentSearchMarkdown('value', [
      { url: '/p', type: 'page', content: 'P' },
      { url: '/p#code', type: 'text', content: code },
    ])
    expect(markdown).toContain('…\n```')
    expect((markdown.match(/^```/gm) ?? []).length % 2).toBe(0)
  })

  test('says when nothing matches and points at the page index', () => {
    const markdown = agentSearchMarkdown('zzz', [])
    expect(markdown).toContain('No page matches.')
    expect(markdown).toContain('https://docs.asterdoc.com/llms.txt')
  })
})

describe('agent search endpoint', () => {
  const search = createAgentSearch({ search: async () => HITS })

  test('answers a GET with Markdown that any origin can read', async () => {
    const response = await search(request('fill pdf'))
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/markdown')
    expect(response.headers.get('access-control-allow-origin')).toBe('*')
    expect(await response.text()).toContain('## 1. Form')
  })

  test('passes the trimmed query to the index', async () => {
    const queries: string[] = []
    await createAgentSearch({ search: async (query) => (queries.push(query), []) })(request('  fill \n pdf '))
    expect(queries).toEqual(['fill pdf'])
  })

  test('answers a HEAD with no body', async () => {
    const response = await search(request('fill', { method: 'HEAD' }))
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('')
  })

  test('rejects a missing, empty or too-long query with the usage', async () => {
    for (const query of [null, '   ', 'x'.repeat(201)]) {
      const response = await search(request(query))
      expect(response.status, String(query)).toBe(400)
      expect(await response.text()).toContain(`Usage: GET ${AGENT_SEARCH_ENDPOINT}`)
    }
  })

  test('rejects a method other than GET or HEAD', async () => {
    const response = await search(request('fill', { method: 'POST' }))
    expect(response.status).toBe(405)
    expect(response.headers.get('allow')).toBe('GET, HEAD')
  })

  test('limits each client address and never searches once the limit is hit', async () => {
    const keys: string[] = []
    let searched = 0
    const limited = createAgentSearch({
      search: async () => (searched++, HITS),
      limiter: { limit: async ({ key }) => (keys.push(key), { success: keys.length < 2 }) },
    })
    expect((await limited(request('fill', { ip: '203.0.113.7' }))).status).toBe(200)
    const blocked = await limited(request('fill', { ip: '203.0.113.7' }))
    expect(blocked.status).toBe(429)
    expect(blocked.headers.get('retry-after')).toBe('60')
    expect(keys).toEqual(['203.0.113.7', '203.0.113.7'])
    expect(searched).toBe(1)
  })
})

describe('search index content', () => {
  const page = '## Fit\n\nCheck the fit.\n\n```ts\nconst result = checkPdfBindingFit(binding)\n```\n'

  test('indexes fenced code blocks, which the Fumadocs defaults leave out', () => {
    const content = (options?: Parameters<typeof structure>[2]) =>
      structure(page, [], options)
        .contents.map((entry) => entry.content)
        .join('\n')
    expect(content(searchStructureOptions)).toContain('checkPdfBindingFit')
    expect(content()).not.toContain('checkPdfBindingFit')
  })

  test('the docs build uses these index options', () => {
    expect(docsConfig.mdxOptions).toMatchObject({ remarkStructureOptions: searchStructureOptions })
  })
})

describe('agent search discovery', () => {
  test('the docs entry sends the search path to the search handler and other paths to the docs', async () => {
    const entry = createDocsEntry({
      platformApi: false,
      docs: async () => new Response('docs'),
      search: async () => new Response('search'),
    })
    expect(await (await entry(request('fill'))).text()).toBe('search')
    expect(await (await entry(new Request('https://docs.asterdoc.com/concepts'))).text()).toBe('docs')
  })

  test('llms.txt lists the search endpoint', () => {
    expect(llmsIndex([], false)).toContain(`- [Docs search](${AGENT_SEARCH_ENDPOINT})`)
  })
})
