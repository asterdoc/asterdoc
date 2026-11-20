/**
 * `validateLayers()` checks that the values a form binds to its PDF layers'
 * text fields can fill them: a value that cannot fit its box, or has more
 * characters than a comb field has boxes, is an error naming the layer, the
 * PDF field, and the artifact path; a number with no min or max is a warning,
 * which does not fail validation. Free text with no length bound is not held
 * to the size of its box.
 */

import { describe, expect, it } from 'vitest'
import { createMemoryResolver } from '@asterdoc/resolvers/memory'
import { validate, validateLayers } from '@/index'
import { acroFormPdf } from './fixtures/text-fields-pdf'

const COMB = 1 << 24

const resolver = createMemoryResolver({
  contents: {
    'form.pdf': acroFormPdf([
      { name: 'amountSource', width: 48, height: 12 },
      { name: 'memo', width: 200, height: 14 },
      { name: 'ssnLast', width: 60, height: 14, flags: COMB, maxLen: 3 },
      { name: 'name', width: 200, height: 14 },
      { name: 'boxed', width: 200, height: 14, maxLen: 10 },
      { name: 'longName', width: 174, height: 12, maxLen: 255 },
    ]),
  },
})

function artifact(fields: Record<string, unknown>, bindings: Record<string, string>) {
  return {
    kind: 'form',
    name: 'fit',
    version: '1.0.0',
    title: 'Fit',
    fields,
    layers: { pdf: { kind: 'file', mimeType: 'application/pdf', path: 'form.pdf', bindings } },
  }
}

