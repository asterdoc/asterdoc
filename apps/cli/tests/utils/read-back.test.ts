import { describe, expect, it } from 'vitest'
import type { FormExtraction, FormField } from '@asterdoc/core'
import { readBack, readBackLines, readBackPasses } from '../../src/utils/read-back.js'

type Entry = FormExtraction['report']['entries'][number]

const extraction = (
  data: FormExtraction['data'],
  entries: Array<Partial<Entry> & Pick<Entry, 'path' | 'status'>>,
): FormExtraction => ({
  layer: 'pdf',
  data,
  report: { entries: entries.map((entry) => ({ sources: [], ...entry })), unbound: [] },
})

describe('the last line of a read back', () => {
  const clean = { equal: 2, differ: [], notPrinted: [], unreadable: [], notCompared: [] }
  const last = (result: Parameters<typeof readBackLines>[1]) => readBackLines('filled.pdf', result).at(-1)

  it('says that the values match, that no second check is needed, and that the answers are not checked', () => {
    expect(last(clean)).toBe(
      'All 2 values match the data: the PDF needs no second check. This does not check that the answers are right.',
    )
    expect(last({ ...clean, equal: 1 })).toContain('The value matches the data')
  })

  it('counts only the values that can be compared when some cannot', () => {
    expect(last({ ...clean, notCompared: [{ path: 'phone', holds: ['3015550142'] }] })).toContain(
      'All 2 values that can be compared match the data: the PDF needs no second check of what was compared. Read what each box under "Not compared" holds',
    )
  })

  it('says none of it when a value differs, did not print or cannot be read, or when there is none to compare', () => {
    for (const result of [
      { ...clean, differ: [{ path: 'city', given: 'a', read: 'b' }] },
      { ...clean, notPrinted: ['city'] },
      { ...clean, unreadable: [{ path: 'city', reason: 'r' }] },
      { ...clean, equal: 0 },
    ])
      expect(readBackLines('filled.pdf', result).join('\n')).not.toContain('second check')
  })
})

