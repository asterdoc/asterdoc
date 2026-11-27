import { HeadContent, Outlet, Scripts, createRootRoute } from '@tanstack/react-router'
import { RootProvider } from 'fumadocs-ui/provider/tanstack'

import appCss from '../styles.css?url'
import { AGENT_SEARCH_ENDPOINT, AGENT_SEARCH_INSTRUCTIONS } from '@/lib/agent-search'
import { WEB_ANALYTICS_BEACON } from '@/lib/web-analytics'

const meta = () => ({
  meta: [
    {
      charSet: 'utf-8',
    },
    {
      name: 'viewport',
      content: 'width=device-width, initial-scale=1',
    },
    {
      title: 'Asterdoc',
    },
    {
      name: 'description',
      content: 'Documents as code for developers and AI agents',
    },
    // Open Graph
    {
      property: 'og:type',
      content: 'website',
    },
    {
      property: 'og:title',
      content: 'Asterdoc Documentation',
    },
    {
      property: 'og:description',
      content: 'Documents as code for developers and AI agents',
    },
    {
      property: 'og:image',
      content: 'https://assets.asterdoc.com/asterdoc-og-docs.png',
    },
    {
      property: 'og:url',
      content: 'https://docs.asterdoc.com',
    },
    // Twitter
    {
      name: 'twitter:card',
      content: 'summary_large_image',
    },
    {
      name: 'twitter:title',
      content: 'Asterdoc Documentation',
    },
    {
      name: 'twitter:description',
      content: 'Documents as code for developers and AI agents',
    },
    {
      name: 'twitter:image',
      content: 'https://assets.asterdoc.com/asterdoc-og-docs.png',
    },
    { name: 'agent:instructions', content: AGENT_SEARCH_INSTRUCTIONS },
    { name: 'agent:endpoint', content: AGENT_SEARCH_ENDPOINT },
    { name: 'agent:method', content: 'GET' },
    { name: 'agent:documentation', content: 'https://docs.asterdoc.com/llms.txt' },
  ],
  links: [
    {
      rel: 'stylesheet',
      href: appCss,
    },
    {
      rel: 'icon',
      href: '/favicon.ico',
      sizes: '64x64',
    },
    {
      rel: 'icon',
      href: '/favicon.svg',
      type: 'image/svg+xml',
    },
  ],
})

export const Route = createRootRoute({
  head: meta,
  component: RootDocument,
})

import { TanstackProvider } from 'fumadocs-core/framework/tanstack'

function RootDocument() {
  return (
    <html lang="en" suppressHydrationWarning>
      <HeadContent />
      <body className="flex flex-col min-h-screen">
        <TanstackProvider>
          <RootProvider>
            <Outlet />
          </RootProvider>
        </TanstackProvider>
        <Scripts />
        {__WEB_ANALYTICS__ && (
          <script defer src={WEB_ANALYTICS_BEACON.src} data-cf-beacon={WEB_ANALYTICS_BEACON.beacon} />
        )}
      </body>
    </html>
  )
}
