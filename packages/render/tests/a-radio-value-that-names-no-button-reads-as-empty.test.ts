import type { Form } from '@asterdoc/types'
import { describe, expect, it } from 'vitest'
import { extractPdfData, inspectAcroFormFields, renderPdf } from '../src/pdf'
import { assemblePdf } from './pdf-fixtures'

interface RadioPdf {
  stored?: string
  shown?: string
  states?: Array<string | undefined>
  optionTexts?: string[]
}

function radioPdf({ stored, shown, states = ['0', '1'], optionTexts }: RadioPdf): Uint8Array {
  const value = stored === undefined ? '' : ` /V ${stored}`
  const texts = optionTexts === undefined ? '' : ` /Opt [${optionTexts.map((text) => `(${text})`).join(' ')}]`
  const button = (state: string | undefined, index: number) => {
    const appearance = state === undefined ? '' : ` /AP << /N << /Off null /${state} null >> >>`
    const current = state !== undefined && state === shown ? state : 'Off'
    return `<< /Parent 4 0 R /Subtype /Widget /Rect [${20 + index * 30} 600 ${34 + index * 30} 614] /P 3 0 R /AS /${current}${appearance} >>`
  }
  return assemblePdf([
    { id: 1, body: '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R] >> >>' },
    { id: 2, body: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
    {
      id: 3,
      body: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << >> /Annots [5 0 R 6 0 R] >>',
    },
    { id: 4, body: `<< /FT /Btn /Ff 49152 /T (homeless)${value}${texts} /Kids [5 0 R 6 0 R] >>` },
    { id: 5, body: button(states[0], 0) },
    { id: 6, body: button(states[1], 1) },
  ])
}

const form = {
  kind: 'form',
  name: 'housing',
  version: '1.0.0',
  title: 'Housing',
  fields: {
    homeless: {
      type: 'enum',
      label: 'Are you homeless?',
      enum: [
        { value: '0', label: 'No' },
        { value: '1', label: 'Yes' },
      ],
    },
  },
} as unknown as Form
const bindings = { homeless: 'homeless' }

async function read(options: RadioPdf) {
  const { data, report } = await extractPdfData({ pdf: radioPdf(options), form, bindings })
  return { value: data.fields?.homeless, status: report.entries.find((entry) => entry.path === 'homeless')?.status }
}

async function inspected(pdf: Uint8Array) {
  return (await inspectAcroFormFields(pdf)).find((field) => field.name === 'homeless')?.value
}

describe('a stored radio value that names no button', () => {
  it('reads as empty, also when it equals the label of an option', async () => {
    expect(await read({ stored: '/Yes' })).toEqual({ value: undefined, status: 'empty' })
    expect(await read({ stored: '/Maybe' })).toEqual({ value: undefined, status: 'empty' })
  })

  it('gives way to the button that the page shows as selected', async () => {
    expect(await read({ stored: '/Yes', shown: '0' })).toEqual({ value: '0', status: 'recovered' })
    expect(await inspected(radioPdf({ stored: '/Yes', shown: '0' }))).toBe('0')
  })

  it('gives way to the shown button when a writer stored the name with its slash as text', async () => {
    expect(await read({ stored: '(/1)', shown: '1' })).toEqual({ value: '1', status: 'recovered' })
    expect(await inspected(radioPdf({ stored: '(/1)', shown: '1' }))).toBe('1')
  })

  it('is not listed by inspect as the value of the field', async () => {
    expect(await inspected(radioPdf({ stored: '/Yes' }))).toBeUndefined()
    expect(await inspected(radioPdf({ stored: '/1' }))).toBe('1')
  })

  it('does not keep a continued fill from answering the question', async () => {
    const fill = async (stored: string) =>
      inspected(
        await renderPdf({
          template: radioPdf({ stored }),
          form,
          data: { homeless: '0' },
          bindings,
          preserveWhenFilled: new Set(['homeless']),
        }),
      )
    expect(await fill('/Yes')).toBe('0')
    expect(await fill('/1')).toBe('1')
  })
})

describe('a stored radio value still reads', () => {
  it('when it names a button that the page does not yet show as selected', async () => {
    expect(await read({ stored: '/1' })).toEqual({ value: '1', status: 'recovered' })
  })

  it('when it is the text that the group gives for a button', async () => {
    expect(await read({ stored: '(Yes)', optionTexts: ['No', 'Yes'] })).toEqual({ value: '1', status: 'recovered' })
  })

  it('when a button of the group does not declare its states', async () => {
    expect(await read({ stored: '/1', states: ['0', undefined] })).toEqual({ value: '1', status: 'recovered' })
  })
})
