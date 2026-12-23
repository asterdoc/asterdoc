import { expect, it } from 'vitest'
import { inspectAcroFormFields } from '../src/pdf'
import { assemblePdf } from './pdf-fixtures'

it('reads a field whose type and flags the PDF keeps in objects of their own', async () => {
  const pdf = assemblePdf([
    { id: 1, body: '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R] >> >>' },
    { id: 2, body: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
    { id: 3, body: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [4 0 R] /Resources << >> >>' },
    {
      id: 4,
      body: '<< /Type /Annot /Subtype /Widget /T (state) /FT 5 0 R /Ff 6 0 R /Opt [(TX) (NY)] /Rect [10 10 90 30] /P 3 0 R >>',
    },
    { id: 5, body: '/Ch' },
    { id: 6, body: '131074' },
  ])
  expect(await inspectAcroFormFields(pdf)).toEqual([
    expect.objectContaining({ name: 'state', type: 'dropdown', required: true }),
  ])
})