describe('readBack', () => {
  it('counts a value the PDF holds that equals the data, in fields, list rows and parties', () => {
    const result = readBack(
      extraction(
        {
          fields: { city: 'Kumasi', children: [{ familyName: 'Amankwah' }] },
          parties: { applicant: { firstName: 'Kwesi' } },
        },
        [
          { path: 'city', status: 'recovered', lossy: false },
          { path: 'children[0].familyName', status: 'recovered', lossy: false },
          { path: 'parties.applicant.firstName', status: 'recovered', lossy: false },
        ],
      ),
      {
        fields: { city: 'Kumasi', children: [{ familyName: 'Amankwah' }] },
        parties: { applicant: { id: 'applicant-0', name: 'Kwesi Amankwah', firstName: 'Kwesi' } },
      },
      undefined,
    )
    expect(result).toEqual({ equal: 3, differ: [], notPrinted: [], unreadable: [], notCompared: [] })
    expect(readBackPasses(result)).toBe(true)
    expect(readBackLines('filled.pdf', result)).toEqual([
      'Read back from filled.pdf: 3 values equal the data.',
      'All 3 values match the data: the PDF needs no second check. This does not check that the answers are right.',
    ])
  })

  it('compares a value completed from the artifact when a box holds part of it, and passes over one no box prints', () => {
    const result = readBack(
      extraction(
        {
          fields: { phone: { number: '+13015550142' } },
          parties: { agency: { id: 'agency-0', name: 'County DHS', legalName: 'County DHS' } },
        },
        [
          {
            path: 'phone',
            status: 'from_artifact',
            lossy: false,
            sources: [{ field: 'phone_box', value: '3015550142' }],
          },
          {
            path: 'parties.agency.name',
            status: 'recovered',
            lossy: false,
            sources: [{ field: 'n', value: 'County DHS' }],
          },
          { path: 'parties.agency.legalName', status: 'from_artifact', lossy: false },
          { path: 'parties.agency.id', status: 'from_artifact', lossy: false },
        ],
      ),
      {
        fields: { phone: { number: '+13015550142' } },
        parties: { agency: { id: 'agency-0', name: 'County DHS', legalName: 'County Department of Human Services' } },
      },
      undefined,
    )
    expect(result).toEqual({ equal: 2, differ: [], notPrinted: [], unreadable: [], notCompared: [] })
    expect(readBackPasses(result)).toBe(true)
  })

  it('names a completed value that is not the value the data gives', () => {
    const result = readBack(
      extraction({ fields: { phone: { number: '+13015550199' } } }, [
        { path: 'phone', status: 'from_artifact', lossy: false, sources: [{ field: 'p', value: '3015550199' }] },
      ]),
      { fields: { phone: { number: '+13015550142' } } },
      undefined,
    )
    expect(result.differ).toEqual([
      { path: 'phone', given: { number: '+13015550142' }, read: { number: '+13015550199' } },
    ])
    expect(readBackPasses(result)).toBe(false)
  })

  describe('a phone whose calling code is assumed from the region of the layer', () => {
    const phone: Record<string, FormField> = { phone: { type: 'phone', label: 'Phone' } }
    const compare = (given: string, holds: string) =>
      readBack(
        extraction({ fields: { phone: { number: `+1${holds}` } } }, [
          { path: 'phone', status: 'from_artifact', lossy: true, sources: [{ field: 'p', value: holds }] },
        ]),
        { fields: { phone: { number: given } } },
        phone,
      )

    it('does not compare a foreign number whose national digits the box holds', () => {
      const result = compare('+442079460123', '2079460123')
      expect(result).toEqual({
        equal: 0,
        differ: [],
        notPrinted: [],
        unreadable: [],
        notCompared: [{ path: 'phone', holds: ['2079460123'] }],
      })
      expect(readBackPasses(result)).toBe(true)
    })

    it('compares a number of the region plan', () => {
      expect(compare('+12125550123', '2125550123').equal).toBe(1)
    })

    it('names a box that holds the digits of another number', () => {
      expect(readBackPasses(compare('+442079460123', '2079460199'))).toBe(false)
      expect(readBackPasses(compare('+12125550123', '2125550199'))).toBe(false)
    })
  })

  it('names a value the PDF holds that is not the value the data gives', () => {
    const result = readBack(
      extraction({ fields: { city: 'Accra' } }, [{ path: 'city', status: 'recovered', lossy: false }]),
      { fields: { city: 'Kumasi' } },
      undefined,
    )
    expect(result.differ).toEqual([{ path: 'city', given: 'Kumasi', read: 'Accra' }])
    expect(readBackPasses(result)).toBe(false)
    expect(readBackLines('filled.pdf', result)).toEqual([
      'Read back from filled.pdf: 0 values equal the data, 1 differs.',
      '  Differ (the data has one value, the PDF holds another):',
      '    - city: data "Kumasi", PDF "Accra"',
    ])
  })

  it('takes a difference of case as equal only when the print drops case', () => {
    const data = { fields: { city: 'Kumasi' } }
    expect(
      readBack(
        extraction({ fields: { city: 'KUMASI' } }, [{ path: 'city', status: 'recovered', lossy: true }]),
        data,
        undefined,
      ).equal,
    ).toBe(1)
    expect(
      readBack(
        extraction({ fields: { city: 'KUMASI' } }, [{ path: 'city', status: 'recovered', lossy: false }]),
        data,
        undefined,
      ).differ,
    ).toHaveLength(1)
  })

  it('names a value the data gives whose box is empty, and passes an empty box for false or for no value', () => {
    const result = readBack(
      extraction({ fields: {} }, [
        { path: 'city', status: 'empty' },
        { path: 'hasPet', status: 'empty' },
        { path: 'nickname', status: 'empty' },
      ]),
      { fields: { city: 'Kumasi', hasPet: false } },
      undefined,
    )
    expect(result.notPrinted).toEqual(['city'])
    expect(readBackPasses(result)).toBe(false)
    expect(readBackLines('filled.pdf', result)).toContain('  Did not print (the data has a value, the box is empty):')
  })

  it('names a box whose text cannot be read as a value, with the reason', () => {
    const result = readBack(
      extraction({ fields: {} }, [
        { path: 'born', status: 'unparseable', reason: 'The date parts name no calendar date.' },
      ]),
      { fields: { born: '2020-02-30' } },
      undefined,
    )
    expect(result.unreadable).toEqual([{ path: 'born', reason: 'The date parts name no calendar date.' }])
    expect(readBackPasses(result)).toBe(false)
  })

  it('does not count as a fault a value that prints in a form that does not read back, and shows what the box holds', () => {
    const reason = 'A phone number is joined back only with its countryCode, which is not bound.'
    const result = readBack(
      extraction({ fields: {} }, [
        { path: 'phone', status: 'not_recoverable', reason, sources: [{ field: 'Phone[0]', value: '6145550142' }] },
        { path: 'fax', status: 'not_recoverable', reason, sources: [{ field: 'Fax[0]' }] },
      ]),
      { fields: { phone: { number: '+16145550142' } } },
      undefined,
    )
    expect(result.notCompared).toEqual([{ path: 'phone', holds: ['6145550142'] }])
    expect(readBackPasses(result)).toBe(true)
    expect(readBackLines('filled.pdf', result)).toEqual([
      'Read back from filled.pdf: 0 values equal the data.',
      '  Not compared (1): it prints in a form that does not read back as one value. This is not a fault.',
      '    - phone: the PDF holds "6145550142"',
    ])
  })

  it('does not compare a value the form computes, which the data does not give', () => {
    const result = readBack(
      extraction({ fields: { total: 12 } }, [{ path: 'total', status: 'recovered', lossy: false }]),
      { fields: {} },
      undefined,
    )
    expect(result).toEqual({ equal: 0, differ: [], notPrinted: [], unreadable: [], notCompared: [] })
  })

  describe('a multiselect and a list', () => {
    const grounds: FormField = {
      type: 'multiselect',
      enum: [{ value: 'health' }, { value: 'crime' }, { value: 'fraud' }],
    }
    const fields: Record<string, FormField> = {
      grounds,
      relatives: { type: 'list', item: { type: 'fieldset', fields: { grounds, name: { type: 'text' } } } },
      names: { type: 'list', item: { type: 'text' } },
    }
    const readGrounds = (read: string[], given: string[]) =>
      readBack(
        extraction({ fields: { grounds: read } }, [{ path: 'grounds', status: 'recovered', lossy: false }]),
        { fields: { grounds: given } },
        fields,
      )

    it('takes a multiselect read back in option order as equal to data that lists its choices in another order', () => {
      const result = readGrounds(['health', 'fraud'], ['fraud', 'health'])
      expect(result).toEqual({ equal: 1, differ: [], notPrinted: [], unreadable: [], notCompared: [] })
      expect(readBackPasses(result)).toBe(true)
    })

    it('takes a multiselect in a list row read back in another order as equal', () => {
      const result = readBack(
        extraction({ fields: { relatives: [{ grounds: ['crime', 'fraud'] }] } }, [
          { path: 'relatives[0].grounds', status: 'recovered', lossy: false },
        ]),
        { fields: { relatives: [{ grounds: ['fraud', 'crime'] }] } },
        fields,
      )
      expect(result.equal).toBe(1)
      expect(result.differ).toEqual([])
    })

    it('names a multiselect whose read-back has a choice less, a choice more or another choice than the data', () => {
      expect(readGrounds(['health'], ['fraud', 'health']).differ).toEqual([
        { path: 'grounds', given: ['fraud', 'health'], read: ['health'] },
      ])
      expect(readGrounds(['health', 'crime', 'fraud'], ['fraud', 'health']).differ).toHaveLength(1)
      expect(readGrounds(['health', 'crime'], ['fraud', 'health']).differ).toHaveLength(1)
      expect(readGrounds(['health', 'fraud'], ['health', 'health']).differ).toHaveLength(1)
      expect(readBackPasses(readGrounds(['health'], ['fraud', 'health']))).toBe(false)
    })

    it('names a list whose rows read back in another order than the data', () => {
      const result = readBack(
        extraction({ fields: { names: ['Ama', 'Kofi'] } }, [{ path: 'names', status: 'recovered', lossy: false }]),
        { fields: { names: ['Kofi', 'Ama'] } },
        fields,
      )
      expect(result.differ).toEqual([{ path: 'names', given: ['Kofi', 'Ama'], read: ['Ama', 'Kofi'] }])
      expect(readBackPasses(result)).toBe(false)
    })
  })

  describe('base PDF continuation', () => {
    it('ignores pre-existing unparseable entries not supplied in data when hasBase is true', () => {
      const extracted = extraction({ fields: { finding: 'Cleared' } }, [
        { path: 'finding', status: 'recovered', lossy: false },
        { path: 'priorDate', status: 'unparseable', reason: 'Not a date' },
      ])

      const withBase = readBack(extracted, { fields: { finding: 'Cleared' } }, undefined, { hasBase: true })
      expect(withBase.unreadable).toEqual([])
      expect(withBase.equal).toBe(1)
      expect(readBackPasses(withBase)).toBe(true)

      const withoutBase = readBack(extracted, { fields: { finding: 'Cleared' } }, undefined)
      expect(withoutBase.unreadable).toEqual([{ path: 'priorDate', reason: 'Not a date' }])
      expect(readBackPasses(withoutBase)).toBe(false)
    })

    it('still fails on unparseable entries that were supplied in data even when hasBase is true', () => {
      const extracted = extraction({ fields: {} }, [{ path: 'examDate', status: 'unparseable', reason: 'Not a date' }])

      const result = readBack(extracted, { fields: { examDate: '2026-06-01' } }, undefined, { hasBase: true })
      expect(result.unreadable).toEqual([{ path: 'examDate', reason: 'Not a date' }])
      expect(readBackPasses(result)).toBe(false)
    })
  })
})
