import type { SelectionListStyle, SelectionListType } from './types'

export interface ListJoiner {
  readonly format: (items: readonly string[]) => string
}

const UNIT_JOINERS: Readonly<
  Record<string, { readonly pair: string; readonly middle: string; readonly last: string }>
> = {
  de: { pair: ' und ', middle: ', ', last: ' und ' },
  ar: { pair: ' و', middle: '، و', last: '، و' },
}

const BIDI_ISOLATES = /[\u2066-\u2069]/g

export function createListJoiner(locale: string, type: SelectionListType, style: SelectionListStyle): ListJoiner {
  const language = locale.split('-')[0]!
  const joiners = type === 'unit' ? UNIT_JOINERS[language] : undefined
  if (joiners) {
    return {
      format: (items) =>
        items.reduce((text, item, index) => {
          if (index === 0) return item
          const joiner = index < items.length - 1 ? joiners.middle : items.length === 2 ? joiners.pair : joiners.last
          return `${text}${joiner}${item}`
        }, ''),
    }
  }
  const list = new Intl.ListFormat(locale, { type, style })
  return {
    format: (items) => {
      const rest = [...items]
      return list
        .formatToParts(items)
        .map((part) => (part.type === 'element' ? rest.shift() : part.value.replace(BIDI_ISOLATES, '')))
        .join('')
    },
  }
}
