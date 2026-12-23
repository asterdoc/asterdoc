import { createTypeEnv, T } from '@asterdoc/expr'
import { describe, expect, it } from 'vitest'
import { checkDocxTemplate, renderDocx } from '../src/docx'
import { bodyOf, cell, docx, paragraph, row, run, table, textBox } from './docx-fixtures'

const lines = [{ name: 'A' }, { name: 'B' }]
const env = createTypeEnv({
  'fields.due': T.boolean,
  'fields.lines': T.array(T.object),
  'fields.lines.name': T.string,
})

async function rendered(body: string, data: Record<string, unknown>): Promise<string> {
  const template = docx(body)
  expect(checkDocxTemplate(template, env)).toEqual([])
  return bodyOf(await renderDocx({ template, data }))
}

describe('a block inside one paragraph', () => {
  it('prints beside other text and keeps the style of each run', async () => {
    const body = paragraph(
      'Rent {{IF fields.due}}is ',
      run('due', '<w:b/>'),
      '<w:r><w:br/></w:r>',
      'now{{ELSE}}is ',
      run('waived', '<w:i/>'),
      '{{END-IF}}.',
    )
    expect(await rendered(body, { due: true })).toBe(
      paragraph('Rent is ', run('due', '<w:b/>'), '<w:r><w:br/></w:r>', 'now', '.'),
    )
    expect(await rendered(body, { due: false })).toBe(paragraph('Rent ', 'is ', run('waived', '<w:i/>'), '.'))
  })

  it('repeats a loop beside other text in the paragraph', async () => {
    const body = paragraph(
      'Items: {{FOR line IN fields.lines}}',
      run('{{line.name}}', '<w:b/>'),
      '{{#unless last(line)}}, {{/unless}}{{END-FOR line}}.',
    )
    expect(await rendered(body, { lines })).toBe(
      paragraph('Items: ', run('A', '<w:b/>'), ', ', run('B', '<w:b/>'), '.'),
    )
  })

  it('repeats the paragraph when the loop fills it', async () => {
    const body = `<w:p><w:pPr><w:numPr/></w:pPr>${run('{{FOR line IN fields.lines}}')}${run('{{line.name}}', '<w:b/>')}${run('{{END-FOR line}}')}</w:p>`
    const bullet = (name: string) => `<w:p><w:pPr><w:numPr/></w:pPr>${run(name, '<w:b/>')}</w:p>`
    expect(await rendered(body, { lines })).toBe(bullet('A') + bullet('B'))
    expect(await rendered(body, { lines: [] })).toBe('')
  })

  it('leaves no paragraph when its conditions are all false', async () => {
    const body = paragraph('{{IF fields.due}}Yes{{END-IF}} {{IF fields.due}}Now{{END-IF}}')
    expect(await rendered(body, { due: false })).toBe('')
    expect(await rendered(body, { due: true })).toBe(paragraph('Yes Now'))
  })
})

describe('a command that fills its paragraph', () => {
  it('keeps the page break, picture, or section break beside it', async () => {
    const page = '<w:r><w:br w:type="page"/></w:r>'
    const section = '<w:pPr><w:sectPr><w:pgSz w:w="1"/></w:sectPr></w:pPr>'
    const box = textBox(paragraph('Box'))
    const body = [
      `<w:p>${box}${run('{{IF fields.due}}')}</w:p>`,
      paragraph('Yes'),
      `<w:p>${section}${run('{{ELSE}}')}</w:p>`,
      paragraph('No'),
      `<w:p>${run('{{END-IF}}')}${page}</w:p>`,
    ].join('')
    const [before, after] = [`<w:p>${box}</w:p>`, `<w:p>${page}</w:p>`]
    expect(await rendered(body, { due: true })).toBe(before + paragraph('Yes') + after)
    expect(await rendered(body, { due: false })).toBe(`${before}<w:p>${section}</w:p>${paragraph('No')}${after}`)
  })

  it('may stand in a content control of its own', async () => {
    const control = (content: string) => `<w:sdt><w:sdtPr/><w:sdtContent>${content}</w:sdtContent></w:sdt>`
    const body = control(paragraph('{{IF fields.due}}')) + paragraph('Yes') + control(paragraph('{{END-IF}}'))
    expect(await rendered(body, { due: true })).toBe(paragraph('Yes'))
  })
})

