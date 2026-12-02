import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { docsFilesWithoutPlatformApi, filterDocsFiles, PLATFORM_API_PAGES } from '@/lib/docs-features'

const CONTENT_DIR = path.resolve(__dirname, '../content/docs')

function contentPages(): string[] {
  return readdirSync(CONTENT_DIR, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.mdx'))
    .map((file) => file.split(path.sep).join('/'))
}

const files = [
  {
    type: 'page',
    path: 'guides/sealing-and-conversion.mdx',
    data: { title: 'Sealing' },
  },
  {
    type: 'page',
    path: 'guides/hosted-sealing-and-conversion.mdx',
    data: { title: 'Hosted Sealing & Conversion' },
  },
  {
    type: 'page',
    path: 'guides/platform-access.mdx',
    data: { title: 'Platform Access' },
  },
  {
    type: 'page',
    path: 'guides/registry-versions.mdx',
    data: { title: 'Registry Versions' },
  },
  {
    type: 'meta',
    path: 'guides/meta.json',
    data: {
      pages: ['sealing-and-conversion', 'hosted-sealing-and-conversion', 'platform-access', 'registry-versions'],
    },
  },
]

describe('docs feature flags', () => {
  test('excludes platform API pages and navigation when disabled', () => {
    const filtered = filterDocsFiles(files, false)

    for (const page of PLATFORM_API_PAGES) {
      expect(filtered.map((file) => file.path)).not.toContain(page)
    }
    expect(filtered.find((file) => file.type === 'meta')?.data).toEqual({
      pages: ['sealing-and-conversion'],
    })
  })

  test('includes platform API pages and navigation when enabled', () => {
    expect(filterDocsFiles(files, true)).toEqual(files)
  })
})

describe('gated-off content glob', () => {
  test('excludes every platform API page and keeps every other page', () => {
    const glob = docsFilesWithoutPlatformApi(contentPages())
    for (const page of PLATFORM_API_PAGES) {
      expect(contentPages()).toContain(page)
      expect(path.matchesGlob(page, glob), page).toBe(false)
    }
    const ungated = contentPages().filter(
      (file) => !PLATFORM_API_PAGES.includes(file as (typeof PLATFORM_API_PAGES)[number]),
    )
    expect(ungated).toContain('guides/sealing-and-conversion.mdx')
    for (const page of ungated) {
      expect(path.matchesGlob(page, glob), page).toBe(true)
    }
  })

  test('uses only syntax the Vite glob matcher understands', () => {
    expect(docsFilesWithoutPlatformApi(contentPages())).not.toMatch(/[!@+?*]\(/)
  })

  test('is the glob source.config.ts compiles when the pages are gated off', () => {
    const config = readFileSync(path.resolve(__dirname, '../source.config.ts'), 'utf8')
    expect(config).toMatch(/:\s*\[docsFilesWithoutPlatformApi\(/)
  })
})

test('robots.txt contains only valid directives and comments', () => {
  const robots = readFileSync(path.resolve(__dirname, '../public/robots.txt'), 'utf8')
  for (const line of robots.split('\n')) {
    if (line.trim() === '') continue
    expect(line).toMatch(/^(?:#|[A-Za-z-]+:\s*\S)/)
  }
})
