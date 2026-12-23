/**
 * Why the seal path embeds a second face, in its own file.
 *
 * Core places a flow-positioned slot by writing eight braille codepoints in
 * front of the placeholder and finding them again in the PDF's text. No
 * document face covers braille, so the React renderer embeds a braille face on
 * any pass that carries a marker, and a render without it is refused.
 */

import { createElement } from 'react'
import { beforeAll, describe, expect, it } from 'vitest'
import { overflowProposalData } from '../../components/src/examples/proposal-data'
import { ProposalDocument } from '../../components/src/examples/proposal-document'
import { proposalForm } from '../../components/src/examples/proposal'
import { fillProposalForSeal, proposalLogoImage, proposalRenderers } from '../../components/src/examples/pdf'
import { MissingGlyphError, renderPdf, type PdfImage } from '../src'
import { SIGNATURE_RULE } from '@asterdoc/react'
import { readPdf } from './pdf-reader'

/** Core's marker for signer index 1, a signature field: eight braille codepoints. */
const MARKER = '⠀⠀⠀⠀⠀⠁⠀⠀'

const tree = (
  <div className="flex flex-col text-sm">
    <span data-keep-id="mark">{MARKER + SIGNATURE_RULE}</span>
  </div>
)

let logo: PdfImage

beforeAll(async () => {
  logo = await proposalLogoImage()
}, 60_000)

describe('the marker face the seal flow needs', () => {
  it('with it: the text stays where a render without markers puts it', async () => {
    const element = createElement(ProposalDocument, { artifact: proposalForm, data: overflowProposalData })
    const places = async (signingMarkers: boolean) =>
      (await readPdf((await renderPdf(element, { images: [logo], signingMarkers })).bytes)).map(({ items }) =>
        items.map(({ text, leftPx, topPx }) => [text, leftPx, topPx]),
      )
    const unmarked = await places(false)
    expect(await places(true)).toEqual(unmarked)
  }, 120_000)

  it('without it: the render is refused, also after a render that had it', async () => {
    await renderPdf(tree, { signingMarkers: true })
    await expect(renderPdf(tree)).rejects.toMatchObject({ name: 'MissingGlyphError', characters: ['⠀', '⠁'] })
  }, 120_000)

  it('without it: the seal is refused', async () => {
    await expect(
      fillProposalForSeal(overflowProposalData).seal({
        renderers: proposalRenderers({ images: [logo], pdf: { signingMarkers: false } }),
      }),
    ).rejects.toBeInstanceOf(MissingGlyphError)
  }, 120_000)

  it('with it: the marker survives and the placeholder is unchanged', async () => {
    const page = (await readPdf((await renderPdf(tree, { signingMarkers: true })).bytes))[0]!
    expect(page.text).toContain(MARKER)
    expect(page.text).toContain(SIGNATURE_RULE)
  }, 120_000)

  it('and the whole seal then resolves both slots', async () => {
    const sealed = await fillProposalForSeal(overflowProposalData).seal({
      renderers: proposalRenderers({ images: [logo] }),
    })
    expect(sealed.signatureMap).toHaveLength(2)
  }, 120_000)
})
