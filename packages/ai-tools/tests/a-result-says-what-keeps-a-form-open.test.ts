import { describe, expect, it } from 'vitest'
import {
  FillOutputSchema,
  RenderOutputSchema,
  executeFill,
  executeRender,
  executeUpdateFill,
  toModelOutput,
} from '../src'

const text = (value: string) => ({ text: { kind: 'inline', mimeType: 'text/plain', text: value } })

const form = {
  kind: 'form',
  name: 'permit',
  title: 'Permit',
  fields: {
    name: { type: 'text', required: true },
    email: { type: 'text', required: true },
    age: { type: 'number' },
    pet: { type: 'text', visible: "fields.name == 'Bo'" },
  },
  parties: { owner: { label: 'Owner', partyType: 'person', min: 1, max: 1 } },
  annexes: { deed: { title: 'Deed', required: true } },
  rules: { adult: { expr: 'fields.age >= 18', message: 'The owner must be an adult.', paths: ['fields.age'] } },
  layers: text('{{fields.name}} {{fields.age}}'),
  defaultLayer: 'text',
}
const checklist = {
  kind: 'checklist',
  name: 'steps',
  title: 'Steps',
  items: [
    { id: 'keys', title: 'Keys' },
    { id: 'badge', title: 'Badge' },
  ],
  layers: text('{{items.keys}}'),
  defaultLayer: 'text',
}
const open = { fields: { name: 'Ann', age: 5 } }
const done = {
  fields: { name: 'Ann', age: 30, email: 'ann@example.com' },
  parties: { owner: { name: 'Ann Lee' } },
  annexes: { deed: { name: 'deed.pdf', mimeType: 'application/pdf' } },
}
const incomplete = {
  open_required: ['parties.owner', 'fields.email', 'annexes.deed'],
  failing_rules: [{ rule_id: 'adult', message: 'The owner must be an adult.', paths: ['fields.age'] }],
}
const source = { source: 'artifact' as const, artifact: form }

describe('A draft that is not complete', () => {
  it('gets the open required items and the failing rules from fill', async () => {
    const result = await executeFill({ ...source, data: open })
    expect(result).toMatchObject({ accepted: true, complete: false })
    expect(result.incomplete).toEqual(incomplete)
    expect(FillOutputSchema.parse(result)).toEqual(result)
  })

  it('gets them from update_fill, for the updated values', async () => {
    const result = await executeUpdateFill({ ...source, data: open, patch: { fields: { age: 20 } } })
    expect(result.incomplete).toEqual({ ...incomplete, failing_rules: [] })
  })

  it('still renders, and the result says that the file is a draft', async () => {
    const result = await executeRender({ ...source, data: open })
    expect(result).toMatchObject({ success: true, content: 'Ann 5', complete: false })
    expect(result.incomplete).toEqual(incomplete)
    expect(RenderOutputSchema.parse(result)).toEqual(result)
  })

  it('keeps the answer in the bounded copy a model reads', async () => {
    const result = await executeRender({ ...source, data: open })
    expect(toModelOutput(result, 2).value).toMatchObject({
      content: 'An',
      truncated: true,
      complete: false,
      incomplete,
    })
  })

  it('names a value of a field that does not apply', async () => {
    const result = await executeFill({ ...source, data: { ...done, fields: { ...done.fields, pet: 'Rex' } } })
    expect(result.complete).toBe(false)
    expect(result.incomplete).toMatchObject({
      open_required: [],
      failing_rules: [],
      problems: [{ path: 'fields.pet', message: expect.any(String) }],
    })
  })

  it('lists the first entries of a long form and counts the rest', async () => {
    const fields = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`f${i}`, { type: 'text', required: true }]))
    const long = { ...form, fields, parties: {}, annexes: {}, rules: {}, layers: text('x') }
    const result = await executeFill({ source: 'artifact', artifact: long, data: { fields: { f0: 'x' } } })
    expect(result.incomplete?.open_required).toHaveLength(20)
    expect(result.incomplete?.open_required[0]).toBe('fields.f1')
    expect(result.incomplete?.omitted).toBe(29)
  })

  it('names the open items of a checklist', async () => {
    const input = { source: 'artifact' as const, artifact: checklist, data: { keys: true } }
    const expected = { complete: false, incomplete: { open_required: ['items.badge'], failing_rules: [] } }
    expect(await executeFill(input)).toMatchObject(expected)
    expect(await executeRender(input)).toMatchObject({ success: true, ...expected })
  })
})

describe('A result that has nothing to list', () => {
  it('is complete, with no list, when every requirement is met', async () => {
    for (const result of [
      await executeFill({ ...source, data: done }),
      await executeUpdateFill({ ...source, data: done }),
      await executeRender({ ...source, data: done }),
    ]) {
      expect(result.complete).toBe(true)
      expect(result).not.toHaveProperty('incomplete')
    }
  })

  it('says nothing about completeness for a blank copy', async () => {
    const result = await executeRender({ ...source, blank: true })
    expect(result.success).toBe(true)
    expect(result).not.toHaveProperty('complete')
    expect(result).not.toHaveProperty('incomplete')
  })
})
