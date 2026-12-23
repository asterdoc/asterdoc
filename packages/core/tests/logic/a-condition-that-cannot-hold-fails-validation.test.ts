import { describe, expect, it } from 'vitest'
import type { Form } from '@asterdoc/types'
import { validateFormDefs } from '@/logic/design-time/validation'
import { validateInlineTemplates } from '@/logic/design-time/validation/validate-templates'

function form(visible: string, extra: Partial<Form> = {}): Form {
  return {
    kind: 'form',
    name: 'conditions',
    title: 'Conditions',
    fields: {
      state: { type: 'enum', enum: [{ value: 'CA' }, { value: 'NY' }] },
      kinds: { type: 'multiselect', enum: [{ value: 'a' }, { value: 'b' }] },
      zip: { type: 'text' },
      note: { type: 'text', visible },
      rows: {
        type: 'list',
        item: {
          type: 'fieldset',
          fields: {
            kind: { type: 'enum', enum: [{ value: 'x' }, { value: 'y' }] },
            detail: { type: 'text', visible: "item.kind == 'x'" },
          },
        },
      },
    },
    parties: { buyer: { label: 'Buyer' } },
    ...extra,
  } as Form
}

const messages = (artifact: Form) => (validateFormDefs(artifact).issues ?? []).map((issue) => issue.message)

describe('A condition that cannot hold fails validation', () => {
  it.each([
    ["fields.state == 'Californa'", "'Californa' is not an option of fields.state; its options are 'CA', 'NY'"],
    ["'c' in fields.kinds", "'c' is not an option of fields.kinds; its options are 'a', 'b'"],
    [
      "count(fields.rows, fields.rows.kind == 'z') > 0",
      "'z' is not an option of fields.rows.kind; its options are 'x', 'y'",
    ],
    ["matches(fields.zip, '^[0-9]+$')", 'a pattern holds only'],
    ["partyCount('byuer') > 0", 'the artifact has no party role "byuer"; the roles are buyer'],
    ["not fields.state == 'CA'", "'not' applies only to fields.state"],
  ])('%s', (expression, message) => {
    expect(messages(form(expression))).toEqual([expect.stringContaining(message)])
  })

  it('reports a misspelled option read through a def, a rule, a row reference and a template', () => {
    const artifact = form("home == 'XX'", {
      defs: { home: { type: 'string', value: 'fields.state' } },
      rules: { r: { expr: "fields.state == 'YY'", message: 'm' } },
      layers: { t: { kind: 'inline', mimeType: 'text/plain', text: "{{#if fields.state == 'ZZ'}}x{{/if}}" } },
    } as Partial<Form>)
    const rows = artifact.fields!.rows as unknown as { item: { fields: { detail: { visible: string } } } }
    rows.item.fields.detail.visible = "item.kind == 'WW'"
    expect(messages(artifact)).toEqual([
      expect.stringMatching(/^'XX' is not an option of home/),
      expect.stringMatching(/^'WW' is not an option of item\.kind/),
      expect.stringMatching(/^'YY' is not an option of fields\.state/),
    ])
    expect(validateInlineTemplates(artifact as never).map((issue) => issue.message)).toEqual([
      expect.stringContaining("'ZZ' is not an option of fields.state"),
    ])
  })

  it.each([
    "fields.state == 'CA'",
    'fields.state == null',
    "'a' in fields.kinds",
    "matches(fields.zip, '^[0-9]{5}$')",
    "partyCount('buyer') > 0",
    "not (fields.state == 'CA')",
  ])('accepts %s', (expression) => {
    expect(messages(form(expression))).toEqual([])
  })
})
