const SPACE = /[\t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/u
const INVISIBLE = /[\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u

const LOOKALIKES = new Map<string, readonly string[]>([
  ['\u2010', ['-']],
  ['\u2011', ['\u2010', '-']],
  ['\u2012', ['\u2013', '-']],
  ['\u2015', ['\u2014', '-']],
  ['\u2212', ['-']],
  ['\ufe63', ['-']],
  ['\uff0d', ['-']],
  ['\u2028', ['\n']],
  ['\u2029', ['\n']],
])

function lookalikes(character: string): readonly string[] {
  if (SPACE.test(character)) return [' ']
  if (INVISIBLE.test(character)) return ['']
  return LOOKALIKES.get(character) ?? []
}

export function drawableText(text: string, covers: (character: string) => boolean): string {
  const drawable = (character: string) => character === '\n' || character === '\r' || covers(character)
  if ([...text].every(drawable)) return text
  return [...text.normalize('NFC')]
    .map((character) => {
      if (drawable(character)) return character
      return lookalikes(character).find((item) => item === '' || drawable(item)) ?? character
    })
    .join('')
}
