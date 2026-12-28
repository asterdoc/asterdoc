import { readFile } from 'node:fs/promises'
import type { Node } from '@takumi-rs/helpers'
import type { FontLoader } from 'takumi-pdf'

import { MissingGlyphError, REPORTED_TEXTS, shortened } from './adapter'
import { fontCoverage, withoutWoffPacking } from './font-coverage'
import { FontResourceError, type PdfFontFile } from './resources'
import { splitClasses } from './tailwind'

interface Face {
  family: string
  data: Uint8Array
  covered: ReadonlySet<number>
}

export interface FontSubset {
  family: string
  name: string
  faces: readonly Face[]
}

const coverages = new WeakMap<Uint8Array, ReadonlySet<number>>()

async function readFace(file: PdfFontFile): Promise<Face> {
  const { family, path: source } = file
  const data = file.data ?? new Uint8Array(await readFile(source))
  let covered = coverages.get(data)
  if (covered === undefined) {
    try {
      covered = fontCoverage(data)
    } catch (cause) {
      throw new FontResourceError({ family, source }, 'the file is not a TrueType, OpenType, WOFF or WOFF2 font', {
        cause,
      })
    }
    coverages.set(data, covered)
  }
  return { family, data: withoutWoffPacking(data), covered }
}

function isSameSubset(a: Face, b: Face): boolean {
  if (a.family !== b.family) return false
  let shared = 0
  for (const codepoint of a.covered) if (b.covered.has(codepoint)) shared++
  const size = setsLatin(a) && setsLatin(b) ? Math.min : Math.max
  return shared * 2 > size(a.covered.size, b.covered.size)
}

function missingLatin(face: Face): number {
  let missing = 0
  for (let codepoint = 0x20; codepoint < 0x7f; codepoint++) if (!face.covered.has(codepoint)) missing++
  return missing
}

function setsLatin(face: Face): boolean {
  return missingLatin(face) < 0x30
}

export async function fontSubsets(files: readonly PdfFontFile[]): Promise<FontSubset[]> {
  const subsets: Face[][] = []
  for (const face of await Promise.all(files.map(readFace))) {
    const subset = subsets.find((each) => isSameSubset(each[0]!, face))
    if (subset === undefined) subsets.push([face])
    else subset.push(face)
  }
  const families = [...new Set(subsets.map(([face]) => face!.family))]
  const ordered = families.flatMap((family) => {
    const own = subsets
      .filter(([face]) => face!.family === family)
      .sort((a, b) => missingLatin(a[0]!) - missingLatin(b[0]!))
    const alone = own
      .filter((faces) => new Set(faces.map((face) => face.covered.size)).size > 1)
      .flatMap((faces) => faces.map((face) => [face]))
    return [...own, ...alone]
  })
  return ordered.map((faces, order) => {
    const { family } = faces[0]!
    return { family, name: `${family} ${String(order).padStart(4, '0')}`, faces }
  })
}

function unicodeRange(covered: ReadonlySet<number>): [number, number][] {
  const ranges: [number, number][] = []
  for (const codepoint of [...covered].sort((a, b) => a - b)) {
    const last = ranges.at(-1)
    if (last !== undefined && last[1] === codepoint - 1) last[1] = codepoint
    else ranges.push([codepoint, codepoint])
  }
  return ranges
}

export function fontLoaders(
  subsets: readonly FontSubset[],
  stacked: ReadonlySet<string> = new Set<string>(),
): FontLoader[] {
  return [...subsets].reverse().flatMap(({ family, name, faces }) =>
    faces.flatMap(({ data, covered }, index) => {
      const inFamily = {
        key: `${name} ${index}`,
        name: family,
        unicodeRange: unicodeRange(covered),
        data: () => data,
      }
      return stacked.has(name) ? [inFamily, { key: `${name} ${index} alone`, name, data: () => data }] : [inFamily]
    }),
  )
}

/**
 * The faces one render embeds, as the engine's own loaders.
 *
 * Built from the prepared input's file list rather than resolved again here, so
 * the two adapters cannot embed different files: one is given the list as
 * `@font-face` rules and the other as loaders, and both lists are the same list.
 *
 * Each face serves the characters it covers, as a browser's `unicode-range`
 * does, and where two faces cover one character the last registered wins. So in
 * each family the subset with the most basic Latin is registered last, which
 * keeps a Latin word in one face and its kerning with it.
 */
