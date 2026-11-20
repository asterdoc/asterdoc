import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { runCli } from '../setup/spawn-cli.js'

const root = mkdtempSync(path.join(tmpdir(), 'asterdoc-cli-tests-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const write = (name: string, pattern: string): string => {
  const file = path.join(root, name)
  writeFileSync(
    file,
    JSON.stringify({
      $schema: 'https://schema.asterdoc.com/2026-11-10.json',
      kind: 'form',
      name: 'employer',
      title: 'Employer',
      version: '1.0.0',
      fields: { ein: { type: 'text' } },
      rules: {
        einShape: {
          expr: `isEmpty(fields.ein) or matches(fields.ein, '${pattern}')`,
          message: 'Write the EIN as 12-3456789',
        },
      },
      tests: [
        { name: 'digits pass', input: { fields: { ein: '12-3456789' } }, expect: { valid: true } },
        {
          name: 'letters fail',
          input: { fields: { ein: 'dd-ddddddd' } },
          expect: { valid: false, failures: ['einShape'] },
        },
      ],
    }),
  )
  return file
}

describe('asterdoc validate and string escapes in a rule', () => {
  it('reports an unknown escape as an error at the rule', async () => {
    const result = await runCli(
      ['validate', write('one-backslash.json', String.raw`^\d\d-\d\d\d\d\d\d\d$`), '--json'],
      { cwd: root },
    )
    expect(result.exitCode).toBe(1)
    const payload = JSON.parse(result.stdout)
    expect(payload.errors).toHaveLength(1)
    expect(payload.errors[0].path).toEqual(['rules', 'einShape', 'expr'])
    expect(payload.errors[0].message).toContain(String.raw`Unknown escape \d`)
    expect(payload.errors[0].message).toContain(String.raw`write \\d`)
    expect(payload.errors[0].message).toContain('[0-9]')
  })

  it.each([
    ['two backslashes', String.raw`^\\d\\d-\\d\\d\\d\\d\\d\\d\\d$`],
    ['a digit class', '^[0-9][0-9]-[0-9][0-9][0-9][0-9][0-9][0-9][0-9]$'],
  ])('passes the digit tests with %s', async (name, pattern) => {
    const result = await runCli(['validate', write(`${name.replaceAll(' ', '-')}.json`, pattern), '--json'], {
      cwd: root,
    })
    expect(result.exitCode).toBe(0)
    const payload = JSON.parse(result.stdout)
    expect(payload.errors).toEqual([])
    expect(payload.tests).toEqual([
      { name: 'digits pass', ok: true },
      { name: 'letters fail', ok: true },
    ])
  })
})
