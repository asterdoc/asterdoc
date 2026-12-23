import { spawnSync } from 'node:child_process'
import { afterAll, describe, expect, it } from 'vitest'
import { renderPdf } from '../src'
import { closeChromium } from '../src/adapters/chromium'
import { readPdf } from './pdf-reader'

const skipped = process.env.ASTERDOC_SKIP_CHROMIUM_TESTS === '1'

function childBrowsers(): number[] {
  const { stdout } = spawnSync('ps', ['-A', '-o', 'pid=,ppid=,command='], { encoding: 'utf8' })
  return stdout
    .split('\n')
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line))
    .filter((found) => Number(found?.[2]) === process.pid && /chrom/i.test(found![3]!))
    .map((found) => Number(found![1]))
}

async function text(): Promise<string> {
  const { bytes } = await renderPdf(<p>Invoice total</p>, { adapter: 'chromium' })
  return (await readPdf(bytes))[0]!.text
}

describe.skipIf(skipped)('the shared Chromium browser', () => {
  afterAll(async () => closeChromium(), 60_000)

  it('is started again after the browser process dies', async () => {
    expect(await text()).toContain('Invoice total')
    const browsers = childBrowsers()
    expect(browsers).toHaveLength(1)

    process.kill(browsers[0]!, 'SIGKILL')
    for (let waited = 0; waited < 100 && childBrowsers().includes(browsers[0]!); waited++)
      await new Promise((resolve) => setTimeout(resolve, 50))

    expect(await text()).toContain('Invoice total')
    expect(childBrowsers()).not.toContain(browsers[0]!)
  }, 120_000)

  it('is one browser for renders that run together, also after a close', async () => {
    await closeChromium()
    expect(await Promise.all([text(), text()])).toEqual([
      expect.stringContaining('Invoice total'),
      expect.stringContaining('Invoice total'),
    ])
    expect(childBrowsers()).toHaveLength(1)
  }, 120_000)
})
