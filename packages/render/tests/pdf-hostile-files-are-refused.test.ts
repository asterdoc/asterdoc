import { deflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import {
  extractPdfData,
  flattenPdf,
  inspectAcroFormFields,
  inspectPdf,
  pageTextRuns,
  PdfLimitError,
  PdfModel,
  renderPdf,
  selectPdfPages,
} from '../src/pdf'
import { ReadBudget } from '../src/pdf/limits'
import { assemblePdf, pagePdf, rawFormPdf, streamObject, type FixtureObject } from './pdf-fixtures'

const encode = (text: string) => new TextEncoder().encode(text)
const catalog: FixtureObject[] = [
  { id: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' },
  { id: 2, body: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
]
const page = (entries: string): FixtureObject => ({
  id: 3,
  body: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] ${entries} >>`,
})
const BOMB = deflateSync(new Uint8Array(70 * 1024 * 1024))

async function millisecondsFor(work: () => Promise<unknown>): Promise<number> {
  const start = performance.now()
  await work()
  return performance.now() - start
}

describe('reading a PDF built to exhaust the reader', () => {
  it.each(['[ x ]', '<< /A x >>', '[ ) ]', '<< /A [ << /B } >> ] >>', '(never closed', '<41'])(
    'ends on a value that never completes: %s',
    async (body) => {
      const model = await PdfModel.load(encode(`%PDF-1.7\n1 0 obj\n${body}\nendobj\n`))
      expect(model.catalog()).toBeUndefined()
    },
  )

  it('searches a long run of blanks in time that grows with its length', async () => {
    const blanks = (count: number) => encode(`%PDF-1.7\n1 0 obj\n<<>>\nendobj\n${'\n'.repeat(count)}`)
    expect(await millisecondsFor(() => PdfModel.load(blanks(2_000_000)))).toBeLessThan(2_000)
  })

  it('refuses a stream that decompresses far past its size, with a typed error', async () => {
    const file = assemblePdf([...catalog, page('/Contents 4 0 R'), streamObject(4, BOMB, '/Filter /FlateDecode')])
    await expect(pageTextRuns(file)).rejects.toMatchObject({ name: 'PdfLimitError', limit: 'decompressed-size' })
  })

  it('refuses streams that together decompress far past their size', async () => {
    const filled = deflateSync(new Uint8Array(60 * 1024 * 1024).fill(0x20))
    const file = assemblePdf([
      ...catalog,
      page('/Contents [4 0 R 5 0 R 6 0 R 7 0 R 8 0 R]'),
      ...[4, 5, 6, 7, 8].map((id) => streamObject(id, filled, '/Filter /FlateDecode')),
    ])
    await expect(pageTextRuns(file)).rejects.toThrow(PdfLimitError)
  }, 30_000)

  it('leaves a large image alone, so a scan of any size is read', async () => {
    const file = assemblePdf([
      ...catalog,
      page('/Resources << /XObject << /Im 4 0 R >> >>'),
      streamObject(
        4,
        BOMB,
        '/Type /XObject /Subtype /Image /Width 8000 /Height 9000 /BitsPerComponent 8 /Filter /FlateDecode',
      ),
    ])
    expect((await inspectPdf(file)).pageCount).toBe(1)
    expect(await pageTextRuns(file)).toHaveLength(1)
  })

  it('reads each field once when the form field tree runs in a circle', async () => {
    const circle = rawFormPdf(['/T (a) /Kids [11 0 R 12 0 R]', '/T (b) /Kids [10 0 R]', '/FT /Tx /T (c)'], {
      roots: [10],
      annotations: [],
    })
    expect((await inspectAcroFormFields(circle)).map(({ name }) => name)).toEqual(['a.c'])
    expect(await inspectAcroFormFields(await flattenPdf(circle))).toEqual([])
  })

  it('refuses a form field tree nested past any real form, with a typed error', async () => {
    const depth = 3_000
    const chain = Array.from({ length: depth }, (_, index) =>
      index + 1 === depth ? '/FT /Tx /T (end)' : `/T (n) /Kids [${index + 11} 0 R]`,
    )
    const deep = rawFormPdf(chain, { roots: [10], annotations: [] })
    await expect(inspectAcroFormFields(deep)).rejects.toMatchObject({ name: 'PdfLimitError', limit: 'nesting' })
  })

  it('writes a file whose outline is one long chain', async () => {
    const count = 20_000
    const items = Array.from({ length: count }, (_, index) => ({
      id: index + 100,
      body: `<< /Title (x) /Parent 99 0 R${index + 1 < count ? ` /Next ${index + 101} 0 R` : ''} >>`,
    }))
    const file = rawFormPdf(
      ['/FT /Tx /T (a) /Subtype /Widget /Rect [20 20 200 40] /P 3 0 R'],
      {
        form: '/XFA (x)',
        catalog: '/Outlines 99 0 R',
      },
      [{ id: 99, body: `<< /First 100 0 R /Count ${count} >>` }, ...items],
    )
    const filled = await renderPdf({ template: file, data: { a: 'x' }, bindings: { a: 'a' } })
    expect((await PdfModel.load(filled)).objects.size).toBeGreaterThan(count)
  })

  it('reads a page whose drawings contain each other without end', async () => {
    const file = assemblePdf([
      ...catalog,
      page('/Contents 4 0 R /Resources << /XObject << /X 5 0 R >> >>'),
      streamObject(4, '/X Do'),
      streamObject(
        5,
        '/X Do',
        '/Type /XObject /Subtype /Form /BBox [0 0 9 9] /Resources << /XObject << /X 5 0 R >> >>',
      ),
    ])
    expect((await pageTextRuns(file))[0]?.runs).toEqual([])
  })

  it('names the limit when extraction refuses such a file', async () => {
    const container = streamObject(20, BOMB, '/Type /ObjStm /N 1 /First 4 /Filter /FlateDecode')
    const file = rawFormPdf(['/FT /Tx /T (a)'], {}, [container])
    const damaged = Buffer.from(file)
      .toString('latin1')
      .replace(/startxref\s+\d+/, 'startxref\n0')
    const pdf = Uint8Array.from(damaged, (char) => char.charCodeAt(0))
    await expect(
      extractPdfData({
        pdf,
        form: { kind: 'form', name: 'f', fields: { a: { type: 'text' } } } as never,
        bindings: { a: 'a' },
      }),
    ).rejects.toMatchObject({ name: 'PdfLimitError', limit: 'decompressed-size' })
  })
})

describe('object numbers near the highest a PDF can have', () => {
  const sparse = (highest: number) =>
    encode(
      `%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [] /XFA (x) >> /X ${highest} 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>\nendobj\n${highest} 0 obj\nnull\nendobj\ntrailer\n<< /Root 1 0 R >>\n`,
    )
  const stamp = (template: Uint8Array) =>
    renderPdf({ template, data: {}, overlays: [{ page: 1, x: 1, y: 1, text: 'x' }] })

  it('write a table of the objects the file has, not of every number below them', async () => {
    const stamped = await stamp(sparse(8_000_000))
    expect(stamped.length).toBeLessThan(5_000)
    expect((await pageTextRuns(stamped))[0]?.runs.map((run) => run.text)).toEqual(['x'])
    const withoutXfa = await renderPdf({
      template: sparse(8_388_607),
      data: {},
      bindings: {},
      form: { kind: 'form', name: 'f', fields: { a: { type: 'text' } } } as never,
    })
    expect(withoutXfa.length).toBeLessThan(5_000)
  })

  it('are refused when they leave no number for a new object', async () => {
    await expect(stamp(sparse(8_388_607))).rejects.toMatchObject({ name: 'PdfLimitError', limit: 'parsing' })
  })
})

describe('the work of reading content', () => {
  const pages = (count: number, contents: (index: number) => string, streams: FixtureObject[]) =>
    assemblePdf([
      { id: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' },
      {
        id: 2,
        body: `<< /Type /Pages /Count ${count} /Kids [${Array.from({ length: count }, (_, index) => `${100 + index} 0 R`).join(' ')}] >>`,
      },
      ...streams,
      ...Array.from({ length: count }, (_, index) => ({
        id: 100 + index,
        body: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contents(index)} >>`,
      })),
    ])
  const stampAll = (template: Uint8Array, count: number) =>
    renderPdf({
      template,
      data: {},
      overlays: Array.from({ length: count }, (_, index) => ({ page: index + 1, x: 20, y: 20, text: 'TEST' })),
    })
  const lines = (bytes: number) => '0 0 m 1 1 l S\n'.repeat(bytes / 14)

  it('is done once for a stream that many pages share', async () => {
    const shared = pages(400, () => '4 0 R', [streamObject(4, lines(2_000_000))])
    expect(await millisecondsFor(() => stampAll(shared, 400))).toBeLessThan(1_500)
  })

  it('counts content that is not compressed, each time it is read', async () => {
    const model = await PdfModel.load(pages(1, () => '4 0 R', [streamObject(4, lines(20_000_000))]))
    const record = model.objects.get(4)!
    const read = () => model.decode(model.dict(record.value)!, record.stream!)
    for (let times = 0; times < 16; times++) read()
    expect(read).toThrow(PdfLimitError)
  })

  it('refuses a stream that grows past its size in the filter after compression', async () => {
    const zeroGroups = deflateSync(new Uint8Array(17 * 1024 * 1024).fill(0x7a))
    const file = pages(1, () => '4 0 R', [streamObject(4, zeroGroups, '/Filter [/FlateDecode /ASCII85Decode]')])
    await expect(pageTextRuns(file)).rejects.toThrow(PdfLimitError)
  })

  it('ends where compressed data ends, whatever follows it', async () => {
    const tail = Buffer.concat([deflateSync(Buffer.from('BT ET')), Buffer.alloc(40_000_000, 0x41)])
    const file = pages(1, () => '4 0 R', [streamObject(4, tail, '/Filter /FlateDecode')])
    expect(await millisecondsFor(() => pageTextRuns(file))).toBeLessThan(1_500)
  })

  it('reads compressed data whose blocks are stored as they are', async () => {
    const stored = deflateSync(Buffer.from(`${' '.repeat(400_000)}BT /F1 9 Tf (Hi) Tj ET`), { level: 0 })
    const file = assemblePdf([
      ...catalog,
      page('/Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >>'),
      streamObject(4, stored, '/Filter /FlateDecode'),
      { id: 5, body: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>' },
    ])
    expect((await pageTextRuns(file))[0]?.runs.map((run) => run.text)).toEqual(['Hi'])
  })

  it('refuses compressed data that is cut off', async () => {
    const cut = deflateSync(Buffer.from(lines(200_000))).subarray(0, 200)
    await expect(
      pageTextRuns(pages(1, () => '4 0 R', [streamObject(4, cut, '/Filter /FlateDecode')])),
    ).rejects.toThrow()
  })

  it('may hold more than 256 MiB when the file is large itself', () => {
    const large = new ReadBudget(100 * 1024 * 1024)
    expect(() => large.spendDecoded(300 * 1024 * 1024)).not.toThrow()
    expect(() => new ReadBudget(1024).spendDecoded(300 * 1024 * 1024)).toThrow(PdfLimitError)
    expect(() => large.spendDecoded(2_000 * 1024 * 1024)).toThrow(PdfLimitError)
  })

  it('refuses to stamp a page past the limit, and never stamps it in the wrong place', async () => {
    const full = deflateSync(new Uint8Array(60 * 1024 * 1024).fill(0x20))
    const last = deflateSync(Buffer.from('.5 0 0 .5 0 0 cm q'))
    const file = pages(6, (index) => `${4 + index} 0 R`, [
      ...[4, 5, 6, 7, 8].map((id) => streamObject(id, full, '/Filter /FlateDecode')),
      streamObject(9, last, '/Filter /FlateDecode'),
    ])
    await expect(stampAll(file, 6)).rejects.toThrow(PdfLimitError)
  }, 30_000)
})

