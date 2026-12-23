import { describe, expect, it } from 'vitest'
import { renderText } from '../src/text'

const print = (template: string, value: string, mimeType = 'text/markdown') =>
  renderText({ template, data: { value }, mimeType })

describe('a value in a Markdown layer', () => {
  it.each([
    "O'Brien & Sons, Inc. (NY)",
    'AT&T',
    '$1,234.50',
    '-5',
    '3.5',
    'A-1',
    'N/A',
    '2024-01-02',
    '+14155551234',
    '(555) 123-4567',
    'jane_doe@example.com',
    'https://example.com/a_b?c=d&e=f#g',
    'Apt #3',
    '#5',
    'x < 5',
    '5 * 3',
    '~5 kg',
    'C:\\dir\\file',
  ])('prints %s as it is', (value) => {
    expect(print('{{fields.value}}', value)).toBe(value)
    expect(print('| {{fields.value}} |', value)).toBe(`| ${value} |`)
  })

  it.each(['    ', '\n    ', '\t', '\n\n'])('of only spaces %j does not start a code block or a paragraph', (value) => {
    expect(print('{{fields.value}}Hello', value)).toBe('Hello')
    expect(print('Hi\n{{fields.value}}Hello', value)).toBe('Hi\nHello')
    expect(print('Hi{{fields.value}}Hello', value)).toBe('Hi Hello')
    expect(print('Hi {{fields.value}}Hello', value)).toBe('Hi Hello')
  })

  it.each([
    ['a table cell', 'Bob | $0 |', 'Bob \\| $0 \\|'],
    ['emphasis', '*a* _b_ __c__ ~~d~~', '\\*a\\* \\_b\\_ \\_\\_c\\_\\_ \\~\\~d\\~\\~'],
    ['code', '`x`', '&#96;x&#96;'],
    ['a link or an image', '![x](http://e.com)', '!\\[x\\](http://e.com)'],
    ['HTML', '<script>x</script> <!-- -->', '&lt;script>x&lt;/script> &lt;!-- -->'],
    ['an HTML entity', '&lt;b&#62;', '&amp;lt;b&amp;#62;'],
    ['an escape', '\\* a\\', '\\\\\\* a\\\\'],
  ])('cannot write %s', (_name, value, expected) => {
    expect(print('Name: {{fields.value}}', value)).toBe(`Name: ${expected}`)
  })

  it.each([
    ['# Paid', '\\# Paid'],
    ['> Paid', '&gt; Paid'],
    ['- Paid', '\\- Paid'],
    ['+ Paid', '\\+ Paid'],
    ['1. Paid', '1\\. Paid'],
    ['2) Paid', '2\\) Paid'],
    ['---', '\\---'],
    ['===', '\\==='],
    ['    Paid', 'Paid'],
  ])('cannot open a block with %s where it starts a line', (value, expected) => {
    expect(print('{{fields.value}}', value)).toBe(expected)
    expect(print('Text\n- {{fields.value}}', value)).toBe(`Text\n- ${expected}`)
    expect(print('Paid: {{fields.value}}', value)).toBe(`Paid: ${value}`)
  })

  it('prints a line break as a hard line break, and each line as text', () => {
    expect(print('Address: {{fields.value}}', '12 Main St\r\n# Apt 4\n\nCity\n')).toBe(
      'Address: 12 Main St\\\n\\# Apt 4\\\n\\\nCity',
    )
  })

  it('stays on its line in a table row and in a heading', () => {
    const value = 'Bob | $0 |\n| PAID'
    expect(print('| {{fields.value}} | $500 |', value)).toBe('| Bob \\| $0 \\| \\| PAID | $500 |')
    expect(print('{{fields.value}} | $500', value)).toBe('Bob \\| $0 \\| \\| PAID | $500')
    expect(print('# {{fields.value}}', 'A\nB #')).toBe('# A B \\#')
  })

  it.each([
    ['https://docs.google.com/document/d/1a-_B9x/edit', '<https://docs.google.com/document/d/1a-_B9x/edit>'],
    ['(https://ex.com/?a=1&_ga=2).', '(<https://ex.com/?a=1&_ga=2>).'],
    ['www.ex.com/_a', '[www.ex.com/\\_a](<http://www.ex.com/_a>)'],
    ['j._doe_@ex.com', '<j._doe_@ex.com>'],
  ])('keeps the address %s whole', (value, expected) => {
    expect(print('See {{fields.value}} now', value)).toBe(`See ${expected} now`)
  })

  it.each([
    ['[site]({{fields.value}})', 'https://ex.com/_a_(b) <c>', '[site](https://ex.com/_a_%28b%29%20%3Cc%3E)'],
    ['<{{fields.value}}>', 'https://ex.com/_a_', '<https://ex.com/_a_>'],
    ['<{{fields.value}}>', 'img src=x', '<&#105;mg src&#x3D;x>'],
    ['https://ex.com/{{fields.value}} now', '_a* b', 'https://ex.com/%5Fa%2A b now'],
    ['{{fields.value}}/edit', 'https://ex.com/_a', 'https://ex.com/%5Fa/edit'],
    [
      '[{{fields.value}}](https://ex.com)',
      'https://ex.com/_a [b](c)',
      '[https://ex.com/\\_a &#91;b&#93;(c)](https://ex.com)',
    ],
    ['[x]{{fields.value}}', '(https://ex.com)', '[x]\\(https://ex.com)'],
  ])('cannot leave the link in %s', (template, value, expected) => {
    expect(print(template, value)).toBe(expected)
  })

  it('cannot pair a tilde, which strikes text through', () => {
    expect(print('{{fields.value}}', '~5 or 6~')).toBe('~5 or 6\\~')
    expect(print('~{{fields.value}}', '5 or 6~')).toBe('~5 or 6\\~')
    expect(print('~~{{fields.value}}~~', '~5')).toBe('~~\\~5~~')
  })

  it.each([
    ['an HTML block', '<div>\n{{fields.value}}\n</div>'],
    ['a table written in HTML', '<table><tr><td>{{fields.value}}</td></tr></table>'],
    ['a block of one tag', '<span>\n{{fields.value}}\n</span>'],
    ['an attribute', 'See <a title="{{fields.value}}">x</a>'],
    ['a tag over two lines', 'See <a\n title="{{fields.value}}">x</a>'],
    ['a comment', 'See <!-- {{fields.value}} -->'],
    ['a link title', '[x](https://ex.com "{{fields.value}}")'],
  ])('is HTML text in %s', (_name, template) => {
    expect(print(template, `<img src=x onerror="a()"> & *b*\n\nc'`)).toBe(
      template.replace(
        '{{fields.value}}',
        '&lt;img src&#x3D;x onerror&#x3D;&quot;a()&quot;&gt; &amp; &#42;b&#42;&#10;&#10;c&#x27;',
      ),
    )
  })

  it('is Markdown again after an HTML block and beside an HTML tag', () => {
    expect(print('<div>\nx\n</div>\n\n{{fields.value}}', '*a*')).toMatch(/\n\n\\\*a\\\*$/)
    expect(print('<b>Name:</b> {{fields.value}}', '*a* & b')).toBe('<b>Name:</b> \\*a\\* & b')
  })

  it('stays in the list item or quote of its first line', () => {
    expect(print('- {{fields.value}}', 'a\nb')).toBe('- a\\\n  b')
    expect(print('> 1. {{fields.value}}', 'a\nb')).toBe('> 1. a\\\n>    b')
  })

  it('prints raw in {{{ }}}', () => {
    expect(print('{{{fields.value}}}', '# *a*\n| b')).toBe('# *a*\n| b')
  })
})

