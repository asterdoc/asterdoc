const WORD_NAMESPACES = new Set([
  'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  'http://purl.oclc.org/ooxml/wordprocessingml/main',
])

const MAX_DEPTH = 1000

export interface XmlElement {
  type: 'element'
  name: string
  prefix: string
  word: boolean
  start: number
  contentStart: number
  contentEnd: number
  end: number
  children: XmlNode[]
  holdsText: boolean
  paragraph?: number
}

export interface XmlText {
  type: 'text'
  value: string
  start: number
  end: number
}

export type XmlNode = XmlElement | XmlText

export class XmlError extends Error {}

export function isWord(node: XmlElement, name: string): boolean
export function isWord(node: XmlNode, name: string): node is XmlElement
export function isWord(node: XmlNode, name: string): boolean {
  return node.type === 'element' && node.word && node.name === name
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }

export function decodeXml(value: string): string {
  if (!value.includes('&')) return value
  return value.replace(
    /&(?:#x([\da-f]+)|#(\d+)|([^;&\s]*));?/gi,
    (entity, hex?: string, decimal?: string, name?: string) => {
      const code = hex ? Number.parseInt(hex, 16) : decimal ? Number(decimal) : undefined
      const text =
        code === undefined ? NAMED_ENTITIES[name ?? ''] : code <= 0x10ffff ? String.fromCodePoint(code) : undefined
      if (text === undefined || !entity.endsWith(';')) throw new XmlError(`${entity} is not an XML reference`)
      return text
    },
  )
}

export function encodeXml(value: string): string {
  return value
    .replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

const NAME = /[^\s<>/=&"']+/y
const ATTRIBUTE = /\s+([^\s<>/=&"']+)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/y
const TAG_END = /\s*(\/?)>/y

function matchAt(pattern: RegExp, source: string, offset: number): RegExpExecArray | null {
  pattern.lastIndex = offset
  return pattern.exec(source)
}

type Namespaces = Readonly<Record<string, string>>

export function parseXml(source: string): XmlElement {
  const document: XmlElement = {
    type: 'element',
    name: '',
    prefix: '',
    word: false,
    start: 0,
    contentStart: 0,
    contentEnd: source.length,
    end: source.length,
    children: [],
    holdsText: false,
  }
  const open: Array<{ element: XmlElement; qualified: string; namespaces: Namespaces }> = [
    { element: document, qualified: '', namespaces: {} },
  ]
  let paragraphs = 0
  let cursor = 0

  const until = (terminator: string, from: number): number => {
    const index = source.indexOf(terminator, from)
    if (index === -1) throw new XmlError('it ends inside markup')
    return index + terminator.length
  }
  const push = (value: string, end: number) => {
    const { element } = open.at(-1)!
    if (element === document && value.trim() !== '') throw new XmlError('it has text outside its root element')
    element.children.push({ type: 'text', value, start: cursor, end })
    cursor = end
  }
  const close = (element: XmlElement) => {
    open.pop()
    const parent = open.at(-1)!.element
    if (!isWord(element, 'p') && (element.holdsText || isWord(element, 't'))) parent.holdsText = true
  }

  while (cursor < source.length) {
    if (source[cursor] !== '<') {
      const next = source.indexOf('<', cursor)
      const end = next === -1 ? source.length : next
      push(decodeXml(source.slice(cursor, end)), end)
      continue
    }
    if (source.startsWith('<!--', cursor)) {
      push('', until('-->', cursor + 4))
      continue
    }
    if (source.startsWith('<![CDATA[', cursor)) {
      const end = until(']]>', cursor)
      push(source.slice(cursor + 9, end - 3), end)
      continue
    }
    if (source.startsWith('<?', cursor)) {
      push('', until('?>', cursor))
      continue
    }
    if (source.startsWith('<!', cursor)) throw new XmlError('it declares a document type')
    if (source.startsWith('</', cursor)) {
      const { element, qualified } = open.at(-1)!
      const end = until('>', cursor)
      if (element === document || source.slice(cursor + 2, end - 1).trimEnd() !== qualified)
        throw new XmlError(`${source.slice(cursor, end)} closes no open element`)
      element.contentEnd = cursor
      element.end = end
      close(element)
      cursor = end
      continue
    }

    const start = cursor
    const qualified = matchAt(NAME, source, start + 1)?.[0]
    if (!qualified) throw new XmlError('it has a < that starts no element')
    cursor = start + 1 + qualified.length
    let { namespaces } = open.at(-1)!
    for (
      let attribute = matchAt(ATTRIBUTE, source, cursor);
      attribute;
      attribute = matchAt(ATTRIBUTE, source, cursor)
    ) {
      cursor += attribute[0].length
      const name = attribute[1]!
      if (name === 'xmlns' || name.startsWith('xmlns:'))
        namespaces = { ...namespaces, [name.slice(6)]: decodeXml(attribute[2] ?? attribute[3] ?? '') }
    }
    const tagEnd = matchAt(TAG_END, source, cursor)
    if (!tagEnd) throw new XmlError(`the tag <${qualified} is not well-formed`)
    cursor += tagEnd[0].length
    const colon = qualified.indexOf(':')
    const prefix = qualified.slice(0, Math.max(colon, 0))
    const parent = open.at(-1)!.element
    if (parent === document && document.children.some((child) => child.type === 'element'))
      throw new XmlError('it has more than one root element')
    const element: XmlElement = {
      type: 'element',
      name: qualified.slice(colon + 1),
      prefix,
      word: WORD_NAMESPACES.has(namespaces[prefix] ?? ''),
      start,
      contentStart: cursor,
      contentEnd: cursor,
      end: cursor,
      children: [],
      holdsText: false,
    }
    if (isWord(element, 'p')) element.paragraph = ++paragraphs
    parent.children.push(element)
    open.push({ element, qualified, namespaces })
    if (open.length > MAX_DEPTH) throw new XmlError('its elements are nested too deeply')
    if (tagEnd[1]) close(element)
  }
  if (open.length > 1) throw new XmlError(`<${open.at(-1)!.qualified}> is not closed`)
  const root = document.children.find((child) => child.type === 'element')
  if (!root) throw new XmlError('it has no root element')
  return root
}
