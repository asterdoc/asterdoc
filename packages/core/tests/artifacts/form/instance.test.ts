import { describe, test, expect } from 'vitest'
import { ASTERDOC_SCHEMA_URL } from '@asterdoc/schemas'
import { form, FormValidationError } from '@/artifacts'
import { load } from '@/serialization'
import type { Form } from '@asterdoc/types'

/**
 * Tests for FormInstance methods.
 *
 * These tests cover the instance methods provided by FormInstance,
 * including property getters, validation, serialization, mutation,
 * and form-specific methods like parseData, fill, and render.
 */
describe('FormInstance', () => {
  // ============================================================================
  // Test Fixtures
  // ============================================================================

  const createMinimalForm = async () =>
    await form.load(form().name('minimal-form').version('1.0.0').title('Minimal Form').build())

  const createFormWithFields = async () =>
    await form.load(
      form()
        .name('test-form')
        .version('1.0.0')
        .title('Test Form')
        .description('A test form')
        .code('TEST-001')
        .language('en-US')
        .metadata({ author: 'Test', version: '1.0' })
        .fields({
          name: { type: 'text', label: 'Full Name', required: true },
          email: { type: 'email', label: 'Email', required: true },
          age: { type: 'number', label: 'Age', min: 0, max: 150 },
          subscribe: { type: 'boolean', label: 'Subscribe to newsletter' },
        })
        .build(),
    )

  const createFormWithLayer = async () =>
    await form.load(
      form()
        .name('form-with-layer')
        .version('1.0.0')
        .title('Form with Layer')
        .fields({
          name: { type: 'text', label: 'Name', required: true },
        })
        .inlineLayer('default', { mimeType: 'text/plain', text: 'Hello, {{fields.name}}!' })
        .defaultLayer('default')
        .build(),
    )

  // ============================================================================
  // Property Getters
  // ============================================================================

  describe('property getters', () => {
    test('returns kind = "form"', async () => {
      const instance = await createMinimalForm()
      expect((await instance).kind).toBe('form')
    })

    test('returns name', async () => {
      const instance = await createMinimalForm()
      expect((await instance).name).toBe('minimal-form')
    })

    test('returns version', async () => {
      const instance = await createMinimalForm()
      expect((await instance).version).toBe('1.0.0')
    })

    test('returns title', async () => {
      const instance = await createMinimalForm()
      expect((await instance).title).toBe('Minimal Form')
    })

    test('returns description when set', async () => {
      const instance = await createFormWithFields()
      expect((await instance).description).toBe('A test form')
    })

    test('returns undefined description when not set', async () => {
      const instance = await createMinimalForm()
      expect((await instance).description).toBeUndefined()
    })

    test('returns code when set', async () => {
      const instance = await createFormWithFields()
      expect((await instance).code).toBe('TEST-001')
    })

    test('returns undefined code when not set', async () => {
      const instance = await createMinimalForm()
      expect((await instance).code).toBeUndefined()
    })

    test('returns language when set', async () => {
      const instance = await createFormWithFields()
      expect((await instance).language).toBe('en-US')
    })

    test('returns undefined language when not set', async () => {
      const instance = await createMinimalForm()
      expect((await instance).language).toBeUndefined()
    })

    test('returns issuer and edition when set', async () => {
      const edition = { key: '2024-01', label: 'Rev. January 2024', date: '2024-01', effectiveFrom: '2024-01-15' }
      const instance = await form.load(
        form().name('dated-form').version('1.0.0').title('Dated Form').issuer('Forms Office').edition(edition).build(),
      )
      expect(instance.issuer).toBe('Forms Office')
      expect(instance.edition).toEqual(edition)
    })

    test('returns undefined issuer and edition when not set', async () => {
      const instance = await createMinimalForm()
      expect((await instance).issuer).toBeUndefined()
      expect((await instance).edition).toBeUndefined()
    })

    test('rejects an edition without a label', async () => {
      expect(() =>
        form()
          .name('dated-form')
          .edition({ key: '2024-01' } as never)
          .build(),
      ).toThrow()
    })

    test('returns metadata when set', async () => {
      const instance = await createFormWithFields()
      expect((await instance).metadata).toEqual({ author: 'Test', version: '1.0' })
    })

    test('returns empty metadata when not set', async () => {
      const instance = await createMinimalForm()
      // Builder initializes metadata to {} by default
      expect((await instance).metadata).toEqual({})
    })

    test('returns inline instructions when set', async () => {
      const instance = await form.load(
        form()
          .name('with-instructions')
          .version('1.0.0')
          .title('With Instructions')
          .instructions({ kind: 'inline', text: 'Follow these steps carefully.' })
          .build(),
      )
      expect(instance.instructions).toBeDefined()
      expect(instance.instructions?.kind).toBe('inline')
      if (instance.instructions?.kind === 'inline') {
        expect(instance.instructions.text).toBe('Follow these steps carefully.')
      }
    })

    test('returns file instructions when set', async () => {
      const instance = await form.load(
        form()
          .name('with-file-instructions')
          .version('1.0.0')
          .title('With File Instructions')
          .instructions({
            kind: 'file',
            path: './instructions/guide.pdf',
            mimeType: 'application/pdf',
          })
          .build(),
      )
      expect(instance.instructions?.kind).toBe('file')
      if (instance.instructions?.kind === 'file') {
        expect(instance.instructions.path).toBe('./instructions/guide.pdf')
      }
    })

    test('returns undefined instructions when not set', async () => {
      const instance = await createMinimalForm()
      expect((await instance).instructions).toBeUndefined()
    })

    test('returns inline agentInstructions when set', async () => {
      const instance = await form.load(
        form()
          .name('with-agent-instructions')
          .version('1.0.0')
          .title('With Agent Instructions')
          .agentInstructions({ kind: 'inline', text: 'Use formal tone. Group fields logically.' })
          .build(),
      )
      expect(instance.agentInstructions).toBeDefined()
      expect(instance.agentInstructions?.kind).toBe('inline')
      if (instance.agentInstructions?.kind === 'inline') {
        expect(instance.agentInstructions.text).toBe('Use formal tone. Group fields logically.')
      }
    })

    test('returns file agentInstructions when set', async () => {
      const instance = await form.load(
        form()
          .name('with-file-agent')
          .version('1.0.0')
          .title('With File Agent')
          .agentInstructions({
            kind: 'file',
            path: './prompts/agent.md',
            mimeType: 'text/markdown',
            title: 'Agent Prompt',
          })
          .build(),
      )
      expect(instance.agentInstructions?.kind).toBe('file')
      if (instance.agentInstructions?.kind === 'file') {
        expect(instance.agentInstructions.path).toBe('./prompts/agent.md')
        expect(instance.agentInstructions.title).toBe('Agent Prompt')
      }
    })

    test('returns undefined agentInstructions when not set', async () => {
      const instance = await createMinimalForm()
      expect((await instance).agentInstructions).toBeUndefined()
    })

    test('returns fields when set', async () => {
      const instance = await createFormWithFields()
      expect((await instance).fields).toBeDefined()
      expect(Object.keys((await instance).fields || {})).toHaveLength(4)
    })

    test('returns undefined fields when not set', async () => {
      const instance = await createMinimalForm()
      expect((await instance).fields).toBeUndefined()
    })
  })

  // ============================================================================
  // validate() Method
  // ============================================================================

  describe('validate()', () => {
    test('returns valid result for valid form', async () => {
      const instance = await createMinimalForm()
      const result = (await instance).validate()
      expect('value' in result).toBe(true)
      if ('value' in result) {
        expect(result.value.kind).toBe('form')
      }
    })

    test('returns valid result for form with all properties', async () => {
      const instance = await createFormWithFields()
      const result = (await instance).validate()
      expect('value' in result).toBe(true)
    })
  })

  // ============================================================================
  // isValid() Method
  // ============================================================================

  describe('isValid()', () => {
    test('returns true for valid form', async () => {
      const instance = await createMinimalForm()
      expect((await instance).isValid()).toBe(true)
    })

    test('returns true for form with all properties', async () => {
      const instance = await createFormWithFields()
      expect((await instance).isValid()).toBe(true)
    })
  })

  // ============================================================================
  // toJSON() Method
  // ============================================================================

  describe('toJSON()', () => {
    test('returns raw data object when includeSchema is false', async () => {
      const instance = await createMinimalForm()
      const json = (await instance).toJSON({ includeSchema: false })
      expect(json.kind).toBe('form')
      expect(json.name).toBe('minimal-form')
      expect(json.$schema).toBeUndefined()
    })

    test('includes $schema by default', async () => {
      const instance = await createMinimalForm()
      const json = (await instance).toJSON()
      expect(json.$schema).toBe(ASTERDOC_SCHEMA_URL)
    })

    test('is JSON.stringify compatible', async () => {
      const instance = await createFormWithFields()
      const json = JSON.stringify(instance)
      const parsed = JSON.parse(json)
      expect(parsed.kind).toBe('form')
      expect(parsed.name).toBe('test-form')
      expect(parsed.fields.name.type).toBe('text')
    })

    test('does not include instance methods in JSON', async () => {
      const instance = await createMinimalForm()
      const json = JSON.parse(JSON.stringify(instance))
      expect(json.validate).toBeUndefined()
      expect(json.isValid).toBeUndefined()
      expect(json.clone).toBeUndefined()
    })
  })

  // ============================================================================
  // toYAML() Method
  // ============================================================================

  describe('toYAML()', () => {
    test('returns valid YAML string', async () => {
      const instance = await createMinimalForm()
      const yaml = (await instance).toYAML()
      expect(typeof yaml).toBe('string')
      expect(yaml).toContain('kind: form')
      expect(yaml).toContain('name: minimal-form')
      expect(yaml).toContain('version: 1.0.0')
      expect(yaml).toContain('title: Minimal Form')
    })

    test('round-trips correctly', async () => {
      const instance = await createFormWithFields()
      const yaml = (await instance).toYAML()

      // Parse YAML back to object - use await load() for YAML parsing
      const parsed = (await load(yaml)) as Form
      expect(parsed.name).toBe((await instance).name)
      expect(parsed.title).toBe((await instance).title)
      expect(parsed.description).toBe((await instance).description)
    })
  })

  // ============================================================================
  // clone() Method
  // ============================================================================

  describe('clone()', () => {
    test('creates exact copy', async () => {
      const instance = await createFormWithFields()
      const copy = (await instance).clone()

      expect(copy.name).toBe((await instance).name)
      expect(copy.title).toBe((await instance).title)
      expect(copy.description).toBe((await instance).description)
      expect(copy.code).toBe((await instance).code)
      expect(copy.fields).toEqual((await instance).fields)
    })

    test('copy is independent (deep clone)', async () => {
      const instance = await createFormWithFields()
      const copy = (await instance).clone()

      // Verify they are different instances
      expect(copy).not.toBe(instance)

      // Verify the data is equal but not the same reference (deep clone)
      expect(copy.toJSON({ includeSchema: false })).toEqual((await instance).toJSON({ includeSchema: false }))
    })

    test('copy is a FormInstance', async () => {
      const instance = await createFormWithFields()
      const copy = (await instance).clone()

      expect(copy.kind).toBe('form')
    })
  })

  // ============================================================================
  // Static from() Method
  // ============================================================================

  describe('static from()', () => {
    test('parses valid form object', async () => {
      const input = {
        kind: 'form' as const,
        name: 'parsed-form',
        version: '1.0.0',
        title: 'Parsed Form',
      }
      const instance = await form.load(input)

      expect(instance.name).toBe('parsed-form')
      expect(instance.title).toBe('Parsed Form')
    })

    test('throws for invalid input', async () => {
      await expect(form.load({})).rejects.toThrow()
    })

    test('throws for missing required fields', async () => {
      await expect(form.load({ title: 'Test' })).rejects.toThrow()
    })

    test('throws for wrong kind', async () => {
      await expect(
        form.load({
          kind: 'bundle',
          name: 'test',
          version: '1.0.0',
          title: 'Test',
          contents: [],
        }),
      ).rejects.toThrow()
    })

    // Note: String parsing (JSON/YAML) should be done via await load() function
  })

  // ============================================================================
  // Static safeFrom() Method
  // ============================================================================

  describe('static safeFrom()', () => {
    test('returns success for valid input', async () => {
      const input = {
        kind: 'form' as const,
        name: 'safe-form',
        version: '1.0.0',
        title: 'Safe Form',
      }
      const result = await form.safeLoad(input)

      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.data.name).toBe('safe-form')
      }
    })

    test('returns error for invalid input', async () => {
      const result = await form.safeLoad({})

      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error).toBeDefined()
      }
    })

    test('returns error for missing required fields', async () => {
      const result = await form.safeLoad({ title: 'Test' })

      expect(result.success).toBe(false)
    })

    test('returns error for invalid name pattern', async () => {
      const result = await form.safeLoad({
        name: '-invalid-',
        version: '1.0.0',
        title: 'Test',
      })

      expect(result.success).toBe(false)
    })
  })

  // ============================================================================
  // parseData() Method
  // ============================================================================

  describe('parseData()', () => {
    test('validates and returns valid data', async () => {
      const instance = await createFormWithFields()
      const data = {
        fields: {
          name: 'John Doe',
          email: 'john@example.com',
          age: 30,
          subscribe: true,
        },
      }
      const result = (await instance).parseData(data)

      expect(result.fields!.name).toBe('John Doe')
      expect(result.fields!.email).toBe('john@example.com')
      expect(result.fields!.age).toBe(30)
      expect(result.fields!.subscribe).toBe(true)
    })

    test('validates minimal required data', async () => {
      const instance = await createFormWithFields()
      const data = {
        fields: {
          name: 'John Doe',
          email: 'john@example.com',
        },
      }
      const result = (await instance).parseData(data)

      expect(result.fields!.name).toBe('John Doe')
      expect(result.fields!.email).toBe('john@example.com')
    })

    test('throws FormValidationError for missing required field', async () => {
      const instance = await createFormWithFields()
      const data = {
        fields: {
          name: 'John Doe',
          // missing email (required)
        },
      }

      await expect((async () => (await instance).parseData(data))()).rejects.toThrow(FormValidationError)
    })

    test('throws FormValidationError for missing required field', async () => {
      const instance = await createFormWithFields()
      const data = {
        fields: {
          name: 'John Doe',
          // missing email (required field)
        },
      }

      await expect((async () => (await instance).parseData(data))()).rejects.toThrow(FormValidationError)
    })

    test('throws FormValidationError for age out of range', async () => {
      const instance = await createFormWithFields()
      const data = {
        fields: {
          name: 'John Doe',
          email: 'john@example.com',
          age: 200, // exceeds max of 150
        },
      }

      await expect((async () => (await instance).parseData(data))()).rejects.toThrow(FormValidationError)
    })

    test('FormValidationError contains errors', async () => {
      const instance = await createFormWithFields()
      try {
        ;(await instance).parseData({ fields: { name: 'John' } }) // missing email
        expect.fail('Should have thrown')
      } catch (error) {
        expect(error).toBeInstanceOf(FormValidationError)
        const fve = error as FormValidationError
        expect(fve.errors).toBeDefined()
        expect(fve.errors.length).toBeGreaterThan(0)
      }
    })
  })

  // ============================================================================
  // safeParseData() Method
  // ============================================================================

  describe('safeParseData()', () => {
    test('returns success for valid data', async () => {
      const instance = await createFormWithFields()
      const data = {
        fields: {
          name: 'John Doe',
          email: 'john@example.com',
        },
      }
      const result = (await instance).safeParseData(data)

      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.data.fields!.name).toBe('John Doe')
      }
    })

    test('returns error for invalid data', async () => {
      const instance = await createFormWithFields()
      const data = {
        fields: {
          name: 'John Doe',
          // missing email
        },
      }
      const result = (await instance).safeParseData(data)

      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.errors).toBeDefined()
        expect(result.errors.length).toBeGreaterThan(0)
      }
    })

    test('returns error for missing required field', async () => {
      const instance = await createFormWithFields()
      const data = {
        fields: {
          name: 'John Doe',
          // missing email (required)
        },
      }
      const result = (await instance).safeParseData(data)

      expect(result.success).toBe(false)
    })
  })

  // ============================================================================
  // fill() Method
  // ============================================================================

  describe('fill()', () => {
    test('creates RuntimeForm with valid data', async () => {
      const instance = await createFormWithFields()
      const data = {
        fields: {
          name: 'John Doe',
          email: 'john@example.com',
        },
      }
      const filled = (await instance).fill(data)

      expect(filled.getField('name')).toBe('John Doe')
      expect(filled.getField('email')).toBe('john@example.com')
    })

    test('DraftForm has access to form definition', async () => {
      const instance = await createFormWithFields()
      const filled = (await instance).fill({
        fields: {
          name: 'John',
          email: 'john@example.com',
        },
      })

      // DraftForm stores the raw form data (without $schema), not the FormInstance
      expect(filled.form).toEqual((await instance).toJSON({ includeSchema: false }))
    })

    test('accepts incomplete draft data', async () => {
      const instance = await createFormWithFields()
      expect((await instance).fill({ fields: { name: 'John' } } as any).isValid()).toBe(false)
    })
  })

  // ============================================================================
  // safeFill() Method
  // ============================================================================

  describe('safeFill()', () => {
    test('returns success with RuntimeForm for valid data', async () => {
      const instance = await createFormWithFields()
      const result = (await instance).safeFill({
        fields: {
          name: 'John',
          email: 'john@example.com',
        },
      })

      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.data.getField('name')).toBe('John')
      }
    })

    test('accepts incomplete draft data', async () => {
      const instance = await createFormWithFields()
      const result = (await instance).safeFill({ fields: { name: 'John' } } as any)
      expect(result.success).toBe(true)
      if (result.success) expect(result.data.isValid()).toBe(false)
    })
  })
})
