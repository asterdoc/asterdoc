/**
 * Tests for code snippets in guides/party-roles.mdx
 */
import { describe, test, expect } from 'vitest'
import { a, formOwnership, runtimeFormFromJSON, validate } from '@asterdoc/sdk'

const employeeInput = {
  parties: { employee: { name: 'Dana Reyes' } },
  fields: { startDate: '2027-03-01', endDate: '2027-03-05', requestDate: '2027-02-01' },
}

const definition = {
  $schema: 'https://schema.asterdoc.com/2026-11-26.json',
  kind: 'form' as const,
  name: 'leave-request',
  version: '1.0.0',
  filledBy: 'employee',
  parties: {
    employee: { label: 'Employee', partyType: 'person' as const },
    manager: { label: 'Manager', partyType: 'person' as const, filledBy: 'manager' },
  },
  fields: {
    requestNumber: { type: 'text' as const, label: 'Request number', filledBy: null },
    startDate: { type: 'date' as const, label: 'First day of leave', required: true },
    endDate: { type: 'date' as const, label: 'Last day of leave', required: true },
    requestDate: { type: 'date' as const, label: 'Date of request', required: true },
    decision: {
      type: 'fieldset' as const,
      label: "Manager's decision",
      filledBy: 'manager',
      fields: {
        approved: { type: 'boolean' as const, label: 'Approved', required: true },
        decisionDate: { type: 'date' as const, label: 'Date of decision', required: true },
        note: { type: 'text' as const, label: 'Note' },
      },
    },
  },
  rules: {
    endAfterStart: { expr: 'fields.endDate >= fields.startDate', message: 'The last day is before the first day.' },
    decisionAfterRequest: {
      expr: 'fields.decision.decisionDate >= fields.requestDate',
      message: 'The decision is dated before the request.',
    },
  },
  tests: [
    {
      name: "the employee's part alone is complete for the employee",
      input: employeeInput,
      context: { as: ['employee'] },
      expect: { valid: true },
    },
    {
      name: 'a decision dated before the request fails',
      input: {
        parties: { employee: { name: 'Dana Reyes' }, manager: { name: 'Sam Okafor' } },
        fields: { ...employeeInput.fields, decision: { approved: true, decisionDate: '2027-01-15' } },
      },
      context: { as: ['manager'], given: ['employee'] },
      expect: { valid: false, failures: ['decisionAfterRequest'] },
    },
  ],
}

const form = await a.form.load(definition)
const data = employeeInput
const wholeData = {
  parties: { employee: { name: 'Dana Reyes' }, manager: { name: 'Sam Okafor' } },
  fields: { ...employeeInput.fields, decision: { approved: true, decisionDate: '2027-02-03' } },
}

function messagesOf(artifact: unknown): string[] {
  return (validate(artifact).issues ?? []).map((issue) => issue.message)
}

