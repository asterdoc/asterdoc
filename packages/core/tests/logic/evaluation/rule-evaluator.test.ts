import { describe, test, expect } from 'vitest'
import { evaluateRule, evaluateRules, buildRuleContext } from '@/logic/runtime/evaluation/rule-evaluator'
import type { EvaluationContext } from '@/logic/runtime/evaluation/types'
import type { ValidationRule, RulesSection } from '@asterdoc/types'

/**
 * Tests for rule-evaluator.ts - Form-level validation rules
 */
describe('rule-evaluator', () => {
  // ============================================================================
  // Test Fixtures
  // ============================================================================

  const createBasicDefsValues = () =>
    new Map<string, unknown>([
      ['isAdult', true],
      ['hasSSN', true],
      ['hasEIN', false],
    ])

  const createBasicContext = (): EvaluationContext => ({
    fields: {
      ssn: '123-45-6789',
      ein: null,
      name: 'John Doe',
      age: 25,
      color: 'blue',
      hobby: null,
    },
  })

  // ============================================================================
  // buildRuleContext Tests
  // ============================================================================

  describe('buildRuleContext', () => {
    test('adds the logic values to the form context', () => {
      const context = buildRuleContext(
        new Map<string, unknown>([
          ['isAdult', true],
          ['isVerified', false],
        ]),
        createBasicContext(),
      )

      expect(context.isAdult).toBe(true)
      expect(context.isVerified).toBe(false)
      expect(context.fields).toEqual(createBasicContext().fields)
    })

    test('names a field only under fields', () => {
      expect(Object.keys(buildRuleContext(new Map(), createBasicContext()))).toEqual(['fields'])
    })
  })

  // ============================================================================
  // evaluateRule Tests
  // ============================================================================

  describe('evaluateRule', () => {
    test('passes when expression evaluates to true', () => {
      const rule: ValidationRule = {
        expr: 'fields.ssn or fields.ein',
        message: 'Please provide SSN or EIN',
      }
      const context = { fields: { ssn: '123-45-6789', ein: null } }

      const result = evaluateRule('tin-required', rule, context)

      expect(result.passed).toBe(true)
      expect(result.ruleId).toBe('tin-required')
      expect(result.message).toBeUndefined()
      expect(result.severity).toBe('error')
    })

    test('fails when expression evaluates to false', () => {
      const rule: ValidationRule = {
        expr: 'fields.ssn or fields.ein',
        message: 'Please provide SSN or EIN',
      }
      const context = { fields: { ssn: null, ein: null } }

      const result = evaluateRule('tin-required', rule, context)

      expect(result.passed).toBe(false)
      expect(result.message).toBe('Please provide SSN or EIN')
      expect(result.severity).toBe('error')
    })

    test('respects warning severity', () => {
      const rule: ValidationRule = {
        expr: 'not (fields.ssn and fields.ein)',
        message: 'Provide SSN or EIN, but not both',
        severity: 'warning',
      }
      const context = { fields: { ssn: '123', ein: '45-678' } }

      const result = evaluateRule('tin-exclusive', rule, context)

      expect(result.passed).toBe(false)
      expect(result.severity).toBe('warning')
    })

    test('handles expression with logic values', () => {
      const rule: ValidationRule = {
        expr: 'isAdult and hasSSN',
        message: 'Adult must have SSN',
      }
      const context = { isAdult: true, hasSSN: true, fields: {} }

      const result = evaluateRule('adult-ssn', rule, context)

      expect(result.passed).toBe(true)
    })

    test('handles complex boolean expressions', () => {
      const rule: ValidationRule = {
        expr: 'fields.taxClass != "llc" or fields.llcCode',
        message: 'LLC must have tax code',
      }

      // LLC without code - fails
      let context: EvaluationContext = { fields: { taxClass: 'llc', llcCode: null } }
      let result = evaluateRule('llc-code', rule, context)
      expect(result.passed).toBe(false)

      // LLC with code - passes
      context = { fields: { taxClass: 'llc', llcCode: 'S' } }
      result = evaluateRule('llc-code', rule, context)
      expect(result.passed).toBe(true)

      // Not LLC - passes regardless of code
      context = { fields: { taxClass: 'individual', llcCode: null } }
      result = evaluateRule('llc-code', rule, context)
      expect(result.passed).toBe(true)
    })

    test('handles expression errors gracefully', () => {
      const rule: ValidationRule = {
        expr: 'invalid.syntax.here[',
        message: 'This should not appear',
      }
      const context = { fields: {} }

      const result = evaluateRule('bad-rule', rule, context)

      expect(result.passed).toBe(false)
      expect(result.message).toContain('Rule expression error')
    })

    test('a rule that reads a field without its prefix fails, and says what to write', () => {
      const context = { isAdult: true, fields: { ssn: null, age: 25 } }

      for (const expr of ['ssn != null', 'not ssn', 'age >= 18']) {
        const field = expr.includes('ssn') ? 'ssn' : 'age'
        const result = evaluateRule('unprefixed', { expr, message: 'Not shown' }, context)
        expect(result.passed).toBe(false)
        expect(result.message).toBe(`Rule expression error: "${field}" is a field; read it as "fields.${field}"`)
      }
    })

    test('a logic value with the name of a field is read by that name', () => {
      const context = { age: 40, fields: { age: 10 } }

      expect(evaluateRule('own', { expr: 'age == 40 and fields.age == 10', message: 'm' }, context).passed).toBe(true)
    })

    test('handles comparison operators', () => {
      const rule: ValidationRule = {
        expr: 'fields.age >= 18',
        message: 'Must be 18 or older',
      }

      let context = { fields: { age: 25 } }
      let result = evaluateRule('age-check', rule, context)
      expect(result.passed).toBe(true)

      context = { fields: { age: 17 } }
      result = evaluateRule('age-check', rule, context)
      expect(result.passed).toBe(false)
    })

    test('handles string equality', () => {
      const rule: ValidationRule = {
        expr: 'fields.password == fields.confirmPassword',
        message: 'Passwords must match',
      }

      let context = { fields: { password: 'secret', confirmPassword: 'secret' } }
      let result = evaluateRule('password-match', rule, context)
      expect(result.passed).toBe(true)

      context = { fields: { password: 'secret', confirmPassword: 'different' } }
      result = evaluateRule('password-match', rule, context)
      expect(result.passed).toBe(false)
    })
  })

  // ============================================================================
  // evaluateRules Tests
  // ============================================================================

  describe('evaluateRules', () => {
    test('returns valid when no rules defined', () => {
      const result = evaluateRules(undefined, createBasicDefsValues(), createBasicContext())

      expect(result.valid).toBe(true)
      expect(result.rules).toHaveLength(0)
      expect(result.errors).toHaveLength(0)
      expect(result.warnings).toHaveLength(0)
    })

    test('returns valid when empty rules object', () => {
      const result = evaluateRules({}, createBasicDefsValues(), createBasicContext())

      expect(result.valid).toBe(true)
    })

    test('evaluates all rules and returns results', () => {
      const rules: RulesSection = {
        'rule-1': { expr: 'fields.ssn or fields.ein', message: 'Need TIN' },
        'rule-2': { expr: 'fields.name', message: 'Need name' },
        'rule-3': { expr: 'fields.age >= 18', message: 'Must be adult' },
      }

      const result = evaluateRules(rules, createBasicDefsValues(), createBasicContext())

      expect(result.rules).toHaveLength(3)
      expect(result.rules.every((r) => r.passed)).toBe(true)
      expect(result.valid).toBe(true)
      expect(result.errors).toHaveLength(0)
    })

    test('separates errors and warnings', () => {
      const rules: RulesSection = {
        'error-rule': { expr: 'false', message: 'Error!' },
        'warning-rule': { expr: 'false', message: 'Warning!', severity: 'warning' },
        'passing-rule': { expr: 'true', message: 'Not shown' },
      }

      const result = evaluateRules(rules, createBasicDefsValues(), createBasicContext())

      expect(result.valid).toBe(false) // error makes it invalid
      expect(result.errors).toHaveLength(1)
      expect(result.warnings).toHaveLength(1)
      expect(result.errors[0]!.ruleId).toBe('error-rule')
      expect(result.warnings[0]!.ruleId).toBe('warning-rule')
    })

    test('valid is true when only warnings fail', () => {
      const rules: RulesSection = {
        'warning-only': { expr: 'false', message: 'Just a warning', severity: 'warning' },
        'passing-rule': { expr: 'true', message: 'Not shown' },
      }

      const result = evaluateRules(rules, createBasicDefsValues(), createBasicContext())

      expect(result.valid).toBe(true) // warnings don't block
      expect(result.warnings).toHaveLength(1)
      expect(result.errors).toHaveLength(0)
    })

    test('rules can reference logic values', () => {
      const rules: RulesSection = {
        'use-logic': { expr: 'isAdult and hasSSN', message: 'Adult needs SSN' },
      }

      const result = evaluateRules(rules, createBasicDefsValues(), createBasicContext())

      expect(result.valid).toBe(true)
      expect(result.rules[0]!.passed).toBe(true)
    })
  })

  // ============================================================================
  // Real-World Use Case Tests
  // ============================================================================

  describe('real-world use cases', () => {
    test('W-9: SSN or EIN required (at least one)', () => {
      const rules: RulesSection = {
        'tin-required': {
          expr: 'fields.ssn or fields.ein',
          message: 'Please provide either SSN or EIN',
        },
      }

      // Has SSN
      let result = evaluateRules(rules, new Map(), {
        fields: { ssn: '123-45-6789', ein: null },
      })
      expect(result.valid).toBe(true)

      // Has EIN
      result = evaluateRules(rules, new Map(), {
        fields: { ssn: null, ein: '12-3456789' },
      })
      expect(result.valid).toBe(true)

      // Has neither - fails
      result = evaluateRules(rules, new Map(), {
        fields: { ssn: null, ein: null },
      })
      expect(result.valid).toBe(false)
      expect(result.errors[0]!.message).toBe('Please provide either SSN or EIN')
    })

    test('W-9: SSN or EIN exclusive (exactly one)', () => {
      const rules: RulesSection = {
        'tin-exclusive': {
          expr: 'not (fields.ssn and fields.ein)',
          message: 'Provide SSN or EIN, but not both',
          severity: 'warning',
        },
      }

      // Has both - warning
      const result = evaluateRules(rules, new Map(), {
        fields: { ssn: '123-45-6789', ein: '12-3456789' },
      })
      expect(result.valid).toBe(true) // warning doesn't block
      expect(result.warnings).toHaveLength(1)
    })

    test('conditional required: LLC needs tax code', () => {
      const rules: RulesSection = {
        'llc-code-required': {
          expr: 'fields.taxClass != "llc" or fields.llcCode',
          message: 'LLC tax classification code is required',
        },
      }

      // LLC without code - error
      let result = evaluateRules(rules, new Map(), {
        fields: { taxClass: 'llc', llcCode: null },
      })
      expect(result.valid).toBe(false)

      // LLC with code - valid
      result = evaluateRules(rules, new Map(), {
        fields: { taxClass: 'llc', llcCode: 'S' },
      })
      expect(result.valid).toBe(true)

      // Not LLC - valid regardless
      result = evaluateRules(rules, new Map(), {
        fields: { taxClass: 'individual', llcCode: null },
      })
      expect(result.valid).toBe(true)
    })

    test('combination with logic values', () => {
      const rules: RulesSection = {
        'adult-individual': {
          expr: 'not isIndividual or fields.age >= 18',
          message: 'Individual filers must be 18 or older',
        },
      }

      // Individual adult - valid
      let result = evaluateRules(rules, new Map([['isIndividual', true]]), {
        fields: { age: 25 },
      })
      expect(result.valid).toBe(true)

      // Individual minor - invalid
      result = evaluateRules(rules, new Map([['isIndividual', true]]), { fields: { age: 16 } })
      expect(result.valid).toBe(false)

      // Non-individual minor - valid (rule doesn't apply)
      result = evaluateRules(rules, new Map([['isIndividual', false]]), { fields: { age: 16 } })
      expect(result.valid).toBe(true)
    })
  })
})
