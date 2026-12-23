import { describe, expect, it } from 'vitest'
import { flattenPdf, inspectAcroFormFields, PdfFieldFillError, renderPdf } from '../src/pdf'
import { pageContent } from '../src/pdf/page-content'
import { documentPages } from '../src/pdf/page-tree'
import { PdfModel } from '../src/pdf/syntax'
import { rawFormPdf, streamObject } from './pdf-fixtures'

const COMBO = 1 << 17
const RADIO = 1 << 15
const widget = (entries: string, rect = '20 20 120 40') => `/T (a) /Subtype /Widget /Rect [${rect}] /P 3 0 R ${entries}`
const FONT = '/Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >>'
const latin1 = (bytes: Uint8Array) => new TextDecoder('latin1').decode(bytes)
const appearance = (content: string, entries = '/BBox [0 0 100 20]') =>
  streamObject(20, content, `/Type /XObject /Subtype /Form ${entries}`)

async function page(pdf: Uint8Array): Promise<string> {
  const model = await PdfModel.load(pdf)
  const dict = model.dict(documentPages(model)[0]!.ref)!
  const objects = model.dict(model.dict(dict.entries.get('Resources'))?.entries.get('XObject'))
  return latin1(pageContent(model, dict)).replace(/\/(PdrA\d+) Do/g, (_, name: string) => {
    const record = model.record(objects?.entries.get(name))
    return latin1(record!.stream!)
  })
}

const flat = async (...args: Parameters<typeof rawFormPdf>) => page(await flattenPdf(rawFormPdf(...args)))

describe('flattening a value the file brings no drawing for', () => {
  it('draws the text of a text field', async () => {
    expect(await flat([widget('/FT /Tx /V (Ada)')])).toContain('(Ada) Tj')
  })

  it('draws a value the field takes from its parent', async () => {
    const fields = ['/FT /Tx /T (p) /V (From above) /Kids [11 0 R]', widget('')]
    expect(await flat(fields, { roots: [10], annotations: [11] })).toContain('(From above) Tj')
  })

  it('draws the shown text of the option a dropdown stores', async () => {
    expect(await flat([widget(`/FT /Ch /Ff ${COMBO} /Opt [[(CA) (California)]] /V (CA)`)])).toContain('(California) Tj')
  })

  it.each([
    ['a checkbox', '/FT /Btn /V /Yes /AS /Yes', '(4) Tj'],
    ['a checkbox that states no shown state', '/FT /Btn /V /Yes', '(4) Tj'],
    ['a checkbox with its own mark', '/FT /Btn /V /Yes /AS /Yes /MK << /CA (8) >>', '(8) Tj'],
    ['a radio button', `/FT /Btn /Ff ${RADIO} /V /Yes /AS /Yes`, '(l) Tj'],
  ])('draws the mark of %s that is on', async (_case, entries, mark) => {
    expect(await flat([widget(entries, '20 20 32 32')])).toContain(mark)
  })

  it('draws nothing for a checkbox that is off, and only its box when it declares one', async () => {
    expect(await flat([widget('/FT /Btn /V /Off /AS /Off')])).not.toContain('Tj')
    const boxed = await flat([widget('/FT /Btn /V /Off /AS /Off /MK << /BC [0] >>')])
    expect(boxed).toContain('re S')
    expect(boxed).not.toContain('Tj')
  })

  it('refuses a value it cannot draw, naming the field', async () => {
    const attempt = flattenPdf(rawFormPdf([widget('/FT /Tx /V <FEFF738B>')]))
    await expect(attempt).rejects.toThrow(PdfFieldFillError)
    await expect(attempt).rejects.toMatchObject({ field: 'a', reason: 'missing-glyph' })
  })

  it('draws no text for a hidden field', async () => {
    expect(await flat([widget('/FT /Tx /V (Secret) /F 2')])).not.toContain('Secret')
  })
})

describe('flattening a file that asks viewers to draw its values', () => {
  const stale = appearance('BT /F1 9 Tf (Stale) Tj ET', `/BBox [0 0 100 20] ${FONT}`)

  it('draws the value it stores, not the drawing it holds', async () => {
    const drawn = await flat([widget('/FT /Tx /V (Now) /AP << /N 20 0 R >>')], { form: '/NeedAppearances true' }, [
      stale,
    ])
    expect(drawn).toContain('(Now) Tj')
    expect(drawn).not.toContain('Stale')
  })

  it('keeps the drawing it holds for a value no font can draw, and in every file that does not ask', async () => {
    const chinese = widget('/FT /Tx /V <FEFF738B> /AP << /N 20 0 R >>')
    expect(await flat([chinese], { form: '/NeedAppearances true' }, [stale])).toContain('(Stale) Tj')
    expect(await flat([widget('/FT /Tx /V (Now) /AP << /N 20 0 R >>')], {}, [stale])).toContain('(Stale) Tj')
  })
})

