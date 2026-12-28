import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { fontCoverage } from '../src/font-coverage'
import { fontSubsets } from '../src/takumi-fonts'
import { DEFAULT_FONT_FAMILY, MissingGlyphError, pdfFonts, renderPdf, resolveFontResources } from '../src'
import { readPdf } from './pdf-reader'

const require = createRequire(import.meta.url)
const liberation = (style: string) =>
  join(dirname(require.resolve('pdfjs-dist/package.json')), 'standard_fonts', `LiberationSans-${style}.ttf`)
const interFile = (subset: string) => `@fontsource-variable/inter/files/inter-${subset}-wght-normal.woff2`
const face = (source: string, more = {}) => ({ family: 'Application Sans', source, ...more })

function withoutTilde(file: string): string {
  const font = readFileSync(file)
  const tables = Array.from({ length: font.readUInt16BE(4) }, (_, index) => 12 + index * 16)
  const cmap = font.readUInt32BE(tables.find((at) => font.toString('latin1', at, at + 4) === 'cmap')! + 8)
  for (let index = 0; index < font.readUInt16BE(cmap + 2); index++) {
    const subtable = cmap + font.readUInt32BE(cmap + 8 + index * 8)
    if (font.readUInt16BE(subtable) !== 4) continue
    const segments = font.readUInt16BE(subtable + 6) / 2
    for (let at = subtable + 14; at < subtable + 14 + segments * 2; at += 2)
      if (font.readUInt16BE(at) === 0x7e) font.writeUInt16BE(0x7d, at)
  }
  const covered = fontCoverage(font)
  expect([covered.has(0x7d), covered.has(0x7e)]).toEqual([true, false])
  return `data:font/ttf;base64,${font.toString('base64')}`
}

async function embeddedFonts(...args: Parameters<typeof renderPdf>): Promise<string[]> {
  const { bytes } = await renderPdf(...args)
  const names = new TextDecoder('latin1').decode(bytes).matchAll(/\/BaseFont\s*\/[A-Z]{6}\+([-\w]+)/g)
  return [...new Set([...names].map(([, name]) => name!))].sort()
}

async function words(...[element, options]: Parameters<typeof renderPdf>) {
  return (await readPdf((await renderPdf(element, options)).bytes))[0]!.items.filter((item) => item.text.trim() !== '')
}
async function text(...args: Parameters<typeof renderPdf>): Promise<string> {
  return (await readPdf((await renderPdf(...args)).bytes))[0]!.text.replaceAll(/\s+/gu, ' ')
}
async function refusal(...args: Parameters<typeof renderPdf>): Promise<MissingGlyphError> {
  const error = await renderPdf(...args).then(
    () => undefined,
    (cause: unknown) => cause,
  )
  expect(error).toBeInstanceOf(MissingGlyphError)
  return error as MissingGlyphError
}

