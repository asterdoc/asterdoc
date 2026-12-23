import { createTypeEnv, T } from '@asterdoc/expr'
import { describe, expect, it } from 'vitest'
import { checkDocxTemplate, renderDocx } from '../src/docx'
import { bodyOf, cell, docx, docxPackage, paragraph, partOf, row, run, table, textBox, wordPart } from './docx-fixtures'

const data = { name: 'Acme', due: true, lines: [{ name: 'A' }, { name: 'B' }] }
const env = createTypeEnv({
  'fields.name': T.string,
  'fields.due': T.boolean,
  'fields.lines': T.array(T.object),
  'fields.lines.name': T.string,
})

async function rendered(body: string, values: Record<string, unknown> = data): Promise<string> {
  const template = docx(body)
  expect(checkDocxTemplate(template, env)).toEqual([])
  return bodyOf(await renderDocx({ template, data: values }))
}

describe('a placeholder split over runs', () => {
  it('prints in the run it starts in, and every other run keeps its text, style, and tabs', async () => {
    const body = paragraph(
      run('Tenant: ', '<w:b/>'),
      '<w:r><w:tab/></w:r>',
      run('{{fields.', '<w:u/>'),
      '<w:proofErr w:type="spellStart"/>',
      run('name}}, '),
      run('the Tenant', '<w:i/>'),
    )
    expect(await rendered(body)).toBe(
      paragraph(
        run('Tenant: ', '<w:b/>'),
        '<w:r><w:tab/></w:r>',
        run('Acme', '<w:u/>'),
        '<w:proofErr w:type="spellStart"/>',
        run(', '),
        run('the Tenant', '<w:i/>'),
      ),
    )
  })

  it('prints inside the hyperlink, insertion, or content control that holds it', async () => {
    const around = (value: string) =>
      paragraph(
        `<w:hyperlink w:anchor="a">${run(value, '<w:u/>')}</w:hyperlink>`,
        `<w:ins w:id="1" w:author="A">${run(value)}</w:ins>`,
        '<w:del w:id="2" w:author="A"><w:r><w:delText>{{old</w:delText></w:r></w:del>',
        `<w:sdt><w:sdtPr><w:id w:val="7"/></w:sdtPr><w:sdtContent>${run(value)}</w:sdtContent></w:sdt>`,
      )
    expect(await rendered(around('{{fields.name}}'))).toBe(around('Acme'))
  })
})

describe('text boxes, tables, and empty elements', () => {
  it('prints the text box in both its forms, and the text after it', async () => {
    const body = (value: string) => paragraph(textBox(paragraph(`Box ${value}`)), `After ${value}`)
    expect(await rendered(body('{{fields.name}}'))).toBe(body('Acme'))
  })

  it('reports a wrong placeholder after a text box', () => {
    const template = docx(paragraph(textBox(paragraph('Box')), 'After {{fields.typo}}'))
    expect(checkDocxTemplate(template, env)).toEqual([
      expect.objectContaining({ code: 'unknown-identifier', location: 'word/document.xml paragraph 1' }),
    ])
  })

  it('repeats rows of a table inside a repeated row', async () => {
    const inner = table(
      row(cell(paragraph('{{FOR n IN fields.lines}}'))),
      row(cell(paragraph('{{line.name}}{{n.name}}'))),
      row(cell(paragraph('{{END-FOR n}}'))),
    )
    const body = table(
      row(cell(paragraph('{{FOR line IN fields.lines}}'))),
      row(cell(inner, '<w:p/>')),
      row(cell(paragraph('{{END-FOR line}}'))),
    )
    const nested = (name: string) =>
      row(cell(table(row(cell(paragraph(`${name}A`))), row(cell(paragraph(`${name}B`)))), '<w:p/>'))
    expect(await rendered(body)).toBe(table(nested('A'), nested('B')))
  })

  it('keeps elements written without content', async () => {
    const empty = '<w:p w:rsidR="1"/>'
    expect(await rendered(`${empty}${paragraph('{{IF fields.due}}Yes{{END-IF}}')}`)).toBe(`${empty}${paragraph('Yes')}`)
    expect(await rendered('<w:p><w:r><w:t/></w:r><w:r><w:t>{{fields.name}}</w:t></w:r></w:p>')).toBe(
      '<w:p><w:r><w:t/></w:r><w:r><w:t>Acme</w:t></w:r></w:p>',
    )
  })
})

describe('markup the template does not print through', () => {
  it('is copied character for character', async () => {
    const untouched =
      '<w:p\n  w:rsidR = \'1\'><w:r><w:t>caf&#xE9; &amp; "tea"</w:t></w:r><!-- note --><?keep me?><mc:AlternateContent/></w:p >'
    expect(await rendered(`${untouched}${paragraph('{{fields.name}}')}${untouched}`)).toBe(
      `${untouched}${paragraph('Acme')}${untouched}`,
    )
  })

  it('reads the WordprocessingML namespace, not the prefix', async () => {
    const part = (value: string) =>
      `<x:document xmlns:x="http://purl.oclc.org/ooxml/wordprocessingml/main"><x:body><x:p><x:r><x:t xml:space="preserve">${value}</x:t></x:r></x:p></x:body></x:document>`
    const template = docxPackage({ 'word/document.xml': part('{{fields.name}}') })
    const output = await renderDocx({ template, data: { name: 'A\nB' } })
    expect(partOf(output, 'word/document.xml')).toBe(part('A</x:t><x:br/><x:t xml:space="preserve">B'))
  })

  it('refuses a part that is not well-formed XML, in check and render', async () => {
    const template = docxPackage({ 'word/document.xml': '<w:document><w:body></w:document>' })
    const message = 'The part is not XML Word can read: </w:document> closes no open element.'
    expect(checkDocxTemplate(template, env)).toEqual([{ code: 'package', message, location: 'word/document.xml' }])
    await expect(renderDocx({ template, data })).rejects.toMatchObject({
      code: 'package',
      location: 'word/document.xml',
    })
  })
})

it('prints headers, footers, footnotes, and endnotes', async () => {
  const parts = {
    header1: ['hdr', 'header1'],
    footer2: ['ftr', 'footer2'],
    footnotes: ['footnotes', 'footnotes'],
    endnotes: ['endnotes', 'endnotes'],
  } as const
  const content = (root: string, value: string) =>
    root.endsWith('notes')
      ? `<w:${root.slice(0, -1)} w:id="1">${paragraph(value)}</w:${root.slice(0, -1)}>`
      : paragraph(value)
  const template = docxPackage({
    'word/document.xml': wordPart('document', '<w:body/>'),
    ...Object.fromEntries(
      Object.values(parts).map(([root, file]) => [
        `word/${file}.xml`,
        wordPart(root, content(root, 'For {{fields.name}}')),
      ]),
    ),
  })
  const output = await renderDocx({ template, data })
  for (const [root, file] of Object.values(parts))
    expect(partOf(output, `word/${file}.xml`)).toBe(wordPart(root, content(root, 'For Acme')))
})
