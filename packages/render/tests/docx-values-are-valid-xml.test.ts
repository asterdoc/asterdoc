import { expect, it } from 'vitest'
import { renderDocx } from '../src/docx'
import { bodyOf, docx, paragraph } from './docx-fixtures'

const printed = async (value: string) =>
  bodyOf(await renderDocx({ template: docx(paragraph('{{fields.value}}')), data: { value } }))

it('leaves out characters XML forbids and halves of surrogate pairs', async () => {
  expect(await printed('A\u0000\u0001\u0008\u001F\uFFFE\uD800B\uDC00 😀\tC')).toBe(paragraph('AB 😀\tC'))
})

it.each(['\n', '\r\n', '\r', '\u000B', '\f', '\u2028'])(
  'prints the line end %j as one Word line break',
  async (end) => {
    expect(await printed(`12 Main St${end}Apt 4`)).toBe(
      '<w:p><w:r><w:t xml:space="preserve">12 Main St</w:t><w:br/><w:t xml:space="preserve">Apt 4</w:t></w:r></w:p>',
    )
  },
)

it('prints markup in a value as text', async () => {
  expect(await printed('</w:t> & {{fields.value}} $&')).toBe(paragraph('&lt;/w:t&gt; &amp; {{fields.value}} $&amp;'))
})

it('keeps the spaces around a value in text that did not ask for them', async () => {
  const template = docx('<w:p><w:r><w:t>{{fields.value}}</w:t></w:r></w:p>')
  expect(bodyOf(await renderDocx({ template, data: { value: ' A ' } }))).toBe(paragraph(' A '))
})