describe('a Takumi document with no face of its own', () => {
  it.each([
    'Łukasz Żółć, Čeština, İstanbul ğ',
    'Nguyễn Thị Hạnh, Đỗ Ước',
    'Иван Щукін, Ћирило',
    'José Müller €5 – “q” ½ §',
  ])('prints %s in the shipped faces', async (name) => {
    const { fontResources } = await renderPdf(<p>{name}</p>)
    expect(new Set(fontResources?.map((font) => font.family))).toEqual(new Set([DEFAULT_FONT_FAMILY]))
    expect(await text(<p>{name}</p>)).toBe(name)
  })

  it('refuses characters no face covers, and names them and their text', async () => {
    const error = await refusal(
      <div>
        <p>Name: Ada</p>
        <p>Name: 李小龙</p>
        <span className="font-bold">Γιώργος אב 李</span>
      </div>,
    )
    expect(error.characters.slice(0, 4)).toEqual(['李', '小', '龙', 'Γ'])
    expect(error.texts).toEqual(['Name: 李小龙', 'Γιώργος אב 李'])
    expect(error.message).toMatch(
      /^No font face of this render has a glyph for 李 \(U\+674E\), (?:. \(U\+[0-9A-F]{4}\), ){8}ς \(U\+03C2\) and 2 more, in "Name: 李小龙", .*Supply a face/,
    )
  })

  it.each(['header', 'footer', 'stamp'] as const)('refuses them in a %s', async (slot) => {
    const error = await refusal(<p>Body</p>, { furniture: { [slot]: <span>☐ Draft</span> } })
    expect(error.characters).toEqual(['☐'])
  })

  it('checks the text as its class prints it', async () => {
    expect((await refusal(<p className="uppercase">5 µg</p>)).characters).toEqual(['Μ'])
    expect(await text(<p className="uppercase">5 kg</p>)).toBe('5 KG')
    expect(await text(<p>5 µg</p>)).toMatch(/^5 [µμ]g$/u)
  })

  it('does not refuse spaces, invisible characters, or a letter with a separate accent', async () => {
    const value = 'a\u00a0b\u202fc\u3000d\u200be\u00adf\ufeffg\u2060h Jose\u0301\n\tK'
    expect((await text(<p>{value}</p>)).normalize('NFC')).toContain('José')
  })

  it.each([
    ...['\v', '\f', '\u0085', '\u1680', '\u2028', '\u2029'].map((character) => [character, 'one two'] as const),
    ...['\u115f', '\u1160', '\u3164', '\uffa0', '\u{1bca0}'].map((character) => [character, 'onetwo'] as const),
  ])('draws text around %j, which the engine alone refuses', async (character, drawn) => {
    const value = `one${character}two`
    expect(await text(<p>{value}</p>)).toBe(drawn)
    expect(await text(<p className="whitespace-pre-line uppercase">{value}</p>)).toBe(drawn.toUpperCase())
    await renderPdf(<p>Body</p>, { furniture: { footer: <span>{value}</span> } })
  })

  it('does not check text that is not displayed', async () => {
    const element = (
      <div>
        <span className="hidden">→</span>
        <div style={{ display: 'none' }}>
          <p className="block">☐</p>
        </div>
        <p>Paid</p>
      </div>
    )
    expect(await text(element)).toBe('Paid')
    expect((await refusal(<p className="hidden block">→</p>)).characters).toEqual(['→'])
  })

  it('refuses a control character, which has no glyph', async () => {
    const error = await refusal(<p>{'a\u0007b'}</p>)
    expect(error.message).toContain('glyph for U+0007, in')
  })
})