describe('the drawing a file holds, when it asks viewers to draw its values', () => {
  const shows = (content: string, entries = FONT) => appearance(content, `/BBox [0 0 100 20] ${entries}`)
  const text = (value: string) => `/Tx BMC q BT /F1 9 Tf 2 5 Td (${value}) Tj ET Q EMC`
  const image = streamObject(21, 'x', '/Type /XObject /Subtype /Image /Width 1 /Height 1')
  const flatAsked = (field: string, drawing: ReturnType<typeof appearance>) =>
    flat([widget(`${field} /AP << /N 20 0 R >>`)], { form: '/NeedAppearances true' }, [drawing, image])
  const kept = async (field: string, drawing: ReturnType<typeof appearance>) =>
    (await flatAsked(field, drawing)).includes(latin1(drawing.stream as Uint8Array))

  it.each([
    [
      'an image, as a barcode is',
      '/Tx BMC q 90 0 0 18 0 0 cm /Im Do Q EMC',
      '/Resources << /XObject << /Im 21 0 R >> >>',
    ],
    ['an inline image', 'q 90 0 0 18 0 0 cm BI /W 1 /H 1 /BPC 8 /CS /G ID x EI Q', ''],
    ['the modules of a barcode as shapes', '10 4 2 12 re 14 4 2 12 re 20 4 4 12 re f', ''],
    [
      'an image and the value as text',
      `${text('Old')} q 9 0 0 9 0 0 cm /Im Do Q`,
      `/Resources << /XObject << /Im 21 0 R >> /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >>`,
    ],
  ])('is kept when it holds %s', async (_case, content, entries) => {
    expect(await kept('/FT /Tx /V (I-730|1)', shows(content, entries))).toBe(true)
  })

  it.each([
    ['shows the value', '/FT /Tx /V (Ada Byron)', text('Ada Byron')],
    [
      'shows the value one character at a time',
      '/FT /Tx /V (Ada)',
      '/Tx BMC BT /F1 9 Tf 2 5 Td (A) Tj 9 0 Td (d) Tj 9 0 Td (a) Tj ET EMC',
    ],
    [
      'shows the value with punctuation of the Windows character set',
      '/FT /Tx /V <FEFF0049007420190073002020140061>',
      text('It\\222s \\227a'),
    ],
    ['is empty and the value is a space', '/FT /Tx /V ( )', '/Tx BMC EMC'],
    [
      'shows the option a dropdown stores',
      `/FT /Ch /Ff ${COMBO} /Opt [[(CA) (California)]] /V (CA)`,
      text('California'),
    ],
    [
      'shows every line of a list box, the chosen one among them',
      '/FT /Ch /Opt [(A1) (B2)] /V (B2)',
      `${text('A1')} ${text('B2')}`,
    ],
    [
      'is the form a script of the file gives the value',
      '/FT /Tx /V (1234.5) /AA << /F << /S /JavaScript /JS (x) >> >>',
      text('$1,234.50'),
    ],
    ['shows text and the field holds no value', '/FT /Tx', text('Hint')],
    ['names a font the file does not hold', '/FT /Tx /V (Now)', 'BT /Lost 9 Tf 2 5 Td (Old) Tj ET'],
  ])('is kept when it %s', async (_case, field, content) => {
    expect(await kept(field, shows(content))).toBe(true)
  })

  it.each([
    ['shows other text', text('Old')],
    ['is empty', '/Tx BMC EMC'],
    ['holds only the box', 'q 0.9 g 0 0 100 20 re f 0 G 0.5 0.5 99 19 re S 50 0 m 50 20 l S Q /Tx BMC EMC'],
  ])('gives way to the value when it %s', async (_case, content) => {
    const drawn = await flatAsked('/FT /Tx /V (Now)', shows(content))
    expect(drawn).toContain('(Now) Tj')
    expect(drawn).not.toContain('Old')
  })

  it('is refused when it is empty and the value cannot be drawn, naming the field', async () => {
    const attempt = flatAsked('/FT /Tx /V <FEFF738B>', shows('/Tx BMC EMC'))
    await expect(attempt).rejects.toMatchObject({ field: 'a', reason: 'missing-glyph' })
  })

  it('gives way when its text takes a font from the form, and shows other text', async () => {
    const options = {
      form: '/NeedAppearances true /DR << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >>',
    }
    const drawn = await flat([widget('/FT /Tx /V (Now) /AP << /N 20 0 R >>')], options, [shows(text('Old'), '')])
    expect(drawn).toContain('(Now) Tj')
  })
})

