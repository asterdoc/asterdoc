import { describe, expect, test } from 'vitest'
import { validate } from '@/index'

const pdf = (more: Record<string, unknown> = {}) => ({
  kind: 'file',
  mimeType: 'application/pdf',
  path: 'form.pdf',
  ...more,
})
const issues = (layers: Record<string, unknown>) =>
  validate({ kind: 'form', name: 'copies', version: '1.0.0', fields: { name: { type: 'text' } }, layers }).issues ?? []

const own = pdf({ bindings: { box: 'name' } })

describe('bindingsFrom', () => {
  test('names a PDF layer that has bindings of its own', () => {
    expect(issues({ own, copy: pdf({ bindingsFrom: 'own' }) })).toEqual([])
  })

  test.each([
    ['a layer that does not exist', 'nowhere', 'no layer has that name'],
    ['the layer itself', 'copy', 'a layer cannot take its own bindings'],
    ['a layer that borrows too', 'second', 'not a PDF layer with bindings of its own'],
    ['a PDF layer with no bindings', 'bare', 'not a PDF layer with bindings of its own'],
    ['a text layer', 'text', 'not a PDF layer with bindings of its own'],
  ])('is refused when it names %s', (_, from, reason) => {
    const found = issues({
      own,
      second: pdf({ bindingsFrom: 'own' }),
      bare: pdf(),
      text: { kind: 'inline', mimeType: 'text/plain', text: 'Hello' },
      copy: pdf({ bindingsFrom: from }),
    })
    expect(found).toEqual([{ path: ['layers', 'copy', 'bindingsFrom'], message: expect.stringContaining(reason) }])
    expect(found[0]?.message).toContain('PDF layers with bindings: "own"')
  })
})
