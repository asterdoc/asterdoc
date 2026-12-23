import { createFormatter } from '@asterdoc/format'
import type { Form } from '@asterdoc/types'
import { describe, expect, it } from 'vitest'
import { extractPdfData, renderPdf } from '../src/pdf'
import { acroFormPdf } from './pdf-fixtures'

const form = {
  kind: 'form',
  name: 'visit',
  version: '1.0.0',
  title: 'Visit',
  fields: { day: { type: 'date', label: 'Day' }, note: { type: 'text', label: 'Note' } },
} as unknown as Form
const template = acroFormPdf([{ kind: 'text', name: 'day' }])

async function readBack(text: string, locale: string): Promise<unknown> {
  const pdf = await renderPdf({ template, form, data: { note: text }, bindings: { day: 'note' } })
  const { data } = await extractPdfData({ pdf, form, bindings: { day: 'day' }, formatter: createFormatter({ locale }) })
  return data.fields.day
}

describe('a date read back from a PDF box', () => {
  it.each(['en-US', 'en-GB', 'de-DE', 'fr-FR', 'es-ES'])('reads each month the %s formatter prints', async (locale) => {
    const formatter = createFormatter({ locale })
    for (let month = 1; month <= 12; month++) {
      const date = `2026-${String(month).padStart(2, '0')}-05`
      expect(await readBack(formatter.formatDate(date), locale)).toBe(date)
    }
  })

  it('reads either short form of September, whichever the runtime uses', async () => {
    for (const text of ['15 Sep 2026', '15 Sept 2026', '15 September 2026'])
      for (const locale of ['en-GB', 'en-US']) expect(await readBack(text, locale)).toBe('2026-09-15')
  })

  it('does not guess a month from letters that begin two months, or from fewer than three', async () => {
    expect(await readBack('15 jui 2026', 'fr-FR')).toBeUndefined()
    expect(await readBack('15 Se 2026', 'en-US')).toBeUndefined()
  })
})
