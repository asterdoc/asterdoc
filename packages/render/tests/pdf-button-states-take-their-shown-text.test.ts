import { describe, expect, it } from 'vitest'
import {
  checkPdfBindingChoices,
  extractPdfData,
  inspectAcroFormFields,
  PdfFieldFillError,
  pdfPrintFailures,
  readPdfPrintProfile,
  renderPdf,
} from '../src/pdf'
import { rawFormPdf, streamObject } from './pdf-fixtures'

const RADIO = 1 << 15
const latin1 = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1')
const mark = streamObject(20, '0 0 9 9 re f', '/Type /XObject /Subtype /Form /BBox [0 0 9 9]')
const button = (state: string, x: number) =>
  `/Parent 10 0 R /Subtype /Widget /Rect [${x} 20 ${x + 10} 30] /P 3 0 R /AS /Off /AP << /N << /${state} 20 0 R >> >>`
const radio = (states: string[], entries = '') =>
  rawFormPdf(
    [
      `/FT /Btn /Ff ${RADIO} /T (a) /Kids [${states.map((_, index) => `${11 + index} 0 R`).join(' ')}] ${entries}`,
      ...states.map((state, index) => button(state, 20 + index * 20)),
    ],
    { roots: [10], annotations: states.map((_, index) => 11 + index) },
    [mark],
  )
const formOf = (...options: string[]) =>
  ({
    kind: 'form',
    name: 'f',
    fields: { a: { type: 'enum', enum: options.map((value) => ({ value, label: value })) } },
  }) as never

async function filled(template: Uint8Array, value: string, ...options: string[]) {
  const form = formOf(...options)
  const pdf = await renderPdf({ template, data: { fields: { a: value } }, form })
  const [field] = await inspectAcroFormFields(pdf)
  return {
    value: field?.value,
    on: [...latin1(pdf).matchAll(/\/AS \/(\S+)/g)].slice(-options.length).map((match) => match[1]),
    readBack: (await extractPdfData({ pdf, form, bindings: { a: 'a' } })).data.fields?.a,
  }
}

async function refusals(template: Uint8Array, value: string, ...options: string[]) {
  const form = formOf(...options)
  const profile = await readPdfPrintProfile({ template, form })
  return {
    choices: (await checkPdfBindingChoices({ template, form })).flatMap((issue) => issue.values),
    print: pdfPrintFailures(profile, { data: { fields: { a: value } } }).length,
  }
}

describe('a button state whose name is not ASCII', () => {
  it.each([
    ['UTF-8', ['S#C3#AD', 'No'], 'S#c3#ad'],
    ['Latin-1', ['S#ED', 'No'], 'S#ed'],
  ])('is chosen, checked and shown by its text when the file writes it as %s', async (_case, states, written) => {
    const template = radio(states)
    expect((await inspectAcroFormFields(template))[0]?.options).toEqual([
      { value: 'Sí', label: 'Sí' },
      { value: 'No', label: 'No' },
    ])
    expect(await refusals(template, 'Sí', 'Sí', 'No')).toEqual({ choices: [], print: 0 })
    expect(await filled(template, 'Sí', 'Sí', 'No')).toEqual({ value: 'Sí', on: [written, 'Off'], readBack: 'Sí' })
  })

  it('is shown by its text in the message that refuses another value', async () => {
    const attempt = renderPdf({ template: radio(['S#C3#AD', 'No']), data: { fields: { a: 'Si' } }, form: formOf('Si') })
    await expect(attempt).rejects.toThrow(PdfFieldFillError)
    await expect(attempt).rejects.toThrow('The values it can hold are "Sí", "No".')
  })
})

describe('a radio group whose /Opt gives its buttons a text', () => {
  const template = radio(['0', '1'], '/Opt [(Yes) (No)]')

  it('takes the text for the state, and reads it back', async () => {
    expect((await inspectAcroFormFields(template))[0]?.options).toEqual([
      { value: '0', label: 'Yes' },
      { value: '1', label: 'No' },
    ])
    expect(await refusals(template, 'Yes', 'Yes', 'No')).toEqual({ choices: [], print: 0 })
    expect(await filled(template, 'Yes', 'Yes', 'No')).toEqual({ value: '0', on: ['0', 'Off'], readBack: 'Yes' })
    expect(await filled(template, 'No', 'Yes', 'No')).toEqual({ value: '1', on: ['Off', '1'], readBack: 'No' })
  })

  it('still takes the state, which goes before a text of the same name', async () => {
    const crossed = radio(['0', '1'], '/Opt [(1) (0)]')
    expect(await filled(crossed, '0', '0', '1')).toEqual({ value: '0', on: ['0', 'Off'], readBack: '0' })
  })

  it('reads a file that stores the text in place of the state', async () => {
    const stored = radio(['0', '1'], '/Opt [(Yes) (No)] /V /No')
    expect((await inspectAcroFormFields(stored))[0]?.value).toBe('1')
  })

  it('refuses a value that is neither, and lists both', async () => {
    const refused = { choices: ['Maybe'], print: 1 }
    expect(await refusals(template, 'Maybe', 'Yes', 'Maybe')).toEqual(refused)
    await expect(
      renderPdf({ template, data: { fields: { a: 'Maybe' } }, form: formOf('Maybe') }),
    ).rejects.toMatchObject({ reason: 'unknown-option', options: ['0', 'Yes', '1', 'No'] })
  })

  it('refuses a text two buttons with different states share, because it names neither', async () => {
    const twice = radio(['0', '1'], '/Opt [(Yes) (Yes)]')
    expect(await refusals(twice, 'Yes', 'Yes')).toEqual({ choices: ['Yes'], print: 1 })
  })
})
