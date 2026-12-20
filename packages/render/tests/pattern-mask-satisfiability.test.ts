import { describe, expect, it } from 'vitest'
import { parseMask } from '@asterdoc/format'
import { patternMatchesMask } from '../src/pdf/pattern-bounds'

describe('patternMatchesMask', () => {
  it('rejects patterns expecting mask literals, wrong lengths, or wrong token classes', () => {
    expect(patternMatchesMask('^[0-9]{3}-[0-9]{2}-[0-9]{4}$', '###-##-####')).toBe('unsatisfiable')
    expect(patternMatchesMask('[0-9]{3}-[0-9]{2}-[0-9]{4}', '###-##-####')).toBe('unsatisfiable')
    expect(patternMatchesMask('^\\d{2}-\\d{7}$', '##-#######')).toBe('unsatisfiable')
    expect(patternMatchesMask('^A-[0-9]{9}$', 'A-#########')).toBe('unsatisfiable')
    expect(patternMatchesMask('^A[0-9]{9}$', 'A-#########')).toBe('unsatisfiable')
    expect(patternMatchesMask('^[0-9]{10}$', '###-##-####')).toBe('unsatisfiable')
    expect(patternMatchesMask('^[0-9]{8}$', '###-##-####')).toBe('unsatisfiable')
    expect(patternMatchesMask('^[A-Z]{9}$', '###-##-####')).toBe('unsatisfiable')
    expect(patternMatchesMask('^$', '###')).toBe('unsatisfiable')
    expect(patternMatchesMask('^a|b$', '###')).toBe('unsatisfiable')
    expect(patternMatchesMask('^[^0-9]+$', '###')).toBe('unsatisfiable')
    expect(patternMatchesMask('^\\D+$', '###')).toBe('unsatisfiable')
    expect(patternMatchesMask('^\\W+$', '***')).toBe('unsatisfiable')
    expect(patternMatchesMask('^\\s+$', '***')).toBe('unsatisfiable')
    expect(patternMatchesMask('^[]$', '***')).toBe('unsatisfiable')
    expect(patternMatchesMask('^\\0$', '###')).toBe('unsatisfiable')
    expect(patternMatchesMask('^\\f$', '@@@')).toBe('unsatisfiable')
    expect(patternMatchesMask('^\\v$', '@@@')).toBe('unsatisfiable')
  })

  it('accepts valid canonical patterns, unanchored searches, and anchored alternations', () => {
    expect(patternMatchesMask('^[0-9]{9}$', '###-##-####')).toBe('satisfiable')
    expect(patternMatchesMask('^[0-8]\\d{8}$', '###-##-####')).toBe('satisfiable')
    expect(patternMatchesMask('^(000|0[3-9][0-9]|[1-6][0-9][0-9])$', '# # #')).toBe('satisfiable')
    expect(patternMatchesMask('^(000|0[3-9]\\d|[1-6]\\d\\d)$', '# # #')).toBe('satisfiable')
    expect(patternMatchesMask('^(0[1-9]|1[0-2])[0-9]{4}$', '##-####')).toBe('satisfiable')
    expect(patternMatchesMask('^(0[1-9]|1[0-2]|2[1-9]|3[0-2])[0-9]{7}$', '#########')).toBe('satisfiable')
    expect(patternMatchesMask('[0-9]{3}', '#####')).toBe('satisfiable')
    expect(patternMatchesMask('123', '###-##-####')).toBe('satisfiable')
    expect(patternMatchesMask('^1|2$', '###')).toBe('satisfiable')
    expect(patternMatchesMask('^a|2$', '###')).toBe('satisfiable')
    expect(patternMatchesMask('^[^0-9]+$', '@@@')).toBe('satisfiable')
    expect(patternMatchesMask('^\\D+$', '@@@')).toBe('satisfiable')
    expect(patternMatchesMask('^\\S+$', '***')).toBe('satisfiable')
    expect(patternMatchesMask('^[^]+$', '***')).toBe('satisfiable')
    expect(patternMatchesMask('^[-a]{2}$', '@@')).toBe('satisfiable')
    expect(patternMatchesMask('^[\\d-]{3}$', '###')).toBe('satisfiable')
    expect(patternMatchesMask('^\\x30\\u0031\\d$', '###')).toBe('satisfiable')
    expect(patternMatchesMask('^\\d+?$', '###')).toBe('satisfiable')
    expect(patternMatchesMask('^\\d{1,3}?$', '###')).toBe('satisfiable')
    expect(patternMatchesMask('a{0}', '###')).toBe('satisfiable')
    expect(patternMatchesMask('(|123)', '###')).toBe('satisfiable')
  })

  it('handles huge quantifiers without hanging and over-approximates lookarounds safely', () => {
    expect(patternMatchesMask('^[0-9]{1000000}$', '###')).toBe('unsatisfiable')
    expect(patternMatchesMask('^([0-9]?){1000000}$', '###')).toBe('satisfiable')
    expect(patternMatchesMask('^(?:){1000000}[0-9]{3}$', '###')).toBe('satisfiable')
    expect(patternMatchesMask('^(?=123)[0-9]{3}$', '###')).toBe('satisfiable')
    expect(patternMatchesMask('^(?!999)[0-9]{3}$', '###')).toBe('satisfiable')
    expect(patternMatchesMask('^(?=[0-9]{3}$)(?=[a-z]{3}$)', '###')).toBe('satisfiable')
    expect(patternMatchesMask('^\\b[0-9]{3}\\b$', '###')).toBe('satisfiable')
  })

  it('returns unknown for unsupported constructs so false positives cannot occur', () => {
    expect(patternMatchesMask('^(\\d)\\1$', '##')).toBe('unknown')
    expect(patternMatchesMask('^(?<d>\\d)\\k<d>$', '##')).toBe('unknown')
    expect(patternMatchesMask('^\\u{41}$', '@')).toBe('unknown')
    expect(patternMatchesMask('^\\cA$', '@')).toBe('unknown')
    expect(patternMatchesMask('^\\01$', '##')).toBe('unknown')
    expect(patternMatchesMask('^\\p{L}$', '@')).toBe('unknown')
    expect(patternMatchesMask('^(?i:abc)$', '@@@')).toBe('unknown')
    expect(patternMatchesMask('^[0-9]{5,2}$', '###')).toBe('unknown')
    expect(patternMatchesMask('^[a-\\d]$', '*')).toBe('unknown')
    expect(patternMatchesMask('^[^\\s-a]$', '#')).toBe('unknown')
    expect(patternMatchesMask('^[^\\s-~]$', '*')).toBe('unknown')
    expect(patternMatchesMask('^[^\\s-9A-Za-z]$', '*')).toBe('unknown')
    expect(patternMatchesMask('^[^\\d-A-Za-z]$', '@')).toBe('unknown')
    expect(patternMatchesMask('^[\\d-a]{3}$', '###')).toBe('unknown')
    expect(patternMatchesMask('^[\\w-a-z]$', '*')).toBe('unknown')
  })

  it('never reports unsatisfiable when real JS RegExp matches a canonical mask value (differential fuzz)', () => {
    let seed = 0x5eed1234
    const nextInt = (max: number): number => {
      seed = (seed + 0x6d2b79f5) | 0
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((((t ^ (t >>> 14)) >>> 0) / 4294967296) * max) | 0
    }
    const pick = <T>(items: readonly T[]): T => items[nextInt(items.length)]!

    const maskTokens = ['#', '@', '*'] as const
    const literals = ['', '-', ' ', '/', 'A-'] as const
    const atoms = [
      '\\d',
      '\\D',
      '\\w',
      '\\W',
      '\\s',
      '\\S',
      '.',
      '[0-9]',
      '[0-5]',
      '[a-z]',
      '[A-Z]',
      '[A-Za-z0-9]',
      '[^0-9]',
      '[^a-z]',
      '[^-]',
      '[^\\s-a]',
      '[^\\d-A-Z]',
      '[\\w-a-z]',
      '[\\s-a]',
      '[]',
      '[^]',
      '0',
      '1',
      '9',
      'a',
      'A',
      'Z',
      '-',
      ' ',
      '\\0',
      '\\f',
      '\\v',
      '\\x31',
      '\\u0041',
      '(?=\\d)',
      '(?!-)',
      '\\b',
      '^',
      '$',
    ] as const
    const quantifiers = ['', '', '', '?', '*', '+', '*?', '+?', '??', '{0}', '{1}', '{2}', '{1,2}', '{1,3}?'] as const

    const buildSeq = (depth: number): string => {
      const length = 1 + nextInt(4)
      let out = ''
      for (let i = 0; i < length; i++) {
        let part: string
        if (depth < 2 && nextInt(5) === 0) {
          const branches = 1 + nextInt(3)
          const inner = Array.from({ length: branches }, () => buildSeq(depth + 1)).join('|')
          part = nextInt(2) === 0 ? `(?:${inner})` : `(${inner})`
        } else {
          part = pick(atoms)
        }
        const quant = part === '^' || part === '$' || part === '\\b' || part.startsWith('(?') ? '' : pick(quantifiers)
        out += part + quant
      }
      return out
    }

    const digits = '0123456789'
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
    const alnum = digits + letters

    let testedPairs = 0
    let matchedCases = 0
    for (let trial = 0; trial < 2000; trial++) {
      const tokenCount = 1 + nextInt(6)
      let mask = ''
      for (let i = 0; i < tokenCount; i++) {
        if (i > 0 && nextInt(3) === 0) mask += pick(literals)
        mask += pick(maskTokens)
      }
      const parsed = parseMask(mask)
      const tokens = parsed.slots.flatMap((slot) => (slot.kind === 'token' ? [slot.token] : []))

      const prefix = nextInt(3) === 0 ? '^' : ''
      const suffix = nextInt(3) === 0 ? '$' : ''
      const pattern =
        nextInt(3) === 0 ? `${prefix}${buildSeq(0)}|${buildSeq(0)}${suffix}` : `${prefix}${buildSeq(0)}${suffix}`

      let regex: RegExp
      try {
        regex = new RegExp(pattern)
      } catch {
        continue
      }
      testedPairs++
      const verdict = patternMatchesMask(pattern, parsed)

      for (let sample = 0; sample < 25; sample++) {
        let candidate = ''
        for (const token of tokens) {
          const pool = token === '#' ? digits : token === '@' ? letters : alnum
          candidate += pool[nextInt(pool.length)]!
        }
        if (regex.test(candidate)) {
          matchedCases++
          expect(verdict, `False positive: mask=${mask} pattern=${pattern} matched=${candidate}`).not.toBe(
            'unsatisfiable',
          )
          break
        }
      }
    }

    expect(testedPairs).toBeGreaterThan(1500)
    expect(matchedCases).toBeGreaterThan(200)
  })
})
