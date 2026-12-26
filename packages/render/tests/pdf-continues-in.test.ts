import { describe, expect, it } from 'vitest'
import type { Form } from '@asterdoc/types'
import {
  checkPdfBindingFit,
  extractPdfData,
  flattenPdf,
  inspectAcroFormFields,
  parseBindings,
  pdfBindingPages,
  pdfBoxCapacities,
  PdfBindingKeyError,
  PdfBindingSyntaxError,
  PdfFieldFillError,
  pdfPrintFailures,
  readPdfPrintProfile,
  renderPdf,
} from '../src/pdf'
import { acroFieldsPdf, acroFormPdf, assemblePdf, type FixtureField } from './pdf-fixtures'
import { textItemsWithPdfjs, type PdfjsTextItem } from './pdfjs-reference'

const MULTILINE = 1 << 12
const PASSWORD = 1 << 13
const COMB = 1 << 24

const inside = (item: PdfjsTextItem, [left, bottom, right, top]: FixtureField['rect']) =>
  item.x >= left - 0.01 && item.x + item.width <= right + 0.01 && item.y >= bottom && item.y <= top

const field = (overrides: Partial<FixtureField> & Pick<FixtureField, 'name'>): FixtureField => ({
  rect: [100, 600, 300, 616],
  da: '/Helv 10 Tf 0 g',
  ...overrides,
})

const makeForm = (maxLength?: number): Form => ({
  kind: 'form',
  name: 'chain-test',
  version: '1.0.0',
  title: 'Chain Test',
  fields: {
    explanation: {
      type: 'text',
      label: 'Explanation',
      ...(maxLength !== undefined && { maxLength }),
    },
    title: { type: 'text', label: 'Title' },
    detail: { type: 'text', label: 'Detail' },
  },
})