describe('a Takumi document with faces of its own', () => {
  it('prints what they lack in the shipped faces, and refuses the rest', async () => {
    const fonts = [face(interFile('greek'))]
    expect(await text(<p>Γιώργος Иван Ada</p>, { fonts })).toBe('Γιώργος Иван Ada')
    expect((await refusal(<p>Γιώργος 李</p>, { fonts })).characters).toEqual(['李'])
  })

  it('does not draw in a face that only an earlier render supplied', async () => {
    expect(await text(<p>Γιώργος</p>, { fonts: [face(interFile('greek'))] })).toBe('Γιώργος')
    expect((await refusal(<p>Γιώργος</p>)).characters.join('')).toBe('Γιώργος')
  })

  it('keeps the kerning of Latin text whatever the order of the subsets', async () => {
    const width = async (subsets: string[]) => {
      const [word] = await words(<p>AVATAR</p>, { fonts: subsets.map((subset) => face(interFile(subset))) })
      expect(word!.text).toBe('AVATAR')
      return word!.widthPx
    }
    const alone = await width(['latin'])
    expect(await width(['latin', 'latin-ext', 'greek'])).toBeCloseTo(alone, 3)
    expect(await width(['greek', 'latin-ext', 'latin'])).toBeCloseTo(alone, 3)
  })

  it('draws each weight and style in its own file', async () => {
    const styles = ['Regular', 'Bold', 'Italic', 'BoldItalic']
    const lines = [
      <span key="r">Regular</span>,
      <span key="b" className="font-bold">
        Bold
      </span>,
      <span key="i" className="italic">
        Italic
      </span>,
      <span key="bi" className="font-bold italic">
        Both
      </span>,
    ]
    const embedded = (order: string[]) =>
      embeddedFonts(<div className="flex flex-col">{lines}</div>, {
        fonts: order.map((style) => face(liberation(style))),
      })
    const all = ['LiberationSans', 'LiberationSans-Bold', 'LiberationSans-BoldItalic', 'LiberationSans-Italic']
    expect(await embedded(styles)).toEqual(all)
    expect(await embedded([...styles].reverse())).toEqual(all)
  })

  it('draws in a WOFF file as it does in the same face packed as WOFF2', async () => {
    const draw = async (extension: string) => {
      const source = `@fontsource/noto-sans-symbols-2/files/noto-sans-symbols-2-braille-400-normal.${extension}`
      const [word] = await words(<p>{'\u2801\u28ff'}</p>, { fonts: [face(source)] })
      return word
    }
    expect((await draw('woff'))?.text).toBe('\u2801\u28ff')
    expect(await draw('woff')).toEqual(await draw('woff2'))
  })

  it('sets an accented letter whole, in the subset that has it', async () => {
    const fonts = ['latin', 'latin-ext', 'vietnamese'].map((subset) => face(interFile(subset)))
    expect(await text(<p>Nguyễn Thị Hạnh, Łódź, Ánh, José</p>, { fonts })).toBe('Nguyễn Thị Hạnh, Łódź, Ánh, José')
  })

  it('keeps a face that lacks a Latin character for the text it covers', async () => {
    const fonts = [face(withoutTilde(liberation('Regular')))]
    expect(await embeddedFonts(<p>Contract for Ada</p>, { fonts })).toEqual(['LiberationSans'])
    expect(await embeddedFonts(<p>Contract for Łukasz</p>, { fonts })).toEqual(['LiberationSans'])
    expect(await embeddedFonts(<p>Contract for Ada ~</p>, { fonts })).toEqual(['Geist-Regular', 'LiberationSans'])
    const files = await resolveFontResources([...fonts, { family: 'Second Sans', source: interFile('latin') }])
    expect((await fontSubsets(files)).map(({ family }) => family)).toEqual(['Application Sans', 'Second Sans'])
  })

  it('draws bold text in a bold file that covers less than the regular one', async () => {
    const fonts = [face(liberation('Regular')), face(interFile('latin'))]
    expect((await fontSubsets(await resolveFontResources(fonts))).map(({ faces }) => faces.length)).toEqual([2, 1, 1])
    expect(await embeddedFonts(<p className="font-bold">Paid</p>, { fonts })).toEqual(['Inter-Bold'])
  })

  it('does not group the subsets of one family', async () => {
    const shipped = ['latin', 'latin-ext', 'vietnamese', 'cyrillic', 'cyrillic-ext']
    const sources = shipped.map((subset) =>
      fileURLToPath(new URL(`../fonts/geist-${subset}-wght-normal.woff2`, import.meta.url)),
    )
    for (const files of [sources, ['latin', 'latin-ext', 'greek', 'vietnamese'].map(interFile)]) {
      const subsets = await fontSubsets(await resolveFontResources(files.map((source) => face(source))))
      expect(subsets.map(({ faces }) => faces.length)).toEqual(files.map(() => 1))
    }
  })

  it('refuses a file that is not a font, and names it', async () => {
    const files = await resolveFontResources([
      { family: 'Broken', source: `data:font/ttf;base64,${btoa('not a font')}` },
    ])
    await expect(pdfFonts(files)).rejects.toThrow(/font face "Broken".*not a TrueType, OpenType, WOFF or WOFF2 font/)
  })
})
