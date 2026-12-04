import { describe, expect, test } from 'vitest'
import { form, type FillBox } from '@/index'
import { pdfFiles } from '../support/pdf-files'
import { acroFormPdf } from '../validation/fixtures/text-fields-pdf'

const MULTILINE = 1 << 12
const DA = '/Helv 10 Tf 0 g'

const template = acroFormPdf([
  { name: 'Relationship', width: 240, height: 14, da: DA },
  { name: 'Duties', width: 200, height: 50, da: DA, flags: MULTILINE },
  { name: 'Code', width: 240, height: 14, da: DA, maxLen: 9 },
  { name: 'Status', width: 240, height: 14, da: DA },
  { name: 'Child1', width: 240, height: 14, da: DA },
  { name: 'Child2', width: 240, height: 14, da: DA },
  { name: 'Child3', width: 120, height: 14, da: DA },
  { name: 'Street', width: 240, height: 14, da: DA },
])

const definition = {
  kind: 'form' as const,
  name: 'petition',
  version: '1.0.0',
  title: 'Petition',
  fields: {
    relationship: { type: 'text' as const, label: 'Relationship', required: true },
    duties: { type: 'text' as const, label: 'Duties' },
    code: { type: 'text' as const, label: 'Code' },
    status: { type: 'enum' as const, label: 'Status', enum: [{ value: 'single' }, { value: 'married' }] },
    remarks: { type: 'text' as const, label: 'Remarks, printed nowhere' },
    children: {
      type: 'list' as const,
      label: 'Children',
      maxItems: 3,
      item: { type: 'fieldset' as const, fields: { name: { type: 'text' as const, label: 'Name' } } },
    },
    home: {
      type: 'fieldset' as const,
      label: 'Home',
      fields: { street: { type: 'text' as const, label: 'Street' } },
    },
  },
  layers: {
    pdf: {
      kind: 'file' as const,
      mimeType: 'application/pdf',
      path: 'form.pdf',
      bindings: {
        Relationship: 'relationship',
        Duties: 'duties',
        Code: 'code',
        Status: 'status',
        Child1: 'children[0].name',
        Child2: 'children[1].name',
        Child3: 'children[2].name',
        Street: 'home.street',
      },
    },
    markdown: { kind: 'inline' as const, mimeType: 'text/markdown', text: '{{fields.relationship}}' },
  },
  defaultLayer: 'pdf',
}

const loaded = () => form.load(definition as never, { resolver: pdfFiles({ 'form.pdf': template }) })
const typical = (length: number) =>
  'The quick brown fox jumps over the lazy dog '.repeat(Math.ceil(length / 44)).slice(0, length)

async function openItems(fields: Record<string, unknown> = {}) {
  const state = (await loaded()).fill({ fields } as never).getFillState({ includeOptional: true })
  return new Map([...state.openRequired, ...state.openOptional].map((item) => [item.key, item]))
}

describe('the box capacity of a fill target', () => {
  test('a free-text field in a one-line box has the capacity at its own size and at the minimum size', async () => {
    const boxes = (await openItems()).get('relationship')?.boxes
    expect(boxes).toEqual([
      {
        path: 'relationship',
        layer: 'pdf',
        field: 'Relationship',
        capacity: {
          size: 10,
          characters: expect.any(Number),
          readableSize: 8,
          charactersReadable: expect.any(Number),
          minimumSize: 6,
          charactersAtMinimum: expect.any(Number),
        },
      },
    ])
    expect(boxes![0]!.capacity.charactersAtMinimum).toBeGreaterThan(boxes![0]!.capacity.characters)
  })

  test('a multi-line box has its lines, and a box with a MaxLen has that count', async () => {
    const items = await openItems()
    expect(items.get('duties')?.boxes?.[0]?.capacity).toMatchObject({ size: 10, lines: 4 })
    expect(items.get('code')?.boxes?.[0]?.capacity).toMatchObject({ characters: 9, maxLength: 9 })
  })

  test('an enum, a field no layer prints and a fieldset have no capacity', async () => {
    const items = await openItems()
    expect(items.get('status')).toBeDefined()
    expect(items.get('status')?.boxes).toBeUndefined()
    expect(items.get('remarks')?.boxes).toBeUndefined()
    expect(items.get('home')?.boxes).toBeUndefined()
    expect(items.get('home.street')?.boxes?.map((box) => box.path)).toEqual(['home.street'])
  })

  test('a list has the capacity of each row, and rows whose boxes differ differ', async () => {
    const boxes = (await openItems()).get('children')?.boxes as FillBox[]
    expect(boxes.map((box) => [box.path, box.field])).toEqual([
      ['children[0].name', 'Child1'],
      ['children[1].name', 'Child2'],
      ['children[2].name', 'Child3'],
    ])
    expect(boxes[0]!.capacity).toEqual(boxes[1]!.capacity)
    expect(boxes[2]!.capacity.characters).toBeLessThan(boxes[0]!.capacity.characters)
  })

  test('the fill batch target carries the same boxes', async () => {
    const batch = (await loaded()).fill({ fields: {} } as never).getFillBatch()
    const items = await openItems()
    expect(batch.open.find((target) => target.key === 'relationship')?.boxes).toEqual(items.get('relationship')?.boxes)
    expect(batch.open.find((target) => target.key === 'status')?.boxes).toBeUndefined()
  })

  test('a layer that is not a PDF layer is refused by name', async () => {
    const draft = (await loaded()).fill({ fields: {} } as never)
    expect(() => draft.getFillBatch({ layer: 'markdown' })).toThrow('Layer "markdown" is not a PDF layer of this form')
  })
})

describe('a value given that does not fit its box', () => {
  const capacity = async () => (await openItems()).get('relationship')!.boxes![0]!.capacity

  test('is a fit warning in the words of the render check, and the data stays valid', async () => {
    const value = typical((await capacity()).charactersAtMinimum + 40)
    const draft = (await loaded()).fill({ fields: { relationship: value } } as never)
    const message =
      'Layer "pdf": Cannot fill PDF field "Relationship" with fields.relationship: the value does not fit at the minimum size of 6 pt'
    expect(draft.getFillState().fitWarnings).toEqual([
      { path: 'fields.relationship', layer: 'pdf', field: 'Relationship', message },
    ])
    const batch = draft.getFillBatch()
    expect(batch.fitWarnings).toEqual([{ path: 'fields.relationship', message }])
    expect(batch.complete).toBe(false)
    expect(draft.isValid()).toBe(true)
    expect(draft.renderProblems('pdf').map((problem) => problem.message)).toEqual([message])
  })

  test('a value of the minimum-size capacity gives no warning, and the batch is complete', async () => {
    const value = typical((await capacity()).charactersAtMinimum)
    const draft = (await loaded()).fill({ fields: { relationship: value } } as never)
    expect(draft.getFillState().fitWarnings).toEqual([])
    const batch = draft.getFillBatch()
    expect(batch.fitWarnings).toEqual([])
    expect(batch.complete).toBe(true)
    expect(draft.renderProblems('pdf')).toEqual([])
  })
})
