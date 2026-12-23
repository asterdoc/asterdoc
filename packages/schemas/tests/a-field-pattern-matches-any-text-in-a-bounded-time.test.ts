import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { describePatternProblem, findPatternProblem, FormFieldSchema } from '../src/zod'
import { MAX_PATTERN_INPUT_LENGTH } from '../src/zod/artifacts/form/pattern-cost'

const safe = [
  '^(\\d{1,3})(,\\d{3})*(\\.\\d{2})?$',
  '^[A-Z][a-z]*(?: [A-Z][a-z]*)*$',
  '^[a-z0-9]+(?:-[a-z0-9]+)*$',
  '^(?:Foo|Boo|Bar)+$',
  '^(\\d{2}/\\d{4}(, )?)*$',
  '^[0-9]{11}([,; ][0-9]{11}|[,;] [0-9]{11})*$',
  '^(AL|AK|AZ)(, (AL|AK|AZ))*$',
  '^[A-Z]{1,3}[A-Z0-9]{1,3}[A-Z]{1,3}$',
  '^[A-Za-z ]+ [A-Za-z ]+$',
  '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$',
  '^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$',
  '^(?=.*\\d)(?=.*[a-z])(?!.* ).{8,}$',
  '^(?<area>\\d{3})-\\d{4}$',
  '^[\\p{L}\\p{M}]+(?:[ -][\\p{L}\\p{M}]+)*$',
  '^[\\s -~\\u00A0-\\u024F]*$',
  '^[\\s\\S]{1,5000}$',
  '^.{1,200}@.{1,200}$',
  '^[01]*1[01]{12}$',
  '\\d+$',
  'a'.repeat(500),
  '[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}',
  '^.+, .+, [A-Z]{2} \\d{5}$',
  '^.{1,100},.{1,100},.{1,100}$',
  '^(?:\\w{1,30} ){0,40}\\w{1,30}$',
  '^\\s*\\S+.*$',
  '^(?:a?){10}$',
  '^(?=a?b?$)\\w*$',
  '(a*)*',
]

const unsafe = [
  '^(a|a)*$',
  '^(a|aa)+$',
  '^(\\w|\\d)+$',
  '^([\\p{L}]|[\\p{Lu}])*$',
  '^(?:x|\\u0078)*$',
  '^(a+)+$',
  '(a*)*$',
  '^(\\w+\\s?)*$',
  '^x{300}(a|a)*$',
  '^(?=(a+)+$)b',
  `^${'a?'.repeat(40)}${'a'.repeat(40)}$`,
  '^(a?){50}a{50}$',
  '^\\w*\\w*\\w*\\w*$',
  '^[\\w ]+ [\\w ]+ [\\w ]+$',
  '.+@.+\\..+',
  '^\\s*(.*?)\\s*$',
  '^(?=(?:|){30}$)',
  '^(?=a(?:|\\b){28}$)x',
  '^(?!(?:\\b|$|^){28}$)x',
  '^(?:(?=(?:|){30}$)a)?',
  '(?=\\w*\\w*!)^x',
  '^x{300}(a?){50}a{50}$',
  '[ab]{1,99}[ab]{1,99}[ab]{1,99}c',
]

const tooComplex = [
  '^(a?){2000}$',
  '^(?:[A-Za-z0-9]?){1600}$',
  '^(?:a?b?){800}$',
  '^(?:\\b){100000000}x',
  '^(\\w{0,100}){0,100}$',
]

const slowToRead = [
  Array.from({ length: 80 }, (_, index) => `[\\t${String.fromCharCode(0x4e00 + index)}]`).join(''),
  Array.from({ length: 60 }, (_, index) => `[\\p{L}${String.fromCharCode(0x4e00 + index)}]`).join(''),
  '^(?:(?:a[^a][ab]{9,})+){1,300}$',
  ...tooComplex,
]

const units = [
  'a',
  'A',
  '1',
  ' ',
  'x',
  '0',
  ',',
  '-',
  '@',
  'a ',
  'Aa ',
  'a1',
  'Foo',
  'é',
  '1,',
  '111,',
  'AL, ',
  '10',
  'a-',
]

function adversarialTexts(): string[] {
  return units.flatMap((unit) => {
    const text = unit.repeat(Math.ceil(MAX_PATTERN_INPUT_LENGTH / unit.length)).slice(0, MAX_PATTERN_INPUT_LENGTH - 1)
    return [text, `${text}\n`, `${text}!`]
  })
}

function slowestMatch(pattern: string, texts: readonly string[]): number {
  const regex = new RegExp(pattern, 'u')
  return Math.max(
    ...texts.map((text) => {
      const start = performance.now()
      regex.test(text)
      return performance.now() - start
    }),
  )
}

const node = spawnSync('node', ['--version']).status === 0

describe('A field pattern matches any text in a bounded time', () => {
  it.each(safe)('accepts %s, and it stays fast on a long hostile text', (pattern) => {
    expect(findPatternProblem(pattern)).toBeUndefined()
    expect(slowestMatch(pattern, adversarialTexts())).toBeLessThan(2_000)
  })

  it.skipIf(!node)(
    'keeps every accepted pattern fast in V8 too',
    () => {
      const script = `${slowestMatch}
      const [patterns, texts] = JSON.parse(require('node:fs').readFileSync(0, 'utf8'))
      console.log(JSON.stringify(patterns.filter((pattern) => slowestMatch(pattern, texts) > 2000)))`
      const run = spawnSync('node', ['-e', script], {
        input: JSON.stringify([safe, adversarialTexts()]),
        encoding: 'utf8',
        timeout: 60_000,
      })
      expect(JSON.parse(run.stdout)).toEqual([])
    },
    60_000,
  )

  it.each(unsafe)('refuses %s', (pattern) => {
    expect(findPatternProblem(pattern)).toBe('redos')
  })

  it.each(tooComplex)('refuses %s as too complex to check, not as unsafe', (pattern) => {
    expect(findPatternProblem(pattern)).toBe('too_complex')
    expect(describePatternProblem('too_complex')).toContain('too complex to check')
  })

  it.each(slowToRead)('checks %s in a bounded time', (pattern) => {
    const start = performance.now()
    findPatternProblem(`${pattern}|`)
    expect(performance.now() - start).toBeLessThan(1_000)
  })

  it.each(['^(a)\\1$', '^(?<x>a)\\k<x>$', '(?<=a)b', '(?<!a)b'])('refuses %s, whose cost has no bound', (pattern) => {
    expect(findPatternProblem(pattern)).toBe('unsupported')
  })
})

describe('A field pattern is a Unicode regular expression', () => {
  it('accepts a property class', () => {
    expect(FormFieldSchema.safeParse({ type: 'text', pattern: '^\\p{L}+$' }).success).toBe(true)
  })

  it('refuses an escape that Unicode expressions do not allow, and names the fix', () => {
    const result = FormFieldSchema.safeParse({ type: 'text', pattern: '^\\d{3}\\-\\d{4}$' })
    expect(result.success).toBe(false)
    expect(result.error?.issues[0]?.message).toContain('write "-" and not "\\-" outside a class')
  })
})