describe('stream filters', () => {
  const row = (tag: number, bytes: number[]) => [tag, ...bytes]
  const text = 'BT /F1 9 Tf 10 10 Td (Hi) Tj ET '
  const up = Uint8Array.from(
    [...text].reduce<number[]>((rows, _char, index, all) => {
      if (index % 8 !== 0) return rows
      const current = all.slice(index, index + 8).map((item) => item.charCodeAt(0))
      const above =
        index === 0 ? Array<number>(8).fill(0) : all.slice(index - 8, index).map((item) => item.charCodeAt(0))
      return [
        ...rows,
        ...row(
          2,
          current.map((value, at) => (value - above[at]!) & 255),
        ),
      ]
    }, []),
  )
  const base85 = (bytes: Uint8Array) => {
    let written = ''
    for (let offset = 0; offset < bytes.length; offset += 4) {
      const group = [0, 1, 2, 3].map((index) => bytes[offset + index] ?? 0)
      const count = Math.min(4, bytes.length - offset)
      let value = group.reduce((total, byte) => total * 256 + byte, 0)
      const digits = Array.from({ length: 5 }, () => {
        const digit = String.fromCharCode(33 + (value % 85))
        value = Math.floor(value / 85)
        return digit
      }).reverse()
      written += count === 4 && group.every((byte) => byte === 0) ? 'z\n' : digits.slice(0, count + 1).join('')
    }
    return `${written}~>`
  }
  const hex = (bytes: Uint8Array) => `${[...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')}>`

  it.each<[string, string | Uint8Array, string]>([
    ['one filter in an array', deflateSync(text), '/Filter [/FlateDecode]'],
    ['two filters in an array', hex(deflateSync(text)), '/Filter [/ASCIIHexDecode /FlateDecode]'],
    [
      'hexadecimal digits with an odd count and spaces',
      `${hex(Buffer.from(text)).slice(0, -2)} \n>`,
      '/Filter /ASCIIHexDecode',
    ],
    ['base 85 digits', base85(Buffer.from(`${text}\0\0\0\0\n`)), '/Filter /ASCII85Decode'],
    ['a predictor', deflateSync(up), '/Filter /FlateDecode /DecodeParms << /Predictor 12 /Columns 8 >>'],
    ['parameters in an array', deflateSync(up), '/Filter [/FlateDecode] /DecodeParms [<< /Predictor 12 /Columns 8 >>]'],
  ])('reads content written with %s', async (_case, stream, entries) => {
    const file = assemblePdf([
      ...catalog,
      page('/Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >>'),
      streamObject(4, stream, entries),
      { id: 5, body: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>' },
    ])
    expect((await pageTextRuns(file))[0]?.runs.map((run) => run.text)).toEqual(['Hi'])
  })
})

describe('selecting pages', () => {
  it('ends when the form field tree runs in a circle', async () => {
    const circle = rawFormPdf(['/T (a) /Kids [11 0 R]', '/T (b) /Kids [10 0 R]'], { roots: [10], annotations: [] })
    expect((await inspectPdf(await selectPdfPages(circle, [1]))).pageCount).toBe(1)
    expect(
      (
        await inspectPdf(
          await selectPdfPages(
            pagePdf([
              [10, 10],
              [20, 20],
            ]),
            [2],
          ),
        )
      ).pages[0]?.width,
    ).toBe(20)
  })
})