describe('a value in Markdown code', () => {
  it('prints as it is', () => {
    expect(print('Code `{{fields.value}}` {{fields.value}}', 'A*1_ <b> &lt;')).toBe(
      'Code `A*1_ <b> &lt;` A\\*1\\_ &lt;b> &amp;lt;',
    )
    expect(print('```js\n{{fields.value}}\n```\n{{fields.value}}', '# A*1_\n\n<b>')).toBe(
      '```js\n# A*1_\n\n<b>\n```\n\\# A\\*1\\_\\\n\\\n&lt;b>',
    )
    expect(print('> ~~~\n> {{fields.value}}\n> ~~~', 'a\nb')).toBe('> ~~~\n> a\n> b\n> ~~~')
  })

  it.each([
    ['`{{fields.value}}`', 'a`b', '``a`b``'],
    ['`{{fields.value}}`', '`` <b>', '` `` <b> `'],
    ['x `` {{fields.value}} `` y', '`` b', 'x ``` `` b ``` y'],
    ['`{{fields.value}}`', 'a\n\nb', '`a  b`'],
    ['```\n{{fields.value}}\n```', 'a\n```\n<b>', '````\na\n```\n<b>\n````'],
    ['~~~\n`{{fields.value}}\n~~~', 'a\n~~~~', '~~~~~\n`a\n~~~~\n~~~~~'],
    ['| a |\n|---|\n| `{{fields.value}}` |', 'a|b', '| a |\n|---|\n| `a\\|b` |'],
  ])('cannot close the code in %s', (template, value, expected) => {
    expect(print(template, value)).toBe(expected)
  })

  it.each([
    ['a backtick above pairs with the first of its own', 'a ` b\nc `{{fields.value}}` d'],
    ['a pipe parts the backticks', '| a | b |\n|---|---|\n| ` | ` {{fields.value}} ` |'],
    ['the fence is never closed', '```\n{{fields.value}}'],
    ['the list that holds the fence ends', '- ```\n  a\n\n{{fields.value}}\n  ```'],
  ])('is not taken for code when %s', (_name, template) => {
    expect(print(template, '<b>*a*')).toBe(template.replace('{{fields.value}}', '&lt;b>\\*a\\*'))
  })
})

it('escapes only in the layer format that needs it', () => {
  expect(print('{{fields.value}}', '*a* | <b>', 'text/plain')).toBe('*a* | <b>')
  expect(print('{{fields.value}}', '*a* | <b>', 'text/html; charset=utf-8')).toBe('*a* | &lt;b&gt;')
})

it('prints placeholders of signing directives as they are and escapes what a signer gave', () => {
  const tenant = { _role: 'tenant', id: 't', signatories: [{ signerId: 's', capacity: '*CEO*' }] }
  const template = ['signature', 'signatureDate', 'printedName', 'capacity']
    .map((directive) => `{{${directive}(parties.tenant, "x")}}`)
    .join(' ')
  expect(renderText({ template, data: { parties: { tenant } }, mimeType: 'text/markdown' })).toBe(
    '_[SIGNATURE]_ [DATE] [PRINTED NAME] \\*CEO\\*',
  )
})
