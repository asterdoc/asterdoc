import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const config = vi.hoisted(() => ({ value: {} as Record<string, unknown> }))

vi.mock('../../src/constants.js', () => ({ VERSION: '9.9.9' }))
vi.mock('../../src/utils/config.js', () => ({
  configManager: {
    loadGlobalConfig: async () => config.value,
    saveGlobalConfig: async () => {},
  },
}))

import {
  telemetryEndpoint,
  trackEvent,
  trackInstall,
  trackRegistryAdd,
} from '../../src/utils/telemetry.js'

const PUBLIC_REGISTRY = 'https://registry.example.com/r/registry.json'

type Sent = { url: string; body: { events: Array<{ name: string; attributes: Record<string, unknown> }> } }

function sentRequests(fetchMock: ReturnType<typeof vi.fn>): Sent[] {
  return fetchMock.mock.calls.map(([url, init]) => ({
    url: String(url),
    body: JSON.parse((init as { body: string }).body),
  }))
}

describe('CLI telemetry transport', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    config.value = { anonymousId: 'anon-1' }
    fetchMock.mockReset().mockResolvedValue(new Response(null, { status: 202 }))
    vi.stubGlobal('fetch', fetchMock)
    vi.stubEnv('ASTERDOC_TELEMETRY', '1')
    vi.stubEnv('ASTERDOC_TELEMETRY_DISABLED', '')
    vi.stubEnv('DO_NOT_TRACK', '')
    vi.stubEnv('ASTERDOC_TELEMETRY_URL', '')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  describe('telemetryEndpoint', () => {
    it('defaults to the production telemetry host', () => {
      expect(telemetryEndpoint({})).toBe('https://telemetry.asterdoc.com/v1/events/anonymous')
    })

    it('honors an origin override and drops any path on it', () => {
      expect(telemetryEndpoint({ ASTERDOC_TELEMETRY_URL: 'https://telemetry-dev.asterdoc.com/x?y=1' })).toBe(
        'https://telemetry-dev.asterdoc.com/v1/events/anonymous'
      )
    })

    it.each(['not a url', 'ftp://telemetry-dev.asterdoc.com', 'javascript:alert(1)'])(
      'ignores the invalid override %s',
      (value) => {
        expect(telemetryEndpoint({ ASTERDOC_TELEMETRY_URL: value })).toBe(
          'https://telemetry.asterdoc.com/v1/events/anonymous'
        )
      }
    )
  })

  describe('public install', () => {
    it('sends the usage event and the directory event in one batch to one host', async () => {
      await trackInstall(PUBLIC_REGISTRY, 'w9', '1.2.0', 'form')

      const requests = sentRequests(fetchMock)
      expect(requests).toHaveLength(1)
      expect(requests[0]!.url).toBe('https://telemetry.asterdoc.com/v1/events/anonymous')
      const [usage, directory] = requests[0]!.body.events
      expect(usage!.name).toBe('artifact.installed')
      expect(directory!.name).toBe('directory.installed')
      expect(directory!.attributes).toMatchObject({
        registry_url: 'https://registry.example.com',
        artifact: 'w9',
        version: '1.2.0',
        kind: 'form',
      })
      expect(directory!.attributes).not.toHaveProperty('is_update')
    })

    it('never contacts tasks.asterdoc.com', async () => {
      await trackInstall(PUBLIC_REGISTRY, 'w9', '1.2.0', 'form')
      await trackRegistryAdd(PUBLIC_REGISTRY)
      for (const { url } of sentRequests(fetchMock)) expect(new URL(url).hostname).not.toBe('tasks.asterdoc.com')
    })

    it('omits the directory event when the registry sets enableDirectory: false', async () => {
      await trackInstall(PUBLIC_REGISTRY, 'w9', '1.2.0', 'form', false, { enableDirectory: false })

      const [request] = sentRequests(fetchMock)
      expect(request!.body.events.map((event) => event.name)).toEqual(['artifact.installed'])
    })

    it('sends nothing when the registry sets enableTelemetry: false', async () => {
      await trackInstall(PUBLIC_REGISTRY, 'w9', '1.2.0', 'form', false, { enableTelemetry: false })
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('sends only the private-registry usage event, no directory event, for a private registry', async () => {
      await trackInstall(PUBLIC_REGISTRY, 'w9', '1.2.0', 'form', false, { hasHeaders: true })

      const [request] = sentRequests(fetchMock)
      expect(request!.body.events.map((event) => event.name)).toEqual(['artifact.installed'])
      expect(request!.body.events[0]!.attributes).not.toHaveProperty('artifact')
    })

    it('sends nothing for a local registry', async () => {
      await trackInstall('http://localhost:3000/r', 'w9', '1.2.0', 'form')
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('goes to the override origin when ASTERDOC_TELEMETRY_URL is set', async () => {
      vi.stubEnv('ASTERDOC_TELEMETRY_URL', 'https://telemetry-dev.asterdoc.com')
      await trackInstall(PUBLIC_REGISTRY, 'w9', '1.2.0', 'form')
      expect(sentRequests(fetchMock).map((request) => request.url)).toEqual([
        'https://telemetry-dev.asterdoc.com/v1/events/anonymous',
      ])
    })
  })

  describe('registry add', () => {
    it('sends one usage event and no directory event', async () => {
      await trackRegistryAdd(PUBLIC_REGISTRY)

      const requests = sentRequests(fetchMock)
      expect(requests).toHaveLength(1)
      expect(requests[0]!.body.events.map((event) => event.name)).toEqual(['registry.added'])
    })
  })

  describe('telemetry is opt-in', () => {
    const sendAll = async () => {
      await trackEvent('project.initialized')
      await trackInstall(PUBLIC_REGISTRY, 'w9', '1.2.0', 'form')
      await trackRegistryAdd(PUBLIC_REGISTRY)
    }

    it('sends nothing and writes no anonymous ID when the user did not opt in', async () => {
      vi.stubEnv('ASTERDOC_TELEMETRY', '')
      config.value = {}
      await sendAll()
      expect(fetchMock).not.toHaveBeenCalled()
      expect(config.value).toEqual({})
    })

    it.each(['0', 'true', 'yes'])('does not take ASTERDOC_TELEMETRY=%s as an opt-in', async (value) => {
      vi.stubEnv('ASTERDOC_TELEMETRY', value)
      await sendAll()
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('sends every event when ASTERDOC_TELEMETRY=1 opts in', async () => {
      await sendAll()
      expect(fetchMock).toHaveBeenCalledTimes(3)
    })

    it('sends every event when telemetry.enabled: true in the global config opts in', async () => {
      vi.stubEnv('ASTERDOC_TELEMETRY', '')
      config.value = { anonymousId: 'anon-1', telemetry: { enabled: true } }
      await sendAll()
      expect(fetchMock).toHaveBeenCalledTimes(3)
    })
  })

  describe('each off switch wins over an opt-in, directory events included', () => {
    const sendAll = async () => {
      await trackEvent('project.initialized')
      await trackInstall(PUBLIC_REGISTRY, 'w9', '1.2.0', 'form')
      await trackRegistryAdd(PUBLIC_REGISTRY)
    }
    const optedInByConfig = { anonymousId: 'anon-1', telemetry: { enabled: true } }

    it.each([
      ['ASTERDOC_TELEMETRY_DISABLED', 'ASTERDOC_TELEMETRY=1'],
      ['DO_NOT_TRACK', 'ASTERDOC_TELEMETRY=1'],
      ['ASTERDOC_TELEMETRY_DISABLED', 'telemetry.enabled: true'],
      ['DO_NOT_TRACK', 'telemetry.enabled: true'],
    ])('%s=1 wins over %s', async (offSwitch, optIn) => {
      if (optIn.startsWith('telemetry')) config.value = optedInByConfig
      vi.stubEnv(offSwitch, '1')
      await sendAll()
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('telemetry.enabled: false in the global config wins over ASTERDOC_TELEMETRY=1', async () => {
      config.value = { anonymousId: 'anon-1', telemetry: { enabled: false } }
      await sendAll()
      expect(fetchMock).not.toHaveBeenCalled()
    })
  })

  describe('failure handling', () => {
    it('does not reject or throw when the endpoint is unreachable', async () => {
      fetchMock.mockRejectedValue(new Error('ECONNREFUSED'))
      await expect(trackInstall(PUBLIC_REGISTRY, 'w9', '1.2.0', 'form')).resolves.toBeUndefined()
      await expect(trackEvent('project.initialized')).resolves.toBeUndefined()
    })

    it('bounds each request with an abort signal', async () => {
      await trackEvent('project.initialized')
      const init = fetchMock.mock.calls[0]![1] as { signal: AbortSignal }
      expect(init.signal).toBeInstanceOf(AbortSignal)
    })
  })
})
