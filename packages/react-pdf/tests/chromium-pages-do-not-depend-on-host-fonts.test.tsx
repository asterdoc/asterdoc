/**
 * The Chromium adapter draws every run of text in a face the render supplied,
 * so a document breaks onto the same pages on any computer. Text that would
 * fall back to a font installed on the host stops the render instead, so a
 * render that succeeds drew all of its text in the faces `fontResources` names.
 */

import { afterAll, describe, expect, it } from 'vitest'
import { DEFAULT_FONT_FAMILY, HostFontError, renderPdf } from '../src'
import { closeChromium } from '../src/adapters/chromium'
import { readPdf } from './pdf-reader'

const skipped = process.env.ASTERDOC_SKIP_CHROMIUM_TESTS === '1'

const INTER = {
  family: 'Application Sans',
  source: '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2',
  weight: '100 900',
}

async function hostFontError(render: Promise<unknown>): Promise<HostFontError> {
  const error = await render.then(
    () => undefined,
    (cause: unknown) => cause,
  )
  expect(error).toBeInstanceOf(HostFontError)
  return error as HostFontError
}

describe.skipIf(skipped)('Chromium pages that do not depend on the fonts of the host', () => {
  afterAll(async () => closeChromium(), 60_000)

  it('sets a document that supplies no face in the default face this package ships', async () => {
    const { bytes, fontResources } = await renderPdf(<p>Invoice total</p>, { adapter: 'chromium' })

    expect(new Set(fontResources?.map((font) => font.family))).toEqual(new Set([DEFAULT_FONT_FAMILY]))
    expect((await readPdf(bytes))[0]!.text).toContain('Invoice total')
  }, 120_000)

  it('sets a document in the family of the faces it supplies when no stylesheet names one', async () => {
    const { bytes, fontResources } = await renderPdf(<p>Invoice total</p>, { adapter: 'chromium', fonts: [INTER] })

    expect(fontResources?.map((font) => font.family)).toEqual(['Application Sans'])
    expect((await readPdf(bytes))[0]!.text).toContain('Invoice total')
  }, 120_000)

  it('refuses text the application stylesheet sets in a generic family, naming the text', async () => {
    const error = await hostFontError(
      renderPdf(
        <div>
          <p>Drawn in the shipped face</p>
          <p className="serif-run">Drawn in a host font</p>
        </div>,
        { adapter: 'chromium', applicationCss: '.serif-run { font-family: serif; }' },
      ),
    )

    expect(error.fonts.length).toBeGreaterThan(0)
    expect(error.texts.map((each) => each.text)).toEqual(['Drawn in a host font'])
  }, 120_000)

  it('refuses a character no supplied face covers, which the browser would take from a host font', async () => {
    const error = await hostFontError(renderPdf(<p>Order 漢字</p>, { adapter: 'chromium' }))

    expect(error.texts.map((each) => each.text)).toEqual(['Order 漢字'])
  }, 120_000)

  it('refuses a header band set in a generic family, which is drawn outside the document', async () => {
    const error = await hostFontError(
      renderPdf(<p>Body</p>, {
        adapter: 'chromium',
        furniture: { header: <div style={{ fontFamily: 'monospace' }}>Band text</div> },
      }),
    )

    expect(error.texts.map((each) => each.text)).toEqual(['Band text'])
  }, 120_000)
})