function multiWidgetTargetPdf(): Uint8Array {
  return assemblePdf([
    { id: 1, body: '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R 5 0 R] /DA (/Helv 10 Tf 0 g) >> >>' },
    { id: 2, body: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
    { id: 3, body: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [4 0 R 6 0 R 7 0 R] >>' },
    {
      id: 4,
      body: '<< /Type /Annot /Subtype /Widget /FT /Tx /T (line1) /Rect [100 660 260 676] /DA (/Helv 10 Tf 0 g) /P 3 0 R >>',
    },
    { id: 5, body: '<< /FT /Tx /T (line2) /DA (/Helv 10 Tf 0 g) /Kids [6 0 R 7 0 R] >>' },
    { id: 6, body: '<< /Type /Annot /Subtype /Widget /Rect [100 640 400 656] /Parent 5 0 R /P 3 0 R >>' },
    { id: 7, body: '<< /Type /Annot /Subtype /Widget /Rect [100 620 160 636] /Parent 5 0 R /P 3 0 R >>' },
  ])
}

describe('continuesIn PDF bindings', () => {
  const stackedRects: Record<string, FixtureField['rect']> = {
    line1: [100, 660, 260, 676],
    line2: [100, 640, 260, 656],
    line3: [100, 620, 260, 636],
  }
  const stackedPdf = () =>
    acroFieldsPdf([
      field({ name: 'line1', rect: stackedRects.line1! }),
      field({ name: 'line2', rect: stackedRects.line2! }),
      field({ name: 'line3', rect: stackedRects.line3! }),
    ])

  it('flows a long value across stacked single-line boxes at one uniform size and extracts it back losslessly with empty unbound', async () => {
    const form = makeForm()
    const bindings = { line1: { path: 'explanation', continuesIn: ['line2', 'line3'] } }
    const value =
      'Three retail hardware stores owned equally by the same group; shared centralized purchasing, accounting, HR, and IT systems.'
    const filled = await renderPdf({
      template: stackedPdf(),
      form,
      data: { explanation: value },
      bindings,
    })

    const inspected = new Map((await inspectAcroFormFields(filled)).map((entry) => [entry.name, entry.value]))
    const p1 = String(inspected.get('line1') ?? '')
    const p2 = String(inspected.get('line2') ?? '')
    const p3 = String(inspected.get('line3') ?? '')
    expect(p1.length).toBeGreaterThan(0)
    expect(p2.length).toBeGreaterThan(0)
    expect(`${p1}${p2}${p3}`).toBe(value)

    const items = await textItemsWithPdfjs(await flattenPdf(filled))
    expect(items.length).toBeGreaterThanOrEqual(2)
    const sizes = items.map((item) => item.size)
    for (const size of sizes) expect(size).toBeCloseTo(sizes[0]!, 3)
    expect(items.every((item) => Object.values(stackedRects).some((rect) => inside(item, rect)))).toBe(true)

    const extracted = await extractPdfData({ pdf: filled, form, bindings })
    expect(extracted.data.fields?.explanation).toBe(value)
    expect(extracted.report.unbound).toEqual([])
    const entry = extracted.report.entries.find((item) => item.path === 'explanation')
    expect(entry?.status).toBe('recovered')
    expect(entry?.lossy).toBe(false)
    expect(entry?.sources.map((source) => source.field)).toEqual(['line1', 'line2', 'line3'])
  })

  it('preserves soft wraps in a multi-line box without injecting newlines and reads back with lossy: false', async () => {
    const template = acroFieldsPdf([
      field({ name: 'box1', rect: [100, 620, 260, 660], flags: MULTILINE }),
      field({ name: 'box2', rect: [100, 595, 260, 611] }),
    ])
    const form = makeForm()
    const bindings = { box1: { path: 'explanation', continuesIn: ['box2'] } }
    const value =
      'Three retail hardware stores owned equally by partners across three neighboring municipalities in Ohio.'
    const filled = await renderPdf({ template, form, data: { explanation: value }, bindings })

    const inspected = new Map((await inspectAcroFormFields(filled)).map((entry) => [entry.name, entry.value]))
    expect(String(inspected.get('box1') ?? '')).not.toContain('\n')
    expect(`${inspected.get('box1') ?? ''}${inspected.get('box2') ?? ''}`).toBe(value)

    const extracted = await extractPdfData({ pdf: filled, form, bindings })
    expect(extracted.data.fields?.explanation).toBe(value)
    expect(extracted.report.unbound).toEqual([])
    const entry = extracted.report.entries.find((item) => item.path === 'explanation')
    expect(entry?.status).toBe('recovered')
    expect(entry?.lossy).toBe(false)
  })

  it('moves a whole word out of a narrow stub box instead of splitting it across boxes', async () => {
    const template = acroFieldsPdf([
      field({ name: 'stub', rect: [300, 660, 330, 676] }),
      field({ name: 'full1', rect: [72, 640, 300, 656] }),
    ])
    const form = makeForm()
    const bindings = { stub: { path: 'explanation', continuesIn: ['full1'] } }
    const value = 'International shipping'
    const filled = await renderPdf({ template, form, data: { explanation: value }, bindings })

    const inspected = new Map((await inspectAcroFormFields(filled)).map((entry) => [entry.name, entry.value]))
    expect(inspected.get('stub')).toBe('')
    expect(inspected.get('full1')).toBe('International shipping')

    const extracted = await extractPdfData({ pdf: filled, form, bindings })
    expect(extracted.data.fields?.explanation).toBe(value)
    expect(extracted.report.unbound).toEqual([])
    expect(extracted.report.entries.find((item) => item.path === 'explanation')?.lossy).toBe(false)
  })

  it('never splits a long unbroken token across single-line boxes, and hard-wraps inside one multi-line box losslessly', async () => {
    const url = 'https://example.com/very/long/path/without/any/spaces/at/all/for/testing'
    const form = makeForm()

    const singleLine = acroFieldsPdf([
      field({ name: 'l1', rect: [100, 660, 220, 676] }),
      field({ name: 'l2', rect: [100, 640, 220, 656] }),
    ])
    const singleErr = await renderPdf({
      template: singleLine,
      form,
      data: { explanation: url },
      bindings: { l1: { path: 'explanation', continuesIn: ['l2'] } },
    }).then(
      () => undefined,
      (error: unknown) => error,
    )
    expect(singleErr).toBeInstanceOf(PdfFieldFillError)

    const multiLine = acroFieldsPdf([
      field({ name: 'm1', rect: [100, 610, 240, 676], flags: MULTILINE }),
      field({ name: 'm2', rect: [100, 585, 240, 601] }),
    ])
    const filled = await renderPdf({
      template: multiLine,
      form,
      data: { explanation: url },
      bindings: { m1: { path: 'explanation', continuesIn: ['m2'] } },
    })
    const extracted = await extractPdfData({
      pdf: filled,
      form,
      bindings: { m1: { path: 'explanation', continuesIn: ['m2'] } },
    })
    expect(extracted.data.fields?.explanation).toBe(url)
    expect(extracted.report.entries.find((item) => item.path === 'explanation')?.lossy).toBe(false)
  })

  it('preserves explicit newlines, leading spaces, double spaces, and U+2011 hyphens losslessly', async () => {
    const form = makeForm()
    const bindings = { line1: { path: 'explanation', continuesIn: ['line2', 'line3'] } }

    for (const value of [
      'one\ntwo',
      '  leading spaces stay intact across boxes when text wraps cleanly',
      'alpha  beta  gamma  delta  epsilon  zeta  eta  theta',
      'co\u2011operative enterprise operating across multiple states',
    ]) {
      const filled = await renderPdf({
        template: stackedPdf(),
        form,
        data: { explanation: value },
        bindings,
      })
      const extracted = await extractPdfData({ pdf: filled, form, bindings })
      expect(extracted.data.fields?.explanation).toBe(value)
      expect(extracted.report.unbound).toEqual([])
      const entry = extracted.report.entries.find((item) => item.path === 'explanation')
      expect(entry?.status).toBe('recovered')
      expect(entry?.lossy).toBe(false)
    }

    const twoBoxes = acroFieldsPdf([
      field({ name: 'l1', rect: [100, 660, 260, 676] }),
      field({ name: 'l2', rect: [100, 640, 260, 656] }),
    ])
    const threeLinesErr = await renderPdf({
      template: twoBoxes,
      form,
      data: { explanation: 'a\nb\nc' },
      bindings: { l1: { path: 'explanation', continuesIn: ['l2'] } },
    }).then(
      () => undefined,
      (error: unknown) => error,
    )
    expect(threeLinesErr).toBeInstanceOf(PdfFieldFillError)
  })

  it('marks hand-filled continuation boxes without boundary whitespace as lossy: true on extraction', async () => {
    const handFilled = acroFormPdf([
      { kind: 'text', name: 'line1', value: 'hello' },
      { kind: 'text', name: 'line2', value: 'world' },
      { kind: 'text', name: 'line3' },
    ])
    const form = makeForm()
    const bindings = { line1: { path: 'explanation', continuesIn: ['line2', 'line3'] } }
    const extracted = await extractPdfData({ pdf: handFilled, form, bindings })
    expect(extracted.data.fields?.explanation).toBe('hello world')
    expect(extracted.report.unbound).toEqual([])
    const entry = extracted.report.entries.find((item) => item.path === 'explanation')
    expect(entry?.status).toBe('recovered')
    expect(entry?.lossy).toBe(true)
  })

  it('respects per-box MaxLen without splitting words and counts kept separators against MaxLen', async () => {
    const cappedMulti = acroFieldsPdf([
      field({ name: 'm1', rect: [100, 610, 300, 660], flags: MULTILINE, maxLen: 14 }),
      field({ name: 'm2', rect: [100, 585, 300, 601] }),
    ])
    const form = makeForm()
    const bindings = { m1: { path: 'explanation', continuesIn: ['m2'] } }
    const filled = await renderPdf({
      template: cappedMulti,
      form,
      data: { explanation: 'alpha bravo charlie' },
      bindings,
    })
    const inspected = new Map((await inspectAcroFormFields(filled)).map((entry) => [entry.name, entry.value]))
    expect(inspected.get('m1')).toBe('alpha bravo ')
    expect(inspected.get('m2')).toBe('charlie')
    const extracted = await extractPdfData({ pdf: filled, form, bindings })
    expect(extracted.data.fields?.explanation).toBe('alpha bravo charlie')
    expect(extracted.report.entries.find((item) => item.path === 'explanation')?.lossy).toBe(false)

    const tightCap = acroFieldsPdf([
      field({ name: 'c1', rect: [100, 660, 300, 676], maxLen: 5 }),
      field({ name: 'c2', rect: [100, 640, 300, 656], maxLen: 5 }),
    ])
    const tightErr = await renderPdf({
      template: tightCap,
      form,
      data: { explanation: 'alpha bravo' },
      bindings: { c1: { path: 'explanation', continuesIn: ['c2'] } },
    }).then(
      () => undefined,
      (error: unknown) => error,
    )
    expect(tightErr).toBeInstanceOf(PdfFieldFillError)
  })

  it('preserves a filled continuation box under preserveWhenFilled even when the primary box is empty', async () => {
    const existing = acroFormPdf([
      { kind: 'text', name: 'line1' },
      { kind: 'text', name: 'line2', value: 'SIGNED CONTINUATION' },
    ])
    const form = makeForm()
    const bindings = { line1: { path: 'explanation', continuesIn: ['line2'] } }
    const rendered = await renderPdf({
      template: existing,
      form,
      data: { explanation: 'short replacement' },
      bindings,
      preserveWhenFilled: new Set(['line1']),
    })
    const inspected = new Map((await inspectAcroFormFields(rendered)).map((entry) => [entry.name, entry.value]))
    expect(inspected.get('line1')).toBeUndefined()
    expect(inspected.get('line2')).toBe('SIGNED CONTINUATION')
  })

  it('reports not_recoverable under allowMissingFields when a continuation target is missing from a filled chain', async () => {
    const truncatedPdf = acroFormPdf([
      { kind: 'text', name: 'line1', value: 'Partial text ' },
      { kind: 'text', name: 'other', value: 'Keep' },
    ])
    const form = makeForm()
    const bindings = {
      line1: { path: 'explanation', continuesIn: ['line2'] },
      other: 'title',
    }
    const extracted = await extractPdfData({ pdf: truncatedPdf, form, bindings, allowMissingFields: true })
    expect(extracted.data.fields?.explanation).toBeUndefined()
    expect(extracted.data.fields?.title).toBe('Keep')
    const entry = extracted.report.entries.find((item) => item.path === 'explanation')
    expect(entry?.status).toBe('not_recoverable')
    expect(entry?.reason).toContain('line2')
  })

  it('refuses multi-widget targets and checkbox primaries in both renderPdf and pdfPrintFailures', async () => {
    const form = makeForm()
    const multiBindings = { line1: { path: 'explanation', continuesIn: ['line2'] } }
    const multiTemplate = multiWidgetTargetPdf()
    const multiRenderErr = await renderPdf({
      template: multiTemplate,
      form,
      data: { explanation: 'Hello' },
      bindings: multiBindings,
    }).then(
      () => undefined,
      (error: unknown) => error,
    )
    expect(multiRenderErr).toBeInstanceOf(PdfFieldFillError)

    const multiProfile = await readPdfPrintProfile({ template: multiTemplate, form, bindings: multiBindings })
    expect(pdfPrintFailures(multiProfile, { data: { explanation: 'Hello' } })).toHaveLength(1)

    const checkboxPrimary = acroFieldsPdf([
      field({ name: 'cb1', type: 'Btn', rect: [100, 660, 114, 674] }),
      field({ name: 'line2', rect: stackedRects.line2! }),
    ])
    const cbBindings = { cb1: { path: 'explanation', continuesIn: ['line2'] } }
    const cbRenderErr = await renderPdf({
      template: checkboxPrimary,
      form,
      data: { explanation: 'Hello' },
      bindings: cbBindings,
    }).then(
      () => undefined,
      (error: unknown) => error,
    )
    expect(cbRenderErr).toBeInstanceOf(PdfFieldFillError)

    const cbProfile = await readPdfPrintProfile({ template: checkboxPrimary, form, bindings: cbBindings })
    expect(pdfPrintFailures(cbProfile, { data: { explanation: 'Hello' } })).toHaveLength(1)
  })

  it('checks combined MaxLen properly and avoids false warnings on partially capped chains', async () => {
    const bothCapped = acroFieldsPdf([
      field({ name: 'line1', rect: [100, 660, 300, 676], maxLen: 20 }),
      field({ name: 'line2', rect: [100, 640, 300, 656], maxLen: 20 }),
    ])
    const bindings = { line1: { path: 'explanation', continuesIn: ['line2'] } }

    const overCap = await checkPdfBindingFit({ template: bothCapped, form: makeForm(500), bindings })
    expect(overCap).toHaveLength(1)
    expect(overCap[0]!.reason).toBe('max-length')
    expect(overCap[0]!.limit).toBe(40)

    const firstOnlyCapped = acroFieldsPdf([
      field({ name: 'line1', rect: [100, 660, 300, 676], maxLen: 20 }),
      field({ name: 'line2', rect: [100, 640, 300, 656] }),
    ])
    expect(await checkPdfBindingFit({ template: firstOnlyCapped, form: makeForm(), bindings })).toEqual([])

    const overflowIssues = await checkPdfBindingFit({
      template: stackedPdf(),
      form: makeForm(500),
      bindings: { line1: { path: 'explanation', continuesIn: ['line2', 'line3'] } },
    })
    expect(overflowIssues[0]!.message).toContain('chain of 3 boxes')
  })

  it('records all chain boxes in sources when recovering a bound defs.* fallback', async () => {
    const form: Form = {
      kind: 'form',
      name: 'def-chain',
      version: '1.0.0',
      title: 'Def Chain',
      fields: {
        explanation: { type: 'text', label: 'Explanation' },
      },
      defs: {
        explanationCopy: { type: 'string', value: 'fields.explanation' },
      },
    }
    const bindings = { line1: { path: 'defs.explanationCopy', continuesIn: ['line2', 'line3'] } }
    const value =
      'Three retail hardware stores owned equally by partners across three neighboring municipalities in Ohio.'
    const filled = await renderPdf({
      template: stackedPdf(),
      form,
      data: { defs: { explanationCopy: value } },
      bindings,
    })
    const extracted = await extractPdfData({ pdf: filled, form, bindings })
    expect(extracted.data.fields?.explanation).toBe(value)
    const entry = extracted.report.entries.find((item) => item.path === 'explanation')
    expect(entry?.status).toBe('recovered')
    expect(entry?.lossy).toBe(false)
    expect(entry?.sources.map((s) => s.field)).toEqual(['line1', 'line2', 'line3'])
  })

  it('leaves trailing continuation boxes empty when a short value fits in the first box', async () => {
    const form = makeForm()
    const bindings = { line1: { path: 'explanation', continuesIn: ['line2', 'line3'] } }
    const filled = await renderPdf({
      template: stackedPdf(),
      form,
      data: { explanation: 'Short note.' },
      bindings,
    })
    const inspected = new Map((await inspectAcroFormFields(filled)).map((entry) => [entry.name, entry.value]))
    expect(inspected.get('line1')).toBe('Short note.')
    expect(inspected.get('line2')).toBe('')
    expect(inspected.get('line3')).toBe('')
    const extracted = await extractPdfData({ pdf: filled, form, bindings })
    expect(extracted.data.fields?.explanation).toBe('Short note.')
    expect(extracted.report.unbound).toEqual([])
  })

  it('measures combined chain capacity, print failures, binding fit, and pages across the chain', async () => {
    const template = stackedPdf()
    const bindings = { line1: { path: 'explanation', continuesIn: ['line2', 'line3'] } }
    const singleBindings = { line1: 'explanation' }

    const singleProfile = await readPdfPrintProfile({ template, form: makeForm(), bindings: singleBindings })
    const chainProfile = await readPdfPrintProfile({ template, form: makeForm(), bindings })
    const [singleCap] = pdfBoxCapacities(singleProfile)
    const [chainCap] = pdfBoxCapacities(chainProfile)
    expect(chainCap!.lines).toBe(3)
    expect(chainCap!.characters).toBeGreaterThan(singleCap!.characters * 2)
    expect(chainCap!.charactersAtMinimum).toBeGreaterThan(singleCap!.charactersAtMinimum * 2)

    const medium = 'Qualified trade or business description spanning multiple lines cleanly across boxes.'
    expect(pdfPrintFailures(chainProfile, { data: { explanation: medium } })).toEqual([])
    expect(pdfPrintFailures(chainProfile, { data: { explanation: 'word '.repeat(200) } })).toHaveLength(1)

    const fit75 = await checkPdfBindingFit({ template, form: makeForm(75), bindings })
    expect(fit75.filter((issue) => issue.severity === 'error')).toEqual([])
    expect(await checkPdfBindingFit({ template, form: makeForm(25), bindings })).toEqual([])

    const pages = await pdfBindingPages({ template, bindings })
    expect(pages.get('explanation')).toEqual([1])
  })

  it('supports template bindings with continuesIn on render and extraction', async () => {
    const form = makeForm()
    const bindings = {
      line1: { template: '{{fields.title}}: {{fields.detail}}', continuesIn: ['line2', 'line3'] },
    }
    const data = {
      title: 'Soil remediation',
      detail: 'Deducted $42,500 as ordinary business expense under Rev. Rul. 94-38 rather than capitalized.',
    }
    const filled = await renderPdf({ template: stackedPdf(), form, data, bindings })
    const extracted = await extractPdfData({ pdf: filled, form, bindings })
    expect(extracted.data.fields?.title).toBe(data.title)
    expect(extracted.data.fields?.detail).toBe(data.detail)
    expect(extracted.report.unbound).toEqual([])
  })

  it('rejects invalid continuesIn declarations and non-text or comb targets', async () => {
    expect(() => parseBindings({ line1: { path: 'explanation', continuesIn: [] } })).toThrow(PdfBindingSyntaxError)
    expect(() => parseBindings({ line1: { path: 'explanation', continuesIn: ['line1'] } })).toThrow(
      PdfBindingSyntaxError,
    )
    expect(() => parseBindings({ line1: { path: 'explanation', continuesIn: ['line2', 'line2'] } })).toThrow(
      PdfBindingSyntaxError,
    )
    expect(() =>
      parseBindings({
        line1: { path: 'explanation', continuesIn: ['line2'] },
        line2: 'title',
      }),
    ).toThrow(PdfBindingSyntaxError)
    expect(() =>
      parseBindings({
        line1: { path: 'explanation', continuesIn: ['shared'] },
        line2: { path: 'title', continuesIn: ['shared'] },
      }),
    ).toThrow(PdfBindingSyntaxError)
    expect(() => parseBindings({ line1: { path: 'explanation:1', continuesIn: ['line2'] } })).toThrow(
      PdfBindingSyntaxError,
    )

    const missingTarget = await renderPdf({
      template: stackedPdf(),
      form: makeForm(),
      data: { explanation: 'Hello' },
      bindings: { line1: { path: 'explanation', continuesIn: ['doesNotExist'] } },
    }).then(
      () => undefined,
      (error: unknown) => error,
    )
    expect(missingTarget).toBeInstanceOf(PdfBindingKeyError)

    const combTemplate = acroFieldsPdf([
      field({ name: 'line1', rect: stackedRects.line1! }),
      field({ name: 'line2', rect: stackedRects.line2!, flags: COMB, maxLen: 10 }),
    ])
    const combErr = await renderPdf({
      template: combTemplate,
      form: makeForm(),
      data: { explanation: 'Hello' },
      bindings: { line1: { path: 'explanation', continuesIn: ['line2'] } },
    }).then(
      () => undefined,
      (error: unknown) => error,
    )
    expect(combErr).toBeInstanceOf(PdfFieldFillError)
  })

  it('round-trips whitespace-only continuation boxes without data loss or false lossy', async () => {
    const mlSl = acroFieldsPdf([
      field({ name: 'ml', rect: [72, 620, 540, 650], flags: MULTILINE }),
      field({ name: 'sl', rect: [72, 595, 540, 611] }),
    ])
    const form = makeForm()
    const mlSlBindings = { ml: { path: 'explanation', continuesIn: ['sl'] } }
    const filled1 = await renderPdf({
      template: mlSl,
      form,
      data: { explanation: '\n\nSecond paragraph.' },
      bindings: mlSlBindings,
    })
    const ext1 = await extractPdfData({ pdf: filled1, form, bindings: mlSlBindings })
    expect(ext1.data.fields?.explanation).toBe('\n\nSecond paragraph.')
    expect(ext1.report.entries.find((item) => item.path === 'explanation')?.lossy).toBe(false)

    const slMlSl = acroFieldsPdf([
      field({ name: 'sl1', rect: [72, 660, 540, 676] }),
      field({ name: 'ml', rect: [72, 620, 540, 650], flags: MULTILINE }),
      field({ name: 'sl2', rect: [72, 595, 540, 611] }),
    ])
    const slMlSlBindings = { sl1: { path: 'explanation', continuesIn: ['ml', 'sl2'] } }
    const filled2 = await renderPdf({
      template: slMlSl,
      form,
      data: { explanation: 'First paragraph.\n\n\nSecond paragraph.' },
      bindings: slMlSlBindings,
    })
    const ext2 = await extractPdfData({ pdf: filled2, form, bindings: slMlSlBindings })
    expect(ext2.data.fields?.explanation).toBe('First paragraph.\n\n\nSecond paragraph.')
    expect(ext2.report.entries.find((item) => item.path === 'explanation')?.lossy).toBe(false)

    const tmplBindings = {
      sl1: { template: '{{fields.explanation}}\n\n\n{{fields.title}}', continuesIn: ['ml', 'sl2'] },
    }
    const filled3 = await renderPdf({
      template: slMlSl,
      form,
      data: { explanation: 'First', title: 'Second' },
      bindings: tmplBindings,
    })
    const ext3 = await extractPdfData({ pdf: filled3, form, bindings: tmplBindings })
    expect(ext3.data.fields?.explanation).toBe('First')
    expect(ext3.data.fields?.title).toBe('Second')
    expect(ext3.report.entries.find((item) => item.path === 'explanation')?.lossy).toBe(false)
    expect(ext3.report.entries.find((item) => item.path === 'title')?.lossy).toBe(false)

    const capSl = acroFieldsPdf([
      field({ name: 'c1', rect: [100, 660, 260, 676], maxLen: 5 }),
      field({ name: 'c2', rect: [100, 640, 260, 656] }),
    ])
    const capBindings = { c1: { path: 'explanation', continuesIn: ['c2'] } }
    const filled4 = await renderPdf({
      template: capSl,
      form,
      data: { explanation: 'hello ' },
      bindings: capBindings,
    })
    const ext4 = await extractPdfData({ pdf: filled4, form, bindings: capBindings })
    expect(ext4.data.fields?.explanation).toBe('hello ')
    expect(ext4.report.entries.find((item) => item.path === 'explanation')?.lossy).toBe(false)
  })

  it('spills a trailing separator cleanly when a multi-line box hits MaxLen', async () => {
    const mlCap = acroFieldsPdf([
      field({ name: 'ml', rect: [72, 620, 540, 650], flags: MULTILINE, maxLen: 5 }),
      field({ name: 'sl', rect: [72, 595, 540, 611] }),
    ])
    const form = makeForm()
    const bindings = { ml: { path: 'explanation', continuesIn: ['sl'] } }
    const filled = await renderPdf({ template: mlCap, form, data: { explanation: 'hello ' }, bindings })
    const ext = await extractPdfData({ pdf: filled, form, bindings })
    expect(ext.data.fields?.explanation).toBe('hello ')
    expect(ext.report.entries.find((item) => item.path === 'explanation')?.lossy).toBe(false)
  })

  it('refuses password fields in continuesIn on both renderPdf and pdfPrintFailures', async () => {
    const pwTemplate = acroFieldsPdf([
      field({ name: 'p1', rect: stackedRects.line1!, flags: PASSWORD }),
      field({ name: 'p2', rect: stackedRects.line2! }),
    ])
    const form = makeForm()
    const bindings = { p1: { path: 'explanation', continuesIn: ['p2'] } }
    const renderErr = await renderPdf({
      template: pwTemplate,
      form,
      data: { explanation: 'secret' },
      bindings,
    }).then(
      () => undefined,
      (error: unknown) => error,
    )
    expect(renderErr).toBeInstanceOf(PdfFieldFillError)
    const profile = await readPdfPrintProfile({ template: pwTemplate, form, bindings })
    expect(pdfPrintFailures(profile, { data: { explanation: 'secret' } })).toHaveLength(1)
  })

  it('classifies lookalike Unicode breaks and spaces before splitting words, and preserves post-break indentation', async () => {
    const form = makeForm()
    const twoBoxes = acroFieldsPdf([
      field({ name: 'l1', rect: [72, 660, 400, 676] }),
      field({ name: 'l2', rect: [72, 640, 400, 656] }),
    ])
    const bindings = { l1: { path: 'explanation', continuesIn: ['l2'] } }

    const u2028 = 'one\u2028two'
    const filledBreak = await renderPdf({ template: twoBoxes, form, data: { explanation: u2028 }, bindings })
    const inspectedBreak = new Map((await inspectAcroFormFields(filledBreak)).map((entry) => [entry.name, entry.value]))
    expect(inspectedBreak.get('l1')).toBe('one\u2028')
    expect(inspectedBreak.get('l2')).toBe('two')
    const extBreak = await extractPdfData({ pdf: filledBreak, form, bindings })
    expect(extBreak.data.fields?.explanation).toBe(u2028)
    expect(extBreak.report.entries.find((item) => item.path === 'explanation')?.lossy).toBe(false)

    const enSpaceWords = Array.from({ length: 14 }, (_, i) => `word${i + 1}`).join('\u2002')
    const filledSpaces = await renderPdf({ template: twoBoxes, form, data: { explanation: enSpaceWords }, bindings })
    const extSpaces = await extractPdfData({ pdf: filledSpaces, form, bindings })
    expect(extSpaces.data.fields?.explanation).toBe(enSpaceWords)
    expect(extSpaces.report.entries.find((item) => item.path === 'explanation')?.lossy).toBe(false)

    const indented = 'one\n   two'
    const filledIndent = await renderPdf({ template: twoBoxes, form, data: { explanation: indented }, bindings })
    const indentItems = await textItemsWithPdfjs(await flattenPdf(filledIndent))
    const twoItem = indentItems.find((item) => item.text.includes('two'))
    expect(twoItem?.x).toBeGreaterThan(75)
    const extIndent = await extractPdfData({ pdf: filledIndent, form, bindings })
    expect(extIndent.data.fields?.explanation).toBe(indented)
    expect(extIndent.report.entries.find((item) => item.path === 'explanation')?.lossy).toBe(false)
  })

  it('falls back to wrapping inside a narrow multi-line box when skipping it would overflow the chain', async () => {
    const template = acroFieldsPdf([
      field({ name: 'narrowMl', rect: [72, 600, 120, 676], flags: MULTILINE }),
      field({ name: 'wideSl', rect: [72, 575, 220, 591] }),
    ])
    const form = makeForm()
    const bindings = { narrowMl: { path: 'explanation', continuesIn: ['wideSl'] } }
    const value = 'Supercalifragilisticexpialidocious followed by extra words that fill the second box completely'
    const filled = await renderPdf({ template, form, data: { explanation: value }, bindings })
    const ext = await extractPdfData({ pdf: filled, form, bindings })
    expect(ext.data.fields?.explanation).toBe(value)
    expect(ext.report.entries.find((item) => item.path === 'explanation')?.lossy).toBe(false)
  })
})
