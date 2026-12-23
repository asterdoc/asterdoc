import type { Bindings, Form, LayerFormat } from '@asterdoc/types'
import { createFormatter } from '@asterdoc/format'
import { createTypeEnv, T } from '@asterdoc/expr'
import { unzipSync, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { checkPdfBindingFit, extractPdfData, renderPdf } from '../src/pdf'
import { inspectAcroFormFields } from '../src/pdf/inspect'
import { ArtifactFieldFormatError, formatFieldData } from '../src/text/field-formatter'
import { checkTextTemplate, formValueResolver, renderText } from '../src/text'
import { checkDocxTemplate, renderDocx } from '../src/docx'
import { acroFieldsPdf, acroFormPdf, type AcroFormFixtureField, type FixtureField } from './pdf-fixtures'

const form = {
  kind: 'form',
  name: 'date-fixture',
  version: '1.0.0',
  title: 'Date fixture',
  fields: {
    accredited: { type: 'date', label: 'Date of accreditation' },
    closingDate: { type: 'date', label: 'Closing date' },
    lines: { type: 'list', maxItems: 1, item: { type: 'fieldset', fields: { on: { type: 'date' } } } },
  },
  defs: { due: { type: 'date', value: 'fields.closingDate' } },
} as unknown as Form

const bindings = { accredited: 'accredited' }
const data = { fields: { accredited: '2021-06-05', closingDate: '2027-03-18', lines: [{ on: '2024-12-31' }] } }
const textBoxes = (...names: string[]): AcroFormFixtureField[] => names.map((name) => ({ kind: 'text', name }))
const template = () => acroFormPdf(textBoxes('accredited'))
const boxesOf = async (pdf: Uint8Array) =>
  Object.fromEntries((await inspectAcroFormFields(pdf)).map((field) => [field.name, field.value]))
const box = async (pdf: Uint8Array) => (await boxesOf(pdf)).accredited

describe('a PDF layer that declares its date pattern', () => {
  it.each([
    ['MM/DD/YYYY', '06/05/2021'],
    ['DD/MM/YYYY', '05/06/2021'],
    ['YYYY-MM-DD', '2021-06-05'],
    ['DD.MM.YYYY', '05.06.2021'],
    ['MMMM D, YYYY', 'June 5, 2021'],
    ['MMM D, YYYY', 'Jun 5, 2021'],
    ['D MMMM YYYY', '5 June 2021'],
    ['MMDDYYYY', '06052021'],
    ['YYYYMMDD', '20210605'],
  ] as const)('prints %s as the template asks', async (pattern, printed) => {
    expect(
      await box(await renderPdf({ template: template(), form, data, bindings, format: { date: { pattern } } })),
    ).toBe(printed)
  })

  it('prints the formatter date when the layer declares no pattern or only a century', async () => {
    expect(await box(await renderPdf({ template: template(), form, data, bindings }))).toBe('Jun 5, 2021')
    expect(
      await box(await renderPdf({ template: template(), form, data, bindings, format: { date: { century: 2000 } } })),
    ).toBe('Jun 5, 2021')
  })

  it.each([
    'MM/DD/YYYY',
    'DD/MM/YYYY',
    'YYYY-MM-DD',
    'MMMM D, YYYY',
    'MMM D, YYYY',
    'D MMMM YYYY',
    'MMDDYYYY',
  ] as const)('reads %s back to the same calendar date', async (pattern) => {
    const format: LayerFormat = { date: { pattern } }
    const pdf = await renderPdf({ template: template(), form, data, bindings, format })
    const result = await extractPdfData({ pdf, form, bindings, format })
    expect(result.data.fields).toMatchObject({ accredited: '2021-06-05' })
    expect(result.report.entries.find((entry) => entry.path === 'accredited')).toMatchObject({
      status: 'recovered',
      lossy: false,
    })
  })

  it('reads day-first text by the pattern, not by the locale order', async () => {
    const format: LayerFormat = { date: { pattern: 'DD/MM/YYYY' } }
    const pdf = acroFormPdf([{ kind: 'text', name: 'accredited', value: '05/06/2021' }])
    const result = await extractPdfData({
      pdf,
      form,
      bindings,
      format,
      formatter: createFormatter({ locale: 'en-US' }),
    })
    expect(result.data.fields).toMatchObject({ accredited: '2021-06-05' })
  })

  it('reports text that does not follow the pattern as unparseable', async () => {
    const format: LayerFormat = { date: { pattern: 'MM/DD/YYYY' } }
    const pdf = acroFormPdf([{ kind: 'text', name: 'accredited', value: 'Jun 5, 2021' }])
    const result = await extractPdfData({ pdf, form, bindings, format })
    expect(result.report.entries.find((entry) => entry.path === 'accredited')).toMatchObject({ status: 'unparseable' })
    expect(result.data.fields).not.toHaveProperty('accredited')
  })

  it('reports an impossible day as unparseable', async () => {
    const format: LayerFormat = { date: { pattern: 'MM/DD/YYYY' } }
    const pdf = acroFormPdf([{ kind: 'text', name: 'accredited', value: '02/30/2021' }])
    const result = await extractPdfData({ pdf, form, bindings, format })
    expect(result.report.entries.find((entry) => entry.path === 'accredited')).toMatchObject({ status: 'unparseable' })
  })

  it('refuses a value that is not a date', () => {
    expect(() =>
      formatFieldData({ fields: { accredited: '2021-13-40' } }, form, createFormatter({ locale: 'en-US' }), {
        date: { pattern: 'MM/DD/YYYY' },
      }),
    ).toThrow(ArtifactFieldFormatError)
  })

  it('refuses an instant, which has no calendar day without a time zone', () => {
    expect(() =>
      formatFieldData(
        { fields: { accredited: new Date(Date.UTC(2021, 5, 5)) } },
        form,
        createFormatter({ locale: 'en-US' }),
        { date: { pattern: 'MM/DD/YYYY' } },
      ),
    ).toThrow(/YYYY-MM-DD/)
  })
})

describe('split and partial dates via format.date.pattern', () => {
  async function roundTrip(
    splitBindings: Bindings,
    filled: Record<string, unknown> = data,
    format?: LayerFormat,
    locale?: string,
  ) {
    const formatter = locale ? createFormatter({ locale }) : undefined
    const pdf = await renderPdf({
      template: acroFormPdf(textBoxes(...Object.keys(splitBindings))),
      form,
      data: filled,
      bindings: splitBindings,
      ...(format && { format }),
      ...(formatter && { formatter }),
    })
    const printed = await boxesOf(pdf)
    const extracted = await extractPdfData({
      pdf,
      form,
      bindings: splitBindings,
      ...(format && { format }),
      ...(formatter && { formatter }),
    })
    return {
      printed,
      extracted,
      entry: (path: string) => extracted.report.entries.find((item) => item.path === path),
    }
  }

  it('renders and extracts a TREC split date ("MMMM D" + "YY" with century 2000) without read-back loss', async () => {
    const split: Bindings = {
      monthDay: { path: 'closingDate', format: { date: { pattern: 'MMMM D' } } },
      year2: { path: 'closingDate', format: { date: { pattern: 'YY', century: 2000 } } },
    }
    const { printed, extracted, entry } = await roundTrip(split)
    expect(printed).toEqual({ monthDay: 'March 18', year2: '27' })
    expect(extracted.data.fields).toEqual({ closingDate: '2027-03-18' })
    expect(entry('closingDate')).toEqual({
      path: 'closingDate',
      status: 'from_artifact',
      sources: [
        { field: 'monthDay', value: 'March 18' },
        { field: 'year2', value: '27' },
      ],
      reason: 'The PDF holds a two-digit year; the century 2000 is taken from date.century.',
      lossy: false,
    })
  })

  it('inherits layer date.century across YY bindings while printing full dates normally', async () => {
    const split: Bindings = {
      monthDay: { path: 'closingDate', format: { date: { pattern: 'MMMM D' } } },
      year2: { path: 'closingDate', format: { date: { pattern: 'YY' } } },
    }
    const { printed, extracted, entry } = await roundTrip(split, data, { date: { century: 2000 } })
    expect(printed).toEqual({ monthDay: 'March 18', year2: '27' })
    expect(extracted.data.fields).toEqual({ closingDate: '2027-03-18' })
    expect(entry('closingDate')).toMatchObject({ status: 'from_artifact', lossy: false })
  })

  it('renders and extracts a three-box date ("MM" + "DD" + "YYYY") as recovered and lossless', async () => {
    const split: Bindings = {
      m: { path: 'closingDate', format: { date: { pattern: 'MM' } } },
      d: { path: 'closingDate', format: { date: { pattern: 'DD' } } },
      y: { path: 'closingDate', format: { date: { pattern: 'YYYY' } } },
    }
    const { printed, extracted, entry } = await roundTrip(split)
    expect(printed).toEqual({ m: '03', d: '18', y: '2027' })
    expect(extracted.data.fields).toEqual({ closingDate: '2027-03-18' })
    expect(entry('closingDate')).toMatchObject({ status: 'recovered', lossy: false })
  })

  it('renders and extracts notary-style dates ("D" + "MMMM" + "YY" with century 2000) and uppercase month names', async () => {
    const split: Bindings = {
      d: { path: 'closingDate', format: { date: { pattern: 'D' } } },
      m: { path: 'closingDate', format: { date: { pattern: 'MMMM' } } },
      y: { path: 'closingDate', format: { date: { pattern: 'YY', century: 2000 } } },
    }
    const { printed, extracted, entry } = await roundTrip(
      split,
      { fields: { closingDate: '2027-03-03' } },
      { case: 'upper' },
    )
    expect(printed).toEqual({ d: '3', m: 'MARCH', y: '27' })
    expect(extracted.data.fields).toEqual({ closingDate: '2027-03-03' })
    expect(entry('closingDate')).toMatchObject({ status: 'from_artifact', lossy: false })
  })

  it('renders and extracts localized month names (de-DE, en-GB)', async () => {
    const split: Bindings = {
      md: { path: 'closingDate', format: { date: { pattern: 'D. MMMM' } } },
      y: { path: 'closingDate', format: { date: { pattern: 'YYYY' } } },
    }
    const de = await roundTrip(split, { fields: { closingDate: '2027-03-18' } }, { locale: 'de-DE' })
    expect(de.printed).toEqual({ md: '18. März', y: '2027' })
    expect(de.extracted.data.fields).toEqual({ closingDate: '2027-03-18' })
    expect(de.entry('closingDate')).toMatchObject({ status: 'recovered', lossy: false })

    const gb = await roundTrip(
      { d: { path: 'closingDate', format: { date: { pattern: 'MMM D, YYYY' } } } },
      { fields: { closingDate: '2027-09-05' } },
      { locale: 'en-GB' },
    )
    expect(gb.printed).toEqual({ d: 'Sept 5, 2027' })
    expect(gb.extracted.data.fields).toEqual({ closingDate: '2027-09-05' })
  })

  it('reports bare YY without century as not_recoverable, naming date.century', async () => {
    const split: Bindings = {
      md: { path: 'closingDate', format: { date: { pattern: 'MMMM D' } } },
      y: { path: 'closingDate', format: { date: { pattern: 'YY' } } },
    }
    const { printed, extracted, entry } = await roundTrip(split)
    expect(printed).toEqual({ md: 'March 18', y: '27' })
    expect(extracted.data.fields).toEqual({})
    expect(entry('closingDate')).toMatchObject({
      status: 'not_recoverable',
      reason: expect.stringContaining('date.century'),
    })

    const single = await roundTrip({ d: { path: 'closingDate', format: { date: { pattern: 'MM/DD/YY' } } } })
    expect(single.printed).toEqual({ d: '03/18/27' })
    expect(single.entry('closingDate')).toMatchObject({
      status: 'not_recoverable',
      reason: expect.stringContaining('date.century'),
    })
  })

  it('recovers full year when YYYY and bare YY agree, and rejects conflicting boxes', async () => {
    const agree = await roundTrip({
      full: { path: 'closingDate', format: { date: { pattern: 'MM/DD/YYYY' } } },
      yy: { path: 'closingDate', format: { date: { pattern: 'YY' } } },
    })
    expect(agree.extracted.data.fields).toEqual({ closingDate: '2027-03-18' })
    expect(agree.entry('closingDate')).toMatchObject({ status: 'recovered', lossy: false })

    const pdf = acroFormPdf([
      { kind: 'text', name: 'full', value: '03/18/2027' },
      { kind: 'text', name: 'yy', value: '28' },
    ])
    const conflict = await extractPdfData({
      pdf,
      form,
      bindings: {
        full: { path: 'closingDate', format: { date: { pattern: 'MM/DD/YYYY' } } },
        yy: { path: 'closingDate', format: { date: { pattern: 'YY' } } },
      },
    })
    expect(conflict.report.entries[0]).toMatchObject({ status: 'unparseable' })
  })

  it('reports unbound components, empty boxes, incomplete fills, and impossible leap days accurately', async () => {
    const missingYear = await roundTrip({ md: { path: 'closingDate', format: { date: { pattern: 'MMMM D' } } } })
    expect(missingYear.entry('closingDate')).toMatchObject({
      status: 'not_recoverable',
      reason: expect.stringContaining('year is not bound'),
    })

    const split: Bindings = {
      md: { path: 'closingDate', format: { date: { pattern: 'MMMM D' } } },
      y: { path: 'closingDate', format: { date: { pattern: 'YY', century: 2000 } } },
    }
    const empty = await roundTrip(split, { fields: {} })
    expect(empty.entry('closingDate')).toMatchObject({ status: 'empty' })

    const incompletePdf = acroFormPdf([
      { kind: 'text', name: 'md', value: 'March 18' },
      { kind: 'text', name: 'y' },
    ])
    const incomplete = await extractPdfData({ pdf: incompletePdf, form, bindings: split })
    expect(incomplete.report.entries[0]).toMatchObject({
      status: 'unparseable',
      reason: expect.stringContaining('year is empty'),
    })

    const leapValid = await roundTrip(split, { fields: { closingDate: '2024-02-29' } })
    expect(leapValid.extracted.data.fields).toEqual({ closingDate: '2024-02-29' })

    const leapBadPdf = acroFormPdf([
      { kind: 'text', name: 'md', value: 'February 29' },
      { kind: 'text', name: 'y', value: '27' },
    ])
    const leapBad = await extractPdfData({ pdf: leapBadPdf, form, bindings: split })
    expect(leapBad.report.entries[0]).toMatchObject({ status: 'unparseable' })
  })
})

describe('fit checks for date patterns', () => {
  const COMB = 1 << 24
  const combBox = (name: string, maxLen: number): FixtureField => ({
    name,
    rect: [20, 20, 320, 34],
    flags: COMB,
    maxLen,
  })
  const plainBox = (name: string, maxLen: number, width = 300): FixtureField => ({
    name,
    rect: [20, 20, 20 + width, 34],
    maxLen,
  })

  it('catches YYYY in a MaxLen=2 box and accepts YY in a MaxLen=2 box', async () => {
    const yyyyMaxLen = await checkPdfBindingFit({
      template: acroFieldsPdf([plainBox('yr', 2)]),
      form,
      bindings: { yr: { path: 'closingDate', format: { date: { pattern: 'YYYY' } } } },
    })
    expect(yyyyMaxLen).toEqual([
      expect.objectContaining({ field: 'yr', severity: 'warning', reason: 'max-length', limit: 2, length: 4 }),
    ])

    const yyyyComb = await checkPdfBindingFit({
      template: acroFieldsPdf([combBox('yr', 2)]),
      form,
      bindings: { yr: { path: 'closingDate', format: { date: { pattern: 'YYYY' } } } },
    })
    expect(yyyyComb).toEqual([
      expect.objectContaining({ field: 'yr', severity: 'error', reason: 'comb-length', limit: 2, length: 4 }),
    ])

    const yyOk = await checkPdfBindingFit({
      template: acroFieldsPdf([plainBox('yr', 2), combBox('yrc', 2)]),
      form,
      bindings: {
        yr: { path: 'closingDate', format: { date: { pattern: 'YY', century: 2000 } } },
        yrc: { path: 'closingDate', format: { date: { pattern: 'YY', century: 2000 } } },
      },
    })
    expect(yyOk).toEqual([])
  })

  it('checks MMMM D against the widest month name and day', async () => {
    const tight: FixtureField = { name: 'md', rect: [20, 20, 50, 34] }
    const overflow = await checkPdfBindingFit({
      template: acroFieldsPdf([tight]),
      form,
      bindings: { md: { path: 'closingDate', format: { date: { pattern: 'MMMM D' } } } },
    })
    expect(overflow).toEqual([expect.objectContaining({ field: 'md', reason: 'overflow' })])

    const wide: FixtureField = { name: 'md', rect: [20, 20, 140, 34] }
    expect(
      await checkPdfBindingFit({
        template: acroFieldsPdf([wide]),
        form,
        bindings: { md: { path: 'closingDate', format: { date: { pattern: 'MMMM D' } } } },
      }),
    ).toEqual([])
  })
})

describe('date.pattern and date.century template pipes', () => {
  const env = createTypeEnv({
    fields: T.object,
    'fields.closingDate': T.date,
    'fields.lines': T.array(T.object),
    'fields.lines.on': T.date,
    due: T.date,
  })
  const resolver = formValueResolver(form)

  it('formats partial and split dates in text templates, loops, defs, and DOCX', async () => {
    const text = renderText({
      form,
      data: { ...data.fields, defs: { due: '2027-03-18' } },
      template:
        'Closing on {{ fields.closingDate | date.pattern="MMMM D" }}, 20{{ fields.closingDate | date.pattern="YY", date.century=2000 }} ({{#each fields.lines}}{{ item.on | date.pattern="YYYY" }}{{/each}}, {{ due | date.pattern="MMM D" }})',
    })
    expect(text).toBe('Closing on March 18, 2027 (2024, Mar 18)')
    expect(
      checkTextTemplate(
        '{{ fields.closingDate | date.pattern="MMMM D" }} 20{{ fields.closingDate | date.pattern="YY", date.century=2000 }}',
        env,
        { values: resolver },
      ),
    ).toEqual([])

    const encoder = new TextEncoder()
    const docx = zipSync({
      '[Content_Types].xml': encoder.encode(
        '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
      ),
      'word/document.xml': encoder.encode(
        '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t xml:space="preserve">{{ fields.closingDate | date.pattern=“MMMM D” }}, 20{{ fields.closingDate | date.pattern=“YY” }}</w:t></w:r></w:p></w:body></w:document>',
      ),
    })
    expect(await checkDocxTemplate(docx, env, { values: resolver })).toEqual([])
    const rendered = await renderDocx({ template: docx, form, data: data.fields })
    expect(new TextDecoder().decode(unzipSync(rendered)['word/document.xml'])).toContain('>March 18, 2027<')
  })
})
