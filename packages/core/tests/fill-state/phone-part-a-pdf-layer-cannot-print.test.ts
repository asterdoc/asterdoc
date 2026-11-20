import { describe, test, expect } from 'vitest'
import { form } from '@/index'
import { pdfFiles } from '../support/pdf-files'

const definition = (bindings: Record<string, unknown>) => ({
  kind: 'form' as const,
  name: 'contact',
  version: '1.0.0',
  title: 'Contact sheet',
  fields: { phone: { type: 'phone' as const, label: 'Daytime telephone' } },
  layers: { pdf: { kind: 'file' as const, mimeType: 'application/pdf', path: 'form.pdf', bindings } },
  defaultLayer: 'pdf',
})

const NATIONAL = { telephone: { path: 'fields.phone', part: 'nationalNumber' } }
const WHOLE = { telephone: 'fields.phone' }

const loaded = (bindings: Record<string, unknown>) =>
  form.load(definition(bindings) as never, { resolver: pdfFiles({}, ['telephone']) })
const draftOf = async (bindings: Record<string, unknown>, phone: string) =>
  (await loaded(bindings)).fill({ fields: { phone: { number: phone } } } as never)

const MESSAGE =
  'The "pdf" layer prints the part "nationalNumber" of this value in PDF field "telephone". +447700900123 is not a valid phone number in any numbering plan, so its part "nationalNumber" cannot be printed. Give a number that is valid in the numbering plan of its country, with the country calling code.'

describe('a phone in no numbering plan, on a PDF layer that prints its national number', () => {
  test('is listed with the path, the layer, the PDF field, the part and the code', async () => {
    const state = (await draftOf(NATIONAL, '+447700900123')).getFillState()
    expect(state.unprintedParts).toEqual([
      {
        path: 'fields.phone',
        layer: 'pdf',
        field: 'telephone',
        part: 'nationalNumber',
        code: 'invalid_phone',
        message:
          '+447700900123 is not a valid phone number in any numbering plan, so its part "nationalNumber" cannot be printed.',
      },
    ])
  })

  test('is accepted by fill and refused by validate, at the path of the field', async () => {
    expect((await loaded(NATIONAL)).safeFill({ fields: { phone: { number: '+447700900123' } } } as never).success).toBe(
      true,
    )
    const draft = await draftOf(NATIONAL, '+447700900123')
    expect(draft.isValid()).toBe(false)
    expect(draft.validate().errors).toEqual([{ field: 'fields.phone', message: MESSAGE }])
  })

  test('makes the fill batch incomplete and names the problem', async () => {
    const batch = (await draftOf(NATIONAL, '+447700900123')).getFillBatch()
    expect(batch.complete).toBe(false)
    expect(batch.unprintedParts).toEqual([{ path: 'fields.phone', message: MESSAGE }])
  })

  test('is refused the same way for other numbers that no plan accepts', async () => {
    for (const phone of ['+23415550123', '+15555550100']) {
      const state = (await draftOf(NATIONAL, phone)).getFillState()
      expect(state.unprintedParts.map((entry) => [entry.path, entry.code])).toEqual([['fields.phone', 'invalid_phone']])
    }
  })
})

describe('a phone whose part prints', () => {
  test('is a valid +1 number, on a layer that prints its national number', async () => {
    const draft = await draftOf(NATIONAL, '+12125551234')
    expect(draft.getFillState().unprintedParts).toEqual([])
    expect(draft.getFillBatch().complete).toBe(true)
    expect(draft.isValid()).toBe(true)
  })

  test('is in no numbering plan, on a layer that prints the whole number', async () => {
    const draft = await draftOf(WHOLE, '+447700900123')
    expect(draft.getFillState().unprintedParts).toEqual([])
    expect(draft.getFillBatch().complete).toBe(true)
    expect(draft.isValid()).toBe(true)
  })
})