describe('table rows and cells', () => {
  it.each([
    ['tight', '{{FOR line IN fields.lines}}', '{{END-FOR line}}'],
    ['spaced', '{{ FOR line IN fields.lines }}', ' {{ END-FOR line }} '],
  ])('repeats the rows between two command rows with %s markers', async (_name, open, close) => {
    const command = (text: string) => row(cell(paragraph(text)), cell('<w:p/>'))
    const line = (name: string) => row(cell(paragraph(name)), cell(paragraph('each')))
    const body = table(command(open), line('{{line.name}}'), command(close), line('Total'))
    expect(await rendered(body, { lines })).toBe(table(line('A'), line('B'), line('Total')))
  })

  it('keeps one paragraph in a cell whose block prints nothing', async () => {
    const right = '<w:pPr><w:jc w:val="right"/></w:pPr>'
    const body = table(
      row(
        cell(paragraph('{{IF fields.due}}'), paragraph('Yes'), `<w:p>${right}${run('{{END-IF}}')}</w:p>`),
        cell(paragraph('Next')),
      ),
    )
    expect(await rendered(body, { due: false })).toBe(table(row(cell(`<w:p>${right}</w:p>`), cell(paragraph('Next')))))
  })

  it('leaves out a table with no rows left', async () => {
    const body = table(
      row(cell(paragraph('{{FOR line IN fields.lines}}'))),
      row(cell(paragraph('{{line.name}}'))),
      row(cell(paragraph('{{END-FOR line}}'))),
    )
    expect(await rendered(`${body}${paragraph('End')}`, { lines: [] })).toBe(paragraph('End'))
  })
})

describe('a block that does not close where it opens', () => {
  const across: Array<[string, string, string]> = [
    [
      'two cells of a row',
      table(
        row(
          cell(paragraph('{{FOR line IN fields.lines}}'), paragraph('{{line.name}}')),
          cell(paragraph('{{line.name}}'), paragraph('{{END-FOR line}}')),
        ),
      ),
      'FOR line IN fields.lines is in a table cell and END-FOR line is in another; a block opens and closes in the same place. To repeat or hide table rows, put each command alone in a row of its own.',
    ],
    [
      'the body and a text box',
      paragraph('{{IF fields.due}}') + paragraph(textBox(paragraph('{{END-IF}}'))),
      'IF fields.due is in the main text and END-IF is in a text box; a block opens and closes in the same place.',
    ],
  ]

  it.each(across)(
    'is refused across %s, in check and render, with nothing else reported',
    async (_name, body, message) => {
      const template = docx(body)
      expect(checkDocxTemplate(template, env)[0]).toEqual(expect.objectContaining({ code: 'markers', message }))
      expect(checkDocxTemplate(template, env).filter(({ code }) => code !== 'markers')).toEqual([])
      await expect(renderDocx({ template, data: { due: true, lines } })).rejects.toThrow(message)
    },
  )

  it('is refused when it opens beside text and closes in another paragraph', async () => {
    const template = docx(paragraph('Rent {{IF fields.due}}is') + paragraph('due{{END-IF}} now'))
    expect(checkDocxTemplate(template, env).map(({ message }) => message)).toEqual([
      'Unclosed DOCX control command: IF fields.due',
      'Unexpected END-IF: no block is open.',
    ])
    await expect(renderDocx({ template, data: { due: true } })).rejects.toThrow('paragraph 1')
  })

  it.each([
    ['{{IF}}', /IF needs a condition/],
    ['{{FOR line}}', /name the row and the list/],
    ['{{ELSE IF fields.due}}', /write \{\{ELSE\}\}/],
  ])('says how to write %s', (command, message) => {
    expect(checkDocxTemplate(docx(paragraph(command)), env)).toEqual([
      expect.objectContaining({ code: 'markers', message: expect.stringMatching(message) }),
    ])
  })
})

