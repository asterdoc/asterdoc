import { describe, expect, test } from 'vitest'
import { form } from '@/artifacts'

const errorsOf = async (definition: object, data: Record<string, unknown>, as: string[]) => {
  const draft = (await form.load(definition as never)).fill(data as never, { context: { as } })
  return draft.validate().errors.map((error) => error.field)
}

const refusalsOf = async (definition: object, data: Record<string, unknown>, as: string[]) => {
  const draft = (await form.load(definition as never)).fill(data as never, { context: { as } })
  return draft
    .getFillState()
    .notApplicable.filter((item) => item.reason !== undefined)
    .map((item) => `${item.kind}:${item.key}`)
}

describe('a value of a role outside the fill, while another expression fails', () => {
  const definition = {
    kind: 'form',
    name: 'exam',
    version: '1.0.0',
    filledBy: 'applicant',
    parties: { applicant: { label: 'Applicant' }, surgeon: { label: 'Surgeon', min: 0, filledBy: 'surgeon' } },
    fields: {
      n: { type: 'number' },
      note: { type: 'text', visible: '10 / fields.n > 1' },
      examDate: { type: 'date', filledBy: 'surgeon' },
    },
  }
  const applicant = { id: 'applicant-0', name: 'Ana Lopez' }

  test('is still refused', async () => {
    const data = { parties: { applicant }, fields: { n: 0, examDate: '2026-05-01' } }
    expect(await refusalsOf(definition, data, ['applicant'])).toEqual(['field:examDate'])
    expect(await errorsOf(definition, data, ['applicant'])).toEqual(['form.logic', 'fields.examDate'])
  })

  test('is not refused when the fill is for its role', async () => {
    const surgeon = { id: 'surgeon-0', name: 'Sam Roe' }
    const data = { parties: { applicant, surgeon }, fields: { n: 0, examDate: '2026-05-01' } }
    expect(await refusalsOf(definition, data, ['applicant', 'surgeon'])).toEqual([])
    expect(await errorsOf(definition, data, ['applicant', 'surgeon'])).toEqual(['form.logic'])
  })
})

describe('an additional annex', () => {
  const definition = {
    kind: 'form',
    name: 'certification',
    version: '1.0.0',
    filledBy: 'member',
    allowAdditionalAnnexes: true,
    parties: { member: { label: 'Member', min: 0 }, official: { label: 'Official', min: 0, filledBy: 'official' } },
    fields: { title: { type: 'text', filledBy: 'official' } },
    annexes: { declared: { title: 'Declared' } },
  }
  const official = { id: 'official-0', name: 'Jo Smith' }
  const member = { id: 'member-0', name: 'Ana Lopez' }
  const document = { name: 'a.pdf', mimeType: 'application/pdf', checksum: `sha256:${'a'.repeat(64)}` }

  test('takes the owner of the form, and is refused in a fill for another role', async () => {
    const data = { parties: { official }, fields: { title: 'Chief' }, annexes: { extra: document } }
    expect(await errorsOf(definition, data, ['official'])).toEqual(['annexes.extra'])
  })

  test('is taken in a fill for the owner of the form', async () => {
    const data = { parties: { member }, annexes: { extra: document } }
    expect(await errorsOf(definition, data, ['member'])).toEqual([])
  })
})

describe('a row in the list of another role', () => {
  const definition = {
    kind: 'form',
    name: 'roster',
    version: '1.0.0',
    filledBy: 'member',
    parties: { member: { label: 'Member', min: 0 }, official: { label: 'Official', min: 0, filledBy: 'official' } },
    fields: {
      name: { type: 'text' },
      rows: { type: 'list', filledBy: 'official', item: { type: 'fieldset', fields: { mark: { type: 'text' } } } },
      notes: { type: 'list', item: { type: 'text', filledBy: 'official' } },
    },
  }
  const member = { id: 'member-0', name: 'Ana Lopez' }
  const official = { id: 'official-0', name: 'Jo Smith' }

  test('is refused when it is empty', async () => {
    expect(await errorsOf(definition, { parties: { member }, fields: { name: 'A', rows: [{}] } }, ['member'])).toEqual([
      'fields.rows',
    ])
    expect(await errorsOf(definition, { parties: { member }, fields: { name: 'A', notes: [''] } }, ['member'])).toEqual(
      ['fields.notes[0]'],
    )
  })

  test('is taken in a fill for the role of the list', async () => {
    expect(
      await errorsOf(definition, { parties: { official }, fields: { rows: [{}], notes: [''] } }, ['official']),
    ).toEqual([])
    expect(await errorsOf(definition, { parties: { member }, fields: { name: 'A', rows: [] } }, ['member'])).toEqual([])
  })
})

describe('a party role and a field with the same id', () => {
  const definition = {
    kind: 'form',
    name: 'pair',
    version: '1.0.0',
    filledBy: 'member',
    parties: { member: { label: 'Member', min: 0 }, b: { label: 'Bee', min: 0, filledBy: 'b' } },
    fields: { b: { type: 'text', filledBy: 'b' } },
  }

  test('are each refused at their own path', async () => {
    const data = { parties: { b: { id: 'b-0', name: 'Bo Ray' } }, fields: { b: 'x' } }
    expect(await refusalsOf(definition, data, ['member'])).toEqual(['party:b', 'field:b'])
    expect(await errorsOf(definition, data, ['member'])).toEqual(['parties.b', 'fields.b'])
  })

  test('are both taken in a fill for their role', async () => {
    const data = { parties: { b: { id: 'b-0', name: 'Bo Ray' } }, fields: { b: 'x' } }
    expect(await refusalsOf(definition, data, ['b'])).toEqual([])
  })
})
