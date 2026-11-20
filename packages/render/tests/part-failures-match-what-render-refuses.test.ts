import type { Form } from '@asterdoc/types'
import { describe, expect, it } from 'vitest'
import { pdfPartFailures, renderPdf } from '../src/pdf'
import { acroFieldsPdf } from './pdf-fixtures'

const form = {
  kind: 'form',
  name: 'contact',
  fields: { phone: { type: 'phone' }, ssn: { type: 'phone', sensitive: true } },
} as unknown as Form
const template = acroFieldsPdf([{ name: 'telephone', rect: [20, 700, 300, 714], da: '/Helv 10 Tf 0 g' }])
const NATIONAL = { telephone: { path: 'phone', part: 'nationalNumber' } } as never
const WHOLE = { telephone: 'phone' } as never

async function both(bindings: never, fields: Record<string, unknown>) {
  const failures = pdfPartFailures({ form, bindings, data: { fields } })
  const rendered = await renderPdf({ template, form, data: { fields }, bindings }).then(
    () => undefined,
    (error: Error) => error,
  )
  return { failures, rendered }
}

describe('the part check of a layer, which reads no PDF file', () => {
  it.each([
    [
      'a phone in no numbering plan, bound by its national number',
      NATIONAL,
      { phone: { number: '+447700900123' } },
      true,
    ],
    ['a valid +1 phone, bound by its national number', NATIONAL, { phone: { number: '+12125551234' } }, false],
    ['a phone in no numbering plan, bound whole', WHOLE, { phone: { number: '+447700900123' } }, false],
  ] as Array<[string, never, Record<string, unknown>, boolean]>)(
    'refuses exactly what a render refuses: %s',
    async (_case, bindings, fields, refused) => {
      const { failures, rendered } = await both(bindings, fields)
      expect(rendered !== undefined).toBe(refused)
      expect(failures.map((failure) => failure.message)).toEqual(rendered ? [expect.any(String)] : [])
      if (rendered) expect(rendered.message).toContain(failures[0]!.message)
    },
  )

  it('names the PDF field, the artifact path, the part and the code', () => {
    expect(
      pdfPartFailures({ form, bindings: NATIONAL, data: { fields: { phone: { number: '+447700900123' } } } }),
    ).toEqual([
      {
        field: 'telephone',
        path: 'fields.phone',
        part: 'nationalNumber',
        code: 'invalid_phone',
        message:
          '+447700900123 is not a valid phone number in any numbering plan, so its part "nationalNumber" cannot be printed.',
      },
    ])
  })

  it('gives nothing for bindings the artifact check refuses, as a render refuses them before any value', () => {
    const bindings = {
      telephone: { path: 'phone', part: 'nationalNumber', format: { phone: { region: 'US' } } },
    } as never
    expect(pdfPartFailures({ form, bindings, data: { fields: { phone: { number: '+442079460958' } } } })).toEqual([])
  })

  it('does not repeat a sensitive value', () => {
    const bindings = { telephone: { path: 'ssn', part: 'nationalNumber' } } as never
    const [failure] = pdfPartFailures({ form, bindings, data: { fields: { ssn: { number: '+447700900123' } } } })
    expect(failure!.code).toBe('invalid_phone')
    expect(failure!.message).not.toContain('447700900123')
  })

  it('gives nothing for a value that is absent', () => {
    expect(pdfPartFailures({ form, bindings: NATIONAL, data: { fields: {} } })).toEqual([])
  })
})