describe('content of a block that is not text', () => {
  const symbol = (code: string) => `<w:r><w:sym w:font="Wingdings" w:char="${code}"/></w:r>`
  const field = (...result: string[]) =>
    [
      '<w:fldChar w:fldCharType="begin"/>',
      '<w:instrText>PAGE</w:instrText>',
      '<w:fldChar w:fldCharType="separate"/>',
      ...result,
      '<w:fldChar w:fldCharType="end"/>',
    ]
      .map((content) => `<w:r>${content}</w:r>`)
      .join('')
  const underlined = '<w:rPr><w:u w:val="single"/></w:rPr>'

  it('prints one of two check boxes', async () => {
    const boxes = paragraph('{{IF fields.due}}', symbol('F0FE'), '{{ELSE}}', symbol('F0A8'), '{{END-IF}}')
    expect(await rendered(boxes, { due: true })).toBe(paragraph(symbol('F0FE')))
    expect(await rendered(boxes, { due: false })).toBe(paragraph(symbol('F0A8')))
    expect(await rendered(table(row(cell(boxes), cell(paragraph('Paid')))), { due: true })).toBe(
      table(row(cell(paragraph(symbol('F0FE'))), cell(paragraph('Paid')))),
    )
  })

  it.each([
    ['a formula', '<m:oMath xmlns:m="m"><m:r><m:t>x</m:t></m:r></m:oMath>'],
    ['a simple field', '<w:fldSimple w:instr="PAGE"/>'],
    ['a field', field()],
    ['a non-breaking hyphen', '<w:r><w:noBreakHyphen/></w:r>'],
    ['a check box control', `<w:sdt><w:sdtPr/><w:sdtContent>${symbol('F0FE')}</w:sdtContent></w:sdt>`],
    ['an underlined tab', `<w:r>${underlined}<w:tab/></w:r>`],
    ['an object of a kind this engine does not know', '<w:r><w:contentPart/></w:r>'],
  ])('keeps %s, alone in the block', async (_name, content) => {
    const body = paragraph('{{IF fields.due}}', content, '{{END-IF}}')
    expect(await rendered(body, { due: true })).toBe(paragraph(content))
    expect(await rendered(body, { due: false })).toBe('')
  })

  it.each([
    ['a tab', '<w:r><w:tab/></w:r>'],
    ['a line break', '<w:r><w:br/></w:r>'],
    ['marks Word leaves', '<w:proofErr w:type="spellEnd"/><w:bookmarkStart w:id="1"/><w:bookmarkEnd w:id="1"/>'],
    ['deleted text', '<w:del><w:r><w:delText>old</w:delText></w:r></w:del>'],
  ])('leaves no paragraph for %s alone', async (_name, content) => {
    expect(await rendered(paragraph('{{IF fields.due}}', content, '{{END-IF}}'), { due: true })).toBe('')
  })

  it('belongs to the block that a command beside it opens or closes', async () => {
    const body = [
      paragraph(symbol('1'), '{{IF fields.due}}', symbol('2')),
      paragraph(symbol('3'), '{{ELSE}}', symbol('4')),
      paragraph(symbol('5'), '{{END-IF}}', symbol('6')),
    ].join('')
    const symbols = async (due: boolean) =>
      [...(await rendered(body, { due })).matchAll(/w:char="(\d)"/g)].map(([, code]) => code).join('')
    expect(await symbols(true)).toBe('1236')
    expect(await symbols(false)).toBe('1456')
  })

  it('is not lost from a row that also holds a command', () => {
    const body = table(
      row(cell(paragraph('{{IF fields.due}}')), cell(paragraph(symbol('F0FE')))),
      row(cell(paragraph('Yes')), cell(paragraph('Paid'))),
      row(cell(paragraph('{{END-IF}}')), cell('<w:p/>')),
    )
    expect(checkDocxTemplate(docx(body), env)).toEqual([
      expect.objectContaining({ message: expect.stringContaining('put each command alone in a row of its own') }),
    ])
  })
})

describe('a placeholder in a field code', () => {
  const message =
    'The Word field HYPERLINK "{{fields.url}}" holds a placeholder, and a field code cannot take one; write the placeholder in the text of the paragraph.'
  it.each([
    [
      'split over runs',
      '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> HYPERLINK "{</w:instrText></w:r><w:r><w:instrText>{fields.url}}" </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>',
    ],
    ['of a simple field', '<w:fldSimple w:instr=" HYPERLINK &quot;{{fields.url}}&quot; "/>'],
  ])('is refused where it is %s', async (_name, content) => {
    const template = docx(paragraph('See ', content))
    expect(checkDocxTemplate(template, env)).toEqual([
      expect.objectContaining({ code: 'markers', message, location: 'word/document.xml paragraph 1' }),
    ])
    await expect(renderDocx({ template, data: {} })).rejects.toThrow(message)
  })
})