describe('validateLayers PDF binding fit', () => {
  it('passes bindings whose widest values fit their boxes', async () => {
    const result = await validateLayers(
      artifact(
        {
          name: { type: 'text', label: 'Name', maxLength: 20 },
          ssn: { type: 'text', label: 'SSN', pattern: '^\\d{3}-\\d{2}-\\d{3}$' },
        },
        { name: 'name', ssnLast: 'ssn:3' },
      ),
      { resolver },
    )
    expect(result.issues).toBeUndefined()
    expect(result.warnings).toBeUndefined()
  })

  it('reports an overflow and a comb over-length as errors naming the layer, field, and path', async () => {
    const form = artifact(
      {
        amountSource: { type: 'text', label: 'Source', maxLength: 200 },
        ssn: { type: 'text', label: 'SSN', pattern: '^\\d{3}-\\d{2}-\\d{4}$' },
      },
      { amountSource: 'amountSource', ssnLast: 'ssn:3' },
    )
    expect(validate(form).issues).toBeUndefined()
    const result = await validateLayers(form, { resolver })
    expect(result.issues).toEqual([
      expect.objectContaining({
        message: expect.stringMatching(
          /^Layer "pdf", PDF field "amountSource" \(bound to fields\.amountSource\): .*maxLength 200.*48 × 12 pt box at the minimum size of 6 pt/,
        ),
        path: ['layers', 'pdf', 'bindings', 'amountSource'],
        severity: 'error',
        code: 'pdf-fit-overflow',
      }),
      expect.objectContaining({
        message: expect.stringMatching(
          /^Layer "pdf", PDF field "ssnLast" \(bound to fields\.ssn\): .*\(part 3\).* 3 comb boxes/,
        ),
        severity: 'error',
        code: 'pdf-fit-comb-length',
      }),
    ])
  })

  it('does not warn about free text with no length bound in a box with no MaxLen', async () => {
    const result = await validateLayers(artifact({ memo: { type: 'text', label: 'Memo' } }, { memo: 'memo' }), {
      resolver,
    })
    expect(result.issues).toBeUndefined()
    expect(result.warnings).toBeUndefined()
  })

  it('warns, without failing, about a bound number with no max', async () => {
    const result = await validateLayers(
      artifact({ memo: { type: 'number', label: 'Count', min: 0 } }, { memo: 'memo' }),
      { resolver },
    )
    expect(result.issues).toBeUndefined()
    expect(result.warnings).toEqual([
      expect.objectContaining({
        message: expect.stringContaining('fields.memo has no max that bounds its length'),
        path: ['layers', 'pdf', 'bindings', 'memo'],
        severity: 'warning',
        code: 'pdf-fit-unbounded',
      }),
    ])
  })

  it('warns, without failing, about free text with no length bound in a box with a MaxLen', async () => {
    const result = await validateLayers(artifact({ name: { type: 'text', label: 'Name' } }, { boxed: 'name' }), {
      resolver,
    })
    expect(result.issues).toBeUndefined()
    expect(result.warnings).toEqual([
      expect.objectContaining({
        message: expect.stringContaining(
          "fields.name has no maxLength or pattern, so a value can have more characters than the field's MaxLen of 10",
        ),
        path: ['layers', 'pdf', 'bindings', 'boxed'],
        severity: 'warning',
        code: 'pdf-fit-max-length',
      }),
    ])
  })

  it('warns, without failing, about a value longer than the MaxLen of a box that is not a comb', async () => {
    const short = await validateLayers(
      artifact({ name: { type: 'text', label: 'Name', maxLength: 12 } }, { boxed: 'name' }),
      { resolver },
    )
    expect(short.issues).toBeUndefined()
    expect(short.warnings).toEqual([
      expect.objectContaining({
        message: expect.stringMatching(
          /^Layer "pdf", PDF field "boxed" \(bound to fields\.name\): .*has more characters than the field's MaxLen of 10/,
        ),
        path: ['layers', 'pdf', 'bindings', 'boxed'],
        severity: 'warning',
        code: 'pdf-fit-max-length',
      }),
    ])
    const fits = await validateLayers(
      artifact({ name: { type: 'text', label: 'Name', maxLength: 10 } }, { boxed: 'name' }),
      { resolver },
    )
    expect(fits.warnings).toBeUndefined()
  })

  it("accepts a maxLength that is the box's own MaxLen, though a value that long does not fit the box", async () => {
    const own = await validateLayers(
      artifact({ name: { type: 'text', label: 'Name', maxLength: 255 } }, { longName: 'name' }),
      { resolver },
    )
    expect(own.issues).toBeUndefined()
    expect(own.warnings).toBeUndefined()
    const over = await validateLayers(
      artifact({ name: { type: 'text', label: 'Name', maxLength: 256 } }, { longName: 'name' }),
      { resolver },
    )
    expect(over.issues).toBeUndefined()
    expect(over.warnings).toEqual([
      expect.objectContaining({ path: ['layers', 'pdf', 'bindings', 'longName'], code: 'pdf-fit-max-length' }),
    ])
  })

  it('checks a layer that reuses another layer bindings through bindingsFrom', async () => {
    const base = artifact(
      { amountSource: { type: 'text', label: 'Source', maxLength: 200 } },
      { amountSource: 'amountSource' },
    )
    const form = {
      ...base,
      layers: {
        ...base.layers,
        copy: { kind: 'file', mimeType: 'application/pdf', path: 'form.pdf', bindingsFrom: 'pdf' },
      },
    }
    const result = await validateLayers(form, { resolver })
    expect(result.issues).toEqual([
      expect.objectContaining({
        message: expect.stringMatching(/^Layer "pdf", PDF field "amountSource"/),
        path: ['layers', 'pdf', 'bindings', 'amountSource'],
      }),
      expect.objectContaining({
        message: expect.stringMatching(/^Layer "copy", PDF field "amountSource"/),
        path: ['layers', 'copy', 'bindings', 'amountSource'],
      }),
    ])
  })

  it('reports a bindingsFrom that names no layer, as rendering would', async () => {
    const form = {
      ...artifact({}, {}),
      layers: { pdf: { kind: 'file', mimeType: 'application/pdf', path: 'form.pdf', bindingsFrom: 'missing' } },
    }
    const result = await validateLayers(form, { resolver })
    expect(result.issues).toEqual([
      expect.objectContaining({
        message: 'Layer "pdf" could not be checked: bindingsFrom "missing" references unknown layer. Available: pdf',
        path: ['layers', 'pdf'],
        severity: 'error',
      }),
    ])
  })

  it('reports a PDF layer the resolver cannot read', async () => {
    const form = {
      ...artifact({}, {}),
      layers: { pdf: { kind: 'file', mimeType: 'application/pdf', path: 'missing.pdf' } },
    }
    const result = await validateLayers(form, { resolver })
    expect(result.issues).toEqual([
      expect.objectContaining({
        message: expect.stringMatching(/^Layer "pdf" could not be read from "missing\.pdf"/),
        path: ['layers', 'pdf'],
      }),
    ])
  })
})
