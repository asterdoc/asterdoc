import { isWhitespaceCode } from './parser'
import { isDict, isRef, type PdfDict, type PdfModel, type PdfValue } from './syntax'

const DELIMITERS = new Set([...'()<>[]{}/%'].map((char) => char.charCodeAt(0)))
const INLINE_DATA_PROBE = 8

export function contentStreams(model: PdfModel, page: PdfDict): PdfValue[] {
  const contents = page.entries.get('Contents')
  const resolved = model.resolve(contents)
  if (Array.isArray(resolved)) return resolved
  return contents === undefined || contents === null ? [] : [contents]
}

export function pageContent(model: PdfModel, page: PdfDict): Uint8Array {
  const parts = contentStreams(model, page).flatMap((value) => {
    const record = isRef(value) ? model.record(value) : undefined
    return record?.stream && isDict(record.value) ? [model.decode(record.value, record.stream)] : []
  })
  if (parts.length === 1) return parts[0]!
  const joined = new Uint8Array(parts.reduce((total, part) => total + part.length + 1, 0))
  let cursor = 0
  for (const part of parts) {
    joined.set(part, cursor)
    cursor += part.length
    joined[cursor++] = 0x0a
  }
  return joined
}

/** How one content stream leaves the state a page draws in. */
export interface ContentBalance {
  /** How many `q` it leaves open. */
  open: number
  /** Whether it ends inside a text object, or undefined when it holds no `BT` or `ET`. */
  inText: boolean | undefined
  /** Where it holds a `Q` that closes no `q` of its own. */
  strayRestores: number[]
}

export function contentBalance(content: Uint8Array): ContentBalance {
  const strayRestores: number[] = []
  let open = 0
  let inText: boolean | undefined
  let at = 0
  const boundary = (position: number): boolean =>
    position >= content.length || isWhitespaceCode(content[position]!) || DELIMITERS.has(content[position]!)

  const skipString = (): void => {
    let depth = 0
    do {
      const code = content[at++]
      if (code === 0x5c) at++
      else if (code === 0x28) depth++
      else if (code === 0x29) depth--
    } while (depth > 0 && at < content.length)
  }
  const skipInlineImage = (): void => {
    for (; at < content.length; at++) {
      if (content[at] !== 0x45 || content[at + 1] !== 0x49) continue
      if (!isWhitespaceCode(content[at - 1]!) || !boundary(at + 2)) continue
      const after = content.subarray(at + 2, at + 2 + INLINE_DATA_PROBE)
      if (after.every((code) => (code >= 0x20 && code <= 0x7e) || isWhitespaceCode(code))) {
        at += 2
        return
      }
    }
  }

  while (at < content.length) {
    const code = content[at]!
    if (code === 0x28) skipString()
    else if (code === 0x25) while (at < content.length && content[at] !== 0x0a && content[at] !== 0x0d) at++
    else if (code === 0x2f) {
      at++
      while (!boundary(at)) at++
    } else if (boundary(at)) at++
    else {
      const start = at
      while (!boundary(at)) at++
      const length = at - start
      if (length === 1 && code === 0x71) open++
      else if (length === 1 && code === 0x51) {
        if (open > 0) open--
        else strayRestores.push(start)
      } else if (length === 2 && content[start + 1] === 0x54 && (code === 0x42 || code === 0x45)) inText = code === 0x42
      else if (length === 2 && code === 0x42 && content[start + 1] === 0x49) skipInlineImage()
    }
  }
  return { open, inText, strayRestores }
}
