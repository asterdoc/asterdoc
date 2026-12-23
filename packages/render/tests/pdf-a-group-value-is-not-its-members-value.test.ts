import { describe, expect, it } from 'vitest'
import { extractPdfData, flattenPdf, inspectAcroFormFields, pageTextRuns, renderPdf } from '../src/pdf'
import { rawFormPdf } from './pdf-fixtures'

const COMBO = 1 << 17
const at = (y: number) => `/Subtype /Widget /Rect [20 ${y} 200 ${y + 20}] /P 3 0 R`
const form = { kind: 'form', name: 'f', fields: { a: { type: 'text' } } } as never
const bindings = { 'group.a': 'a' }
const inGroup = (group: string, field: string, between: string[] = []) => {
  const chain = [`/T (group) ${group}`, ...between]
  return rawFormPdf(
    [...chain.map((entries, index) => `${entries} /Kids [${index + 11} 0 R]`), `/T (a) ${field} ${at(20)}`],
    { roots: [10], annotations: [10 + chain.length] },
  )
}

async function readings(template: Uint8Array) {
  const kept = await renderPdf({
    template,
    data: { fields: { a: 'New' } },
    form,
    bindings,
    preserveWhenFilled: new Set(['group.a']),
  })
  const [runs] = await pageTextRuns(await flattenPdf(template))
  return {
    inspected: (await inspectAcroFormFields(template))[0]?.value,
    extracted: (await extractPdfData({ pdf: template, form, bindings })).data.fields?.a,
    printed: runs!.runs.map((run) => run.text).join(''),
    afterRefill: (await inspectAcroFormFields(kept))[0]?.value,
  }
}

const EMPTY = { inspected: undefined, extracted: undefined, printed: '', afterRefill: 'New' }

describe('the value of a text field in a group', () => {
  it.each([
    ['a name on a group that is no field', inGroup('/V /1', '/FT /Tx')],
    ['a text on a group that is no field', inGroup('/V (From the group)', '/FT /Tx')],
    ['a value on a group of another kind of field', inGroup('/FT /Btn /V (On)', '/FT /Tx')],
    [
      'a value above a group that has one of its own',
      inGroup('/FT /Tx /V (Far)', '/FT /Tx', ['/T (b) /FT /Btn /V /1']),
    ],
  ])('is not %s', async (_case, template) => {
    const name = (await inspectAcroFormFields(template))[0]!.name
    if (name === 'group.a') expect(await readings(template)).toEqual(EMPTY)
    else expect((await inspectAcroFormFields(template))[0]?.value).toBeUndefined()
  })

  it('is the value of the field it belongs to', async () => {
    expect(await readings(inGroup('/FT /Tx /V (From above)', ''))).toEqual({
      inspected: 'From above',
      extracted: 'From above',
      printed: 'From above',
      afterRefill: 'From above',
    })
  })
})

describe('a name stored as the value of a field that holds text', () => {
  it('is no value of a text field', async () => {
    expect(await readings(inGroup('', '/FT /Tx /V /Yes'))).toEqual(EMPTY)
  })

  it('is no value of a dropdown', async () => {
    const template = rawFormPdf([`/T (a) /FT /Ch /Ff ${COMBO} /Opt [(CA) (NY)] /V /CA ${at(20)}`])
    expect((await inspectAcroFormFields(template))[0]?.value).toEqual([])
    expect((await pageTextRuns(await flattenPdf(template)))[0]?.runs).toEqual([])
    const filled = await renderPdf({
      template,
      data: { fields: { a: 'NY' } },
      form,
      preserveWhenFilled: new Set(['a']),
    })
    expect((await inspectAcroFormFields(filled))[0]?.value).toEqual(['NY'])
  })
})
