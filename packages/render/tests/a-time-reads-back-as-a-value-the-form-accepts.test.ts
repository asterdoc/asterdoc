import { createFormatter, type FormatterOptions } from '@asterdoc/format'
import type { Form } from '@asterdoc/types'
import { describe, expect, it } from 'vitest'
import { extractPdfData, renderPdf } from '../src/pdf'
import { acroFormPdf } from './pdf-fixtures'

const form = {
  kind: 'form',
  name: 'visit',
  version: '1.0.0',
  title: 'Visit',
  fields: { start: { type: 'time', label: 'Start' }, note: { type: 'text', label: 'Note' } },
} as unknown as Form
const template = acroFormPdf([{ kind: 'text', name: 'start' }])

async function readBack(data: Record<string, string>, options: FormatterOptions = { locale: 'en-US' }) {
  const formatter = createFormatter(options)
  const binding = Object.keys(data)[0]!
  const pdf = await renderPdf({ template, form, data, bindings: { start: binding }, formatter })
  const { data: read, report } = await extractPdfData({ pdf, form, bindings: { start: 'start' }, formatter })
  return { value: read.fields.start, entry: report.entries.find(({ path }) => path === 'start') }
}

describe('a time read back from a PDF box', () => {
  it.each(['en-US', 'en-GB', 'de-DE', 'fr-FR', 'fr-CA', 'da-DK', 'fi-FI', 'id-ID', 'sq-AL', 'ms-MY'])(
    'is the time that was filled, printed by the %s formatter',
    async (locale) => {
      for (const filled of ['00:00:00', '09:05:00', '12:00:00', '14:30:00', '21:05:00'])
        expect((await readBack({ start: filled }, { locale })).value).toBe(filled)
    },
  )

  it.each<[string, FormatterOptions, string]>([
    ['with seconds', { locale: 'da-DK', time: { timeStyle: 'medium' } }, '21:05:09'],
    [
      'with AM and PM in a locale of 24 hours',
      { locale: 'de-DE', time: { hour: 'numeric', minute: '2-digit', hour12: true } },
      '21:05:00',
    ],
    [
      'with 24 hours in a locale of AM and PM',
      { locale: 'en-US', time: { hour: 'numeric', minute: '2-digit', hourCycle: 'h23' } },
      '09:05:00',
    ],
  ])('is the time that was filled, printed %s', async (_name, options, filled) => {
    expect((await readBack({ start: filled }, options)).value).toBe(filled)
  })

  it('is marked lossy when the box prints no seconds', async () => {
    expect((await readBack({ start: '14:30:15' })).entry).toMatchObject({ status: 'recovered', lossy: true })
    expect((await readBack({ note: '14:30' })).entry).toMatchObject({ status: 'recovered', lossy: true })
    expect((await readBack({ note: '14:30:15' })).entry).toMatchObject({ status: 'recovered', lossy: false })
  })

  it('does not guess the half of the day when the format has AM and PM', async () => {
    expect((await readBack({ note: '9:05' }, { locale: 'de-DE' })).value).toBe('09:05:00')
    expect((await readBack({ note: '9:05' })).value).toBeUndefined()
    const halves = { hour: 'numeric', minute: '2-digit', hour12: true } as const
    expect((await readBack({ note: '9:05' }, { locale: 'de-DE', time: halves })).value).toBeUndefined()
  })

  it('does not take minutes and seconds for hours and minutes', async () => {
    const options: FormatterOptions = { locale: 'en-US', time: { minute: '2-digit', second: '2-digit' } }
    expect((await readBack({ start: '14:05:30' }, options)).value).toBeUndefined()
  })

  it('does not guess between two times that the formatter prints as the same text', async () => {
    const time = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })
    const formatter = {
      ...createFormatter({ locale: 'en-US' }),
      safeFormatTime: (value: string) => {
        const text = time.format(new Date(`2026-01-01T${value}`)).replace(/\s*[AP]M$/, '')
        return { success: true as const, status: 'formatted' as const, value: text }
      },
    }
    const pdf = await renderPdf({ template, form, data: { note: '02:30' }, bindings: { start: 'note' } })
    const { data } = await extractPdfData({ pdf, form, bindings: { start: 'start' }, formatter })
    expect(data.fields.start).toBeUndefined()
  })

  it('does not take the seconds for the minutes when the format prints no minutes', async () => {
    const options: FormatterOptions = {
      locale: 'en-US',
      time: { hour: '2-digit', second: '2-digit', hourCycle: 'h23' },
    }
    expect((await readBack({ start: '14:30:00' }, options)).value).toBeUndefined()
    expect((await readBack({ note: '14:30' }, options)).value).toBe('14:30:00')
  })

  it('takes a typed time when the formatter prints digits of its own', async () => {
    for (const locale of ['ar-SA-u-nu-arab', 'fa-IR', 'ne-NP']) {
      expect((await readBack({ note: '14:30:15' }, { locale })).value).toBe('14:30:15')
      expect((await readBack({ note: '2:30 PM' }, { locale })).value).toBe('14:30:00')
      expect((await readBack({ note: '9:05' }, { locale })).value).toBeUndefined()
    }
  })

  it('takes a time that a person typed, and refuses text that is no time', async () => {
    for (const [text, time] of [
      ['2:30:15 PM', '14:30:15'],
      ['2:30 p.m.', '14:30:00'],
      ['12:05 am', '00:05:00'],
      ['14:30:15', '14:30:15'],
    ] as const)
      expect((await readBack({ note: text })).value).toBe(time)
    for (const text of ['25:00', '24:00', '13:30 PM', '0:30 AM', '14:75', 'noon', '14 30'])
      expect((await readBack({ note: text })).value).toBeUndefined()
  })
})
