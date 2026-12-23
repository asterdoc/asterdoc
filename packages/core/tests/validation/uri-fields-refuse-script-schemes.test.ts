import { describe, expect, test } from 'vitest'
import { form, validate } from '@/index'

const definition = (site: Record<string, unknown> = {}) => ({
  kind: 'form' as const,
  name: 'links',
  version: '1.0.0',
  fields: {
    site: { type: 'uri' as const, label: 'Site', ...site },
    office: { type: 'fieldset' as const, fields: { site: { type: 'uri' as const, label: 'Site' } } },
    links: { type: 'list' as const, label: 'Links', item: { type: 'uri' as const, label: 'Link' } },
  },
})
const links = async () => await form.load(definition())

describe('a uri field', () => {
  test.each([
    'https://example.com/a?b=c#d',
    'http://localhost:3000',
    'mailto:ada@example.com',
    'tel:+14155552671',
    'urn:isbn:0451450523',
    'did:web:example.com',
    'ftp://example.com/file',
    'sftp://example.com/file',
    'https://example.com/?next=javascript:alert(1)',
  ])('takes %s', async (site) => {
    expect((await links()).fill({ fields: { site } }).fields.site).toBe(site)
  })

  test.each([
    ['javascript:alert(1)', 'javascript:'],
    ['JaVaScRiPt:alert(1)', 'javascript:'],
    ['  javascript:alert(1)', 'javascript:'],
    ['java\tscript:alert(1)', 'javascript:'],
    ['java\nscript:alert(1)', 'javascript:'],
    ['\u0001javascript:alert(1)', 'javascript:'],
    ['data:text/html,<script>alert(1)</script>', 'data:'],
    ['vbscript:msgbox(1)', 'vbscript:'],
    ['blob:https://example.com/1', 'blob:'],
  ])('refuses %j, and names the scheme', async (site, scheme) => {
    const refused = (await links()).safeFill({ fields: { site } })
    expect(refused.success).toBe(false)
    if (!refused.success) {
      expect(refused.error.message).toContain(`A ${scheme} address can run code`)
      expect(refused.error.message).toContain('such as https://example.com')
    }
  })

  test('refuses the same inside a fieldset and a list, and in a patch', async () => {
    const site = 'javascript:alert(1)'
    const instance = await links()
    expect(instance.safeFill({ fields: { office: { site } } }).success).toBe(false)
    expect(instance.safeFill({ fields: { links: ['https://example.com', site] } }).success).toBe(false)
    expect(instance.fill().safeUpdate({ fields: { site } }).success).toBe(false)
    expect(instance.validateFieldInput({ fieldPath: 'office.site', value: site }).success).toBe(false)
  })

  test('refuses the same as a default', () => {
    expect(validate(definition({ default: 'https://example.com' })).issues).toBeUndefined()
    const { issues } = validate(definition({ default: 'javascript:alert(1)' }))
    expect(issues?.map(({ path }) => path)).toEqual([['fields', 'site', 'default']])
    expect(issues?.[0]?.message).toContain('A javascript: address can run code')
  })

  test('still says when the text is no address at all', async () => {
    const refused = (await links()).safeFill({ fields: { site: 'not an address' } })
    expect(refused).toMatchObject({ success: false, error: { errors: [{ message: 'Invalid URL format' }] } })
  })
})
