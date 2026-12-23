import { beforeAll, describe, expect, it } from 'vitest'
import {
  createAsterdocRuntime,
  deriveView,
  execute,
  type ArtifactRuntime,
  type Command,
  type FormSession,
} from '../src'

const form = {
  kind: 'form',
  name: 'order',
  title: 'Order',
  fields: {
    name: { type: 'text' },
    note: { type: 'text', visible: "fields.name == 'show'" },
    home: { type: 'address', codes: true },
    items: {
      type: 'list',
      maxItems: 3,
      item: { type: 'fieldset', fields: { name: { type: 'text' }, size: { type: 'text' } } },
    },
    itemsExtra: { type: 'text' },
    tags: { type: 'list', item: { type: 'text' } },
  },
}

let runtime: ArtifactRuntime
beforeAll(async () => {
  runtime = await createAsterdocRuntime(form)
})

function run(...commands: Command[]) {
  let session: FormSession = { formSessionId: 's', artifactRef: { name: 'order' }, events: [], createdAt: '' }
  let last = execute(session, runtime, { kind: 'start' }, { kind: 'user' })
  for (const command of commands) {
    if (!last.ok) return last
    session = last.session
    last = execute(session, runtime, command, { kind: 'user' })
  }
  return last
}

const rows = [{ name: 'A', size: 'S' }]
const lock = (...lockedPaths: string[]): Command => ({ kind: 'prefill', values: { items: rows }, lockedPaths })
const LOCKED = { ok: false, code: 'field-locked' }

describe('A lock on a list protects its rows', () => {
  it.each<[string, Command]>([
    ['answer', { kind: 'answer', fieldPath: 'items[0].name', value: 'B', source: 'user' }],
    ['answer a new row', { kind: 'answer', fieldPath: 'items[1].name', value: 'B', source: 'user' }],
    ['revise', { kind: 'revise', fieldPath: 'items[0].name', value: 'B', source: 'user' }],
    ['clear', { kind: 'clear', fieldPath: 'items[0].name' }],
    ['prefill', { kind: 'prefill', values: { 'items[0].name': 'B' } }],
  ])('refuses to %s inside it', (_name, command) => {
    expect(run(lock('items'), command)).toMatchObject({ ...LOCKED, reason: expect.stringContaining('items is locked') })
  })
})

describe('A lock on one value keeps the list that holds it from being replaced', () => {
  it.each(['items[0].name', 'items[].name'])('a lock on %s', (path) => {
    expect(run(lock(path), { kind: 'revise', fieldPath: 'items', value: [], source: 'user' })).toMatchObject(LOCKED)
    expect(run(lock(path), { kind: 'clear', fieldPath: 'items' })).toMatchObject(LOCKED)
    expect(run(lock(path), { kind: 'answer', fieldPath: 'items[0].name', value: 'B', source: 'user' })).toMatchObject(
      LOCKED,
    )
    expect(run(lock(path), { kind: 'answer', fieldPath: 'items[0].size', value: 'L', source: 'user' }).ok).toBe(true)
  })

  it('does not reach a field whose name starts the same way', () => {
    expect(run(lock('items'), { kind: 'answer', fieldPath: 'itemsExtra', value: 'x', source: 'user' }).ok).toBe(true)
  })

  it('shows the list as locked', () => {
    const result = run(lock('items[0].name'))
    if (!result.ok) throw new Error(result.reason)
    const locked = deriveView(result.session, runtime).fieldIndex.filter((field) => field.locked)
    expect(locked.map((field) => field.fieldPath)).toEqual(['items'])
  })
})

describe('A prefill of a hidden field', () => {
  it('keeps the value and names the field', () => {
    expect(run({ kind: 'prefill', values: { note: 'n', itemsExtra: 'x' } })).toMatchObject({
      ok: true,
      hiddenFields: ['note'],
    })
  })

  it('names none when the prefilled values show the field', () => {
    const result = run({ kind: 'prefill', values: { note: 'n', name: 'show' } })
    expect(result.ok).toBe(true)
    expect(result).not.toHaveProperty('hiddenFields')
  })
})

describe('A row index has a limit', () => {
  it.each(['items[3].name', 'tags[10000]', 'tags[4294967295]', 'items[].name'])(
    'refuses a value for %s',
    (fieldPath) => {
      expect(run({ kind: 'prefill', values: { [fieldPath]: 'x' } })).toMatchObject({
        ok: false,
        code: 'field-not-found',
      })
    },
  )

  it('accepts the last row of the list', () => {
    expect(
      run({ kind: 'prefill', values: { 'items[0].name': 'a', 'items[1].name': 'b', 'items[2].name': 'c' } }).ok,
    ).toBe(true)
  })
})
