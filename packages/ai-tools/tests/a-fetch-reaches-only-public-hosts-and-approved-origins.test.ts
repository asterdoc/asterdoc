import { describe, expect, it, vi } from 'vitest'
import { safeFetch, validateFetchUrl } from '../src/registry-client'

describe('A URL that names a host that is not public', () => {
  it.each([
    'localhost',
    'localhost.',
    'localhost..',
    'LOCALHOST',
    'app.localhost',
    'app.localhost.',
    'localhost.localdomain',
    'printer.local',
    'db.internal.',
    'router.home.arpa',
    'intranet',
    'metadata',
    'nas.lan',
    'wiki.corp',
    'kubernetes.default.svc',
    'metadata.google',
    'metadata.google.internal',
    '127.0.0.1',
    '127.0.0.1.',
    '2130706433',
    '0x7f.1',
    '0.0.0.0',
    '10.0.0.1',
    '100.64.0.1',
    '100.127.255.255',
    '169.254.169.254',
    '172.16.0.1',
    '172.31.255.255',
    '192.0.0.1',
    '192.0.2.1',
    '192.88.99.1',
    '192.168.1.1',
    '198.19.0.1',
    '198.51.100.1',
    '203.0.113.1',
    '224.0.0.1',
    '255.255.255.255',
    '[::]',
    '[::1]',
    '[::127.0.0.1]',
    '[::a9fe:a9fe]',
    '[::ffff:10.0.0.1]',
    '[64:ff9b::10.0.0.1]',
    '[64:ff9b:1::1]',
    '[100::1]',
    '[2001::1]',
    '[2001:db8::1]',
    '[2002:7f00:1::]',
    '[3fff::1]',
    '[fc00::1]',
    '[fd12::1]',
    '[fe80::1]',
    '[fec0::1]',
    '[ff02::1]',
  ])('%s is refused, and is allowed in local development', (host) => {
    expect(() => validateFetchUrl(`https://${host}/r.json`)).toThrow(/private\/internal hosts/)
    expect(() => validateFetchUrl(`http://${host}/r.json`, { allowLocalDevelopment: true })).not.toThrow()
  })
})

describe('A URL that names a public host', () => {
  it.each([
    'registry.example.com',
    'registry.example.com.',
    'localhost.example.com',
    'mylocalhost.com',
    'internal.example.com',
    '8.8.8.8',
    '100.63.255.255',
    '100.128.0.1',
    '172.15.0.1',
    '172.32.0.1',
    '192.0.1.1',
    '198.17.0.1',
    '223.255.255.255',
    '[2001:4860:4860::8888]',
    '[2606:4700::1111]',
    '[2a00:1450::1]',
  ])('%s is allowed over https only', (host) => {
    expect(() => validateFetchUrl(`https://${host}/r.json`)).not.toThrow()
    expect(() => validateFetchUrl(`http://${host}/r.json`, { allowLocalDevelopment: true })).toThrow(/Only HTTPS/)
  })
})

describe('approvedOrigins', () => {
  const url = 'https://registry.example.com/r.json'

  it('allows every public origin when it is not set', () => {
    expect(() => validateFetchUrl(url)).not.toThrow()
  })

  it('allows only the origins it lists', () => {
    expect(() => validateFetchUrl(url, { approvedOrigins: ['https://registry.example.com'] })).not.toThrow()
    expect(() => validateFetchUrl(url, { approvedOrigins: ['https://other.example.com'] })).toThrow(/not approved/)
  })

  it('allows no origin when it is empty', async () => {
    const fetcher = vi.fn()
    await expect(safeFetch(url, 10, fetcher, { approvedOrigins: [] })).rejects.toThrow(/not approved/)
    expect(fetcher).not.toHaveBeenCalled()
  })
})

it('A redirect to a host that is not public is refused', async () => {
  const fetcher = vi.fn(async () => new Response(null, { status: 302, headers: { location: 'https://localhost./x' } }))
  await expect(safeFetch('https://registry.example.com/r.json', 10, fetcher)).rejects.toThrow(/private\/internal hosts/)
  expect(fetcher).toHaveBeenCalledTimes(1)
})