describe('flattening a field with no space for its value', () => {
  it.each([
    ['no area', '0 0 0 0'],
    ['less space than its padding takes', '50 200 52 202'],
    ['no height', '20 20 120 20'],
  ])('leaves out one with %s, and keeps the others', async (_case, rect) => {
    const total = `/T (total) /Subtype /Widget /P 3 0 R /FT /Tx /V (12345) /MK << /BC [0] >> /Rect [${rect}]`
    const drawn = await flat([total, widget('/FT /Tx /V (Ada)')])
    expect(drawn).toContain('(Ada) Tj')
    expect(drawn).not.toContain('12345')
    expect(drawn).not.toMatch(/(^|\s)0 0 0 0 [-\d.]+ [-\d.]+ cm/)
  })

  it('refuses one a person could read, whose value does not fit', async () => {
    await expect(flat([widget('/FT /Tx /V (12345)', '20 20 120 26')])).rejects.toMatchObject({ reason: 'overflow' })
  })
})

describe('a password field', () => {
  const PASSWORD = 1 << 13
  const field = widget(`/FT /Tx /Ff ${PASSWORD} /V (hunter2)`)

  it('shows asterisks in a flattened page', async () => {
    const drawn = await flat([field])
    expect(drawn).toContain('(*******) Tj')
    expect(drawn).not.toContain('hunter2')
    expect(drawn).not.toContain(Buffer.from('hunter2').toString('hex'))
  })

  it('shows asterisks when it is filled, and holds the value', async () => {
    const filled = await renderPdf({ template: rawFormPdf([field]), data: { a: 'opensesame' }, bindings: { a: 'a' } })
    expect(await page(await flattenPdf(filled))).toContain('(**********) Tj')
    expect((await inspectAcroFormFields(filled))[0]?.value).toBe('opensesame')
  })
})

describe('placing a drawing in its widget', () => {
  const placed = async (entries: string, rect: string) => {
    const drawn = await flat([widget('/FT /Tx /V (x) /AP << /N 20 0 R >>', rect)], {}, [appearance('BT ET', entries)])
    return /([-\d. ]+) cm/.exec(drawn)![1]!.trim().split(' ').map(Number)
  }

  it('follows the turn the drawing gives itself', async () => {
    expect(await placed('/BBox [0 0 100 20] /Matrix [0 1 -1 0 20 0]', '50 60 70 160')).toEqual([1, 0, 0, 1, 50, 60])
    expect(await placed('/BBox [0 0 100 20] /Matrix [0 1 -1 0 0 0]', '50 60 70 160')).toEqual([1, 0, 0, 1, 70, 60])
  })

  it('fits an upright drawing to the rectangle, whichever corners it names', async () => {
    expect(await placed('/BBox [0 0 100 20]', '20 20 220 60')).toEqual([2, 0, 0, 2, 20, 20])
    expect(await placed('/BBox [0 0 100 20]', '220 60 20 20')).toEqual([2, 0, 0, 2, 20, 20])
  })

  it('puts a turned field this package filled back in its own rectangle', async () => {
    const template = rawFormPdf([widget('/FT /Tx /MK << /R 90 >>', '50 60 70 160')])
    const filled = await renderPdf({ template, data: { a: 'Ada' }, bindings: { a: 'a' } })
    expect(await page(await flattenPdf(filled))).toContain('1 0 0 1 50 60 cm')
  })

  it('finds the page by its annotations when the widget names an object that is no page', async () => {
    const field = '/FT /Tx /T (a) /V (Ada) /Subtype /Widget /Rect [20 20 120 40] /P 2 0 R'
    expect(await flat([field])).toContain('(Ada) Tj')
  })
})

describe('filling a checkbox that brings no drawing of its state', () => {
  it('draws the mark, so a viewer shows it', async () => {
    const template = rawFormPdf([widget('/FT /Btn', '20 20 32 32')])
    const filled = await renderPdf({ template, data: { a: true }, bindings: { a: 'a' } })
    expect(await page(await flattenPdf(filled))).toContain('(4) Tj')
    expect(latin1(filled)).toContain('/AS /Yes')
  })

  it('keeps the drawing the file brings', async () => {
    const template = rawFormPdf([widget('/FT /Btn /AP << /N << /On 20 0 R >> >>', '20 20 32 32')], {}, [
      appearance('BT (own) Tj ET'),
    ])
    const filled = await renderPdf({ template, data: { a: true }, bindings: { a: 'a' } })
    expect(await page(await flattenPdf(filled))).toContain('(own) Tj')
    expect(latin1(filled)).not.toContain('ZapfDingbats')
  })
})