export async function pdfFonts(files: readonly PdfFontFile[]): Promise<FontLoader[]> {
  return fontLoaders(await fontSubsets(files))
}

const NEEDS_NO_GLYPH = /^[\p{White_Space}\p{Default_Ignorable_Code_Point}]$/u
const REFUSED_BREAK = /[\v\f\u0085\u2028\u2029]/gu
const REFUSED_FILLER = /[\u1680\u115f\u1160\u3164\uffa0\u{1bca0}-\u{1bca3}]/gu
const DISPLAY_CLASS = /^(?:block|inline-block|inline|flex|hidden)$/
const CASE_CLASS = /^(?:uppercase|lowercase|capitalize|normal-case)$/

function inCase(text: string, textCase: string): string {
  if (textCase === 'uppercase') return text.toUpperCase()
  if (textCase === 'lowercase') return text.toLowerCase()
  if (textCase === 'capitalize') return text.replace(/(?<![\p{L}\p{M}])\p{L}/gu, (letter) => letter.toUpperCase())
  return text
}

function subsetWith(character: string, subsets: readonly FontSubset[]): number {
  const codepoint = character.codePointAt(0)!
  return subsets.findIndex(({ faces }) => faces.some((face) => face.covered.has(codepoint)))
}

function withoutRefusedBlanks(text: string, subsets: readonly FontSubset[]): string {
  return text.replace(REFUSED_BREAK, ' ').replace(REFUSED_FILLER, (character) => {
    if (subsetWith(character, subsets) !== -1) return character
    return character === '\u1680' ? ' ' : ''
  })
}

function missingCharacters(text: string, subsets: readonly FontSubset[]): string[] {
  const missing = (part: string) =>
    [...part].filter((character) => !NEEDS_NO_GLYPH.test(character) && subsetWith(character, subsets) === -1)
  if (missing(text).length === 0) return []
  return [...new Intl.Segmenter().segment(text)].flatMap(({ segment }) =>
    missing(segment).length === 0 ? [] : missing(segment.normalize('NFC')),
  )
}

function accentStack(text: string, subsets: readonly FontSubset[]): string[] | undefined {
  const accented = [...text.normalize('NFC')].filter((character) => character.normalize('NFD') !== character)
  const first = accented.map((character) => subsetWith(character, subsets)).filter((index) => index > 0)
  if (first.length === 0) return undefined
  return [...new Set([...first.map((index) => subsets[index]!), ...subsets])].map(({ name }) => name)
}

export function drawableTrees<Trees extends object>(
  trees: Trees,
  subsets: readonly FontSubset[],
): { trees: Trees; stacked: ReadonlySet<string> } {
  const stacked = new Set<string>()
  const characters = new Set<string>()
  const texts: string[] = []

  const walk = (node: Node, inheritedCase = 'none', isInOwnFamily = false): Node => {
    const classes = splitClasses(node.tw ?? '')
    const display = node.style?.display ?? classes.filter((name) => DISPLAY_CLASS.test(name)).at(-1)
    if (display === 'none' || display === 'hidden') return node
    const caseClass = classes.filter((name) => CASE_CLASS.test(name))
    const textCase = String(node.style?.textTransform ?? caseClass.at(-1) ?? inheritedCase)
    const ownFamily = isInOwnFamily || node.style?.fontFamily !== undefined
    if (node.type === 'container') {
      return { ...node, children: node.children?.map((child) => walk(child, textCase, ownFamily)) }
    }
    if (node.type !== 'text') return node

    const drawn = { ...node, text: withoutRefusedBlanks(node.text, subsets) }
    const text = inCase(drawn.text, textCase)
    const missing = missingCharacters(text, subsets)
    for (const character of missing) characters.add(character)
    if (missing.length > 0 && texts.length < REPORTED_TEXTS) texts.push(shortened(text.replace(/\s+/gu, ' ').trim()))
    const stack = ownFamily ? undefined : accentStack(text, subsets)
    if (stack === undefined) return drawn
    for (const name of stack) stacked.add(name)
    const fontFamily = `${stack.map((name) => JSON.stringify(name)).join(', ')}, sans-serif`
    return { ...drawn, style: { ...node.style, fontFamily } }
  }

  const drawable = Object.entries(trees as Record<string, Node | undefined>).map(([key, root]) => [
    key,
    root && walk(root),
  ])
  if (characters.size > 0) throw new MissingGlyphError([...characters], texts)
  return { trees: Object.fromEntries(drawable) as Trees, stacked }
}