describe('Parts for other parties guide', () => {
  describe('who gives each item', () => {
    test('the example form is valid', () => {
      expect(validate(definition).issues).toBeUndefined()
    })

    test('a form that uses filledBy must resolve one for every item', () => {
      const { filledBy: _form, ...withoutRoot } = definition
      expect(messagesOf(withoutRoot)).toEqual(
        expect.arrayContaining([
          'This field has no filledBy, and no fieldset, list or form above it states one. A form that uses filledBy states who gives every field, or null for a field that no party gives',
          'This party role has no filledBy, and the form states none. A form that uses filledBy states who gives every party role',
        ]),
      )
    })

    test('a filledBy that names an undeclared role fails validation', () => {
      expect(messagesOf({ ...definition, filledBy: 'boss' })).toContain(
        'filledBy names "boss", which is not a party role of this form',
      )
    })

    test('a form with no filledBy demands every part, with roles named or not', async () => {
      const plain = await a.form.load({
        name: 'plain',
        parties: { employee: { label: 'Employee' }, manager: { label: 'Manager' } },
        fields: { approved: { type: 'boolean', label: 'Approved', required: true } },
      })
      const errors = plain.fill({ parties: { employee: { name: 'Dana Reyes' } } }, { context: { as: ['employee'] } })
      expect(errors.validate().errors.map((error) => error.field)).toEqual(['fields.approved', 'parties.manager'])
    })
  })

  describe('roles that may not exist', async () => {
    const withWitness = await a.form.load({
      ...definition,
      tests: [],
      parties: {
        ...definition.parties,
        witness: { label: 'Witness', min: 0, filledBy: 'witness' },
      },
      fields: {
        ...definition.fields,
        witnessDate: { type: 'date' as const, label: 'Date witnessed', required: true, filledBy: 'witness' },
        witnessKind: { type: 'text' as const, label: 'Kind', default: 'in person', filledBy: 'witness' },
      },
    })

    test('with no party of the role, its fields are not demanded and get no default', () => {
      const draft = withWitness.fill(wholeData)
      expect(draft.validate().valid).toBe(true)
      expect(draft.getField('witnessKind')).toBeUndefined()
    })

    test('with a party of the role, its required fields are demanded and its defaults apply', () => {
      const draft = withWitness.fill({
        ...wholeData,
        parties: { ...wholeData.parties, witness: { name: 'Lee Park' } },
      })
      expect(draft.validate().errors).toEqual([
        { field: 'fields.witnessDate', message: 'Missing required field: fields.witnessDate' },
      ])
      expect(draft.getField('witnessKind')).toBe('in person')
    })

    test('a value with no such party in the data is an error', () => {
      const draft = withWitness.fill({ ...wholeData, fields: { ...wholeData.fields, witnessDate: '2027-02-02' } })
      expect(draft.validate().errors).toEqual([
        {
          field: 'fields.witnessDate',
          message:
            'This field belongs to Witness (witness), and the data has no such party. Add the party, or remove the value.',
          cause: 'absent',
        },
      ])
    })
  })

  describe('fill for named roles', () => {
    test('with no roles named the form is checked as a whole', () => {
      expect(form.fill(data).validate().valid).toBe(false)
      expect(form.fill(wholeData).validate().valid).toBe(true)
    })

    test("a fill for the employee is complete with the employee's part", () => {
      expect(form.fill(data, { context: { as: ['employee'] } }).validate().valid).toBe(true)
    })

    test('a value in the part of another role is refused at validate', () => {
      const draft = form.fill(
        { ...data, fields: { ...data.fields, decision: { approved: true } } },
        { context: { as: ['employee'] } },
      )
      expect(draft.validate().errors).toEqual([
        {
          field: 'fields.decision',
          message:
            'This field belongs to Manager (manager), and this fill is for Employee (employee). Remove the value, or fill for manager too.',
          cause: 'scope',
        },
      ])
    })

    test('an item that no party gives can be filled in every fill', () => {
      const draft = form.fill(
        { ...data, fields: { ...data.fields, requestNumber: 'LR-104' } },
        { context: { as: ['employee'] } },
      )
      expect(draft.validate().valid).toBe(true)
    })

    test('a required item that no party gives is demanded in every fill', async () => {
      const numbered = await a.form.load({
        ...definition,
        tests: [],
        fields: {
          ...definition.fields,
          requestNumber: { type: 'text' as const, label: 'Request number', required: true, filledBy: null },
        },
      })
      for (const context of [{ as: ['employee'] }, { as: ['manager'], given: ['employee'] }]) {
        expect(
          numbered
            .fill(wholeData, { context })
            .validate()
            .errors.map((error) => error.field),
        ).toContain('fields.requestNumber')
      }
    })

    test('the roles stay with the draft through toJSON', async () => {
      const draft = form.fill(wholeData, { context: { as: ['manager'], given: ['employee'] } })
      const restored = await runtimeFormFromJSON(draft.toJSON())
      expect(restored.context).toMatchObject({ as: ['manager'], given: ['employee'] })
    })

    test('an undeclared role throws', () => {
      expect(() => form.fill(data, { context: { as: ['boss'] } })).toThrow(
        new TypeError(
          'Unknown fill role "boss": not a party role of this form. The party roles are: employee, manager.',
        ),
      )
    })
  })

  describe('given roles', () => {
    const draft = form.fill(wholeData, { context: { as: ['manager'], given: ['employee'] } })

    test('a given part is accepted', () => {
      expect(draft.validate().valid).toBe(true)
    })

    test('a given part is not demanded', () => {
      const withoutEmployee = form.fill(
        { parties: { manager: wholeData.parties.manager }, fields: { decision: wholeData.fields.decision } },
        { context: { as: ['manager'], given: ['employee'] } },
      )
      expect(withoutEmployee.validate().errors).toEqual([])
    })

    test('the same data without the given role refuses the employee part', () => {
      const alone = form.fill(wholeData, { context: { as: ['manager'] } })
      expect(alone.validate().errors.map((error) => error.field)).toEqual([
        'parties.employee',
        'fields.startDate',
        'fields.endDate',
        'fields.requestDate',
      ])
    })

    test('given needs as, and a role is one or the other', () => {
      expect(() => form.fill(data, { context: { given: ['employee'] } })).toThrow(/^Invalid context\.given\./)
      expect(() => form.fill(data, { context: { as: ['employee'], given: ['employee'] } })).toThrow(
        /^Invalid context\.given\./,
      )
    })

    test('a rule that reads a fill role and a given role is checked', () => {
      const early = form.fill(
        { ...wholeData, fields: { ...wholeData.fields, decision: { approved: true, decisionDate: '2027-01-15' } } },
        { context: { as: ['manager'], given: ['employee'] } },
      )
      expect(early.validate().rules.errors.map((rule) => rule.ruleId)).toEqual(['decisionAfterRequest'])
    })
  })

  describe('rules', () => {
    test('a rule that reads a role outside the fill is not checked', () => {
      expect(form.fill(data, { context: { as: ['employee'] } }).validate().rules.notChecked).toEqual([
        { ruleId: 'decisionAfterRequest', reason: 'outside', roles: ['manager'] },
      ])
    })

    test('a rule that reads only given parts is not checked', () => {
      const draft = form.fill(wholeData, { context: { as: ['manager'], given: ['employee'] } })
      expect(draft.validate().rules.notChecked).toEqual([
        { ruleId: 'endAfterStart', reason: 'given', roles: ['employee'] },
      ])
      expect(draft.getFillState().rules.notChecked).toEqual(draft.validate().rules.notChecked)
    })

    test('with no roles named every rule is checked', () => {
      expect(form.fill(wholeData).validate().rules.notChecked).toBeUndefined()
    })
  })

  describe('defaults', () => {
    test('a default applies only to a field of the fill', async () => {
      const withDefault = await a.form.load({
        ...definition,
        tests: [],
        fields: {
          ...definition.fields,
          channel: { type: 'text' as const, label: 'Channel', default: 'email', filledBy: 'manager' },
        },
      })
      expect(withDefault.fill(data, { context: { as: ['employee'] } }).getField('channel')).toBeUndefined()
      expect(withDefault.fill(data, { context: { as: ['manager'], given: ['employee'] } }).getField('channel')).toBe(
        'email',
      )
      expect(withDefault.fill(data).getField('channel')).toBe('email')
    })
  })

  describe('the filledBy example of the schema reference', async () => {
    const reference = {
      kind: 'form' as const,
      name: 'leave-request',
      filledBy: 'employee',
      parties: {
        employee: { label: 'Employee' },
        manager: { label: 'Manager', filledBy: 'manager' },
        witness: { label: 'Witness', min: 0, filledBy: 'witness' },
      },
      fields: {
        requestNumber: { type: 'text' as const, label: 'Request number', filledBy: null },
        startDate: { type: 'date' as const, label: 'First day of leave', required: true },
        decision: {
          type: 'fieldset' as const,
          filledBy: 'manager',
          fields: {
            approved: { type: 'boolean' as const, label: 'Approved', required: true },
            note: { type: 'text' as const, label: 'Note' },
          },
        },
      },
      tests: [
        {
          name: 'the manager decides on a request the employee gave',
          input: {
            parties: { employee: { name: 'Dana Reyes' }, manager: { name: 'Sam Okafor' } },
            fields: { startDate: '2027-03-01', decision: { approved: true } },
          },
          context: { as: ['manager'], given: ['employee'] },
          expect: { valid: true },
        },
      ],
    }

    test('its test case passes', async () => {
      expect((await a.form.load(reference)).runTests().passed).toBe(true)
    })

    test('each item resolves the owner the page names', () => {
      const owners = formOwnership(reference)!
      expect(owners.fieldOwners('startDate')).toEqual(['employee'])
      expect(owners.partyOwners('employee')).toEqual(['employee'])
      expect(owners.fieldOwners('decision.approved')).toEqual(['manager'])
      expect(owners.fieldOwners('decision.note')).toEqual(['manager'])
      expect(owners.fieldOwners('requestNumber')).toBeNull()
    })

    test('a form with no filledBy has no owners', () => {
      expect(formOwnership({ kind: 'form', name: 'plain', fields: { note: { type: 'text' } } })).toBeUndefined()
    })
  })

  describe('test cases', () => {
    test('the cases of the guide pass', () => {
      expect(form.runTests().passed).toBe(true)
    })

    test('a test that gives a role and names no fill role fails validation', () => {
      const tests = [{ ...definition.tests[1]!, context: { given: ['employee'] } }]
      expect(messagesOf({ ...definition, tests })).toContain(
        'Test "a decision dated before the request fails" takes roles as given and names no roles to fill for. Add context.as',
      )
    })
  })
})
