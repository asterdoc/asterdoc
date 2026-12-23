import { z } from 'zod'
import type { Form, FormField } from '@asterdoc/types'
import { countryCodeOf, requiredAddressMembers } from '@asterdoc/format'
import { compile, type InferFormPayload } from '@/inference'
import { PHONE_NUMBER_PATTERN } from '@/inference/composite-shapes'
import { deepClone } from '@/utils/clone'
import { isSensitiveField } from '@/logic/shared/sensitive-values'
import { cachedForDefinition } from '@/utils/definition-cache'
import { MAX_PATTERN_INPUT_LENGTH } from '@asterdoc/schemas'
import { createSafeRegex } from '@/utils/safe-pattern'
import { compareFormattedTemporal } from '@/utils/temporal-compare'
import { datetime, time } from '@/primitives'

// Re-export types from centralized types.ts
export type { ValidationError, ValidationSuccess, ValidationFailure, ValidationResult, InstanceTemplate } from '@/types'

// Import types for internal use
import type { ValidationError, ValidationResult } from '@/types'
import {
  canonicalizationError,
  canonicalizeFieldValues,
  progressiveForm,
  type CanonicalizationMode,
} from './canonicalize'
import { unknownFieldsAt } from './unknown-fields'

const SCRIPT_SCHEMES: ReadonlySet<string> = new Set(['javascript:', 'data:', 'vbscript:', 'blob:'])

function scriptScheme(value: unknown): string | undefined {
  if (typeof value !== 'string' || !URL.canParse(value)) return undefined
  const { protocol } = new URL(value)
  return SCRIPT_SCHEMES.has(protocol) ? protocol : undefined
}

/**
 * Build a Zod schema from a compiled JSON Schema
 * This is a simplified conversion for common form field patterns
 */
export function jsonSchemaToZod(jsonSchema: Record<string, unknown>): z.ZodType {
  const type = jsonSchema.type as string | undefined

  if (type === 'object') {
    const properties = jsonSchema.properties as Record<string, Record<string, unknown>> | undefined
    const required = jsonSchema.required as string[] | undefined
    const additionalProperties = jsonSchema.additionalProperties

    if (!properties) {
      if (additionalProperties === false) {
        return z.object({}).strict()
      }
      if (additionalProperties && typeof additionalProperties === 'object' && !Array.isArray(additionalProperties)) {
        return z.record(z.string(), jsonSchemaToZod(additionalProperties as Record<string, unknown>))
      }
      return z.record(z.string(), z.unknown())
    }

    const shape: Record<string, z.ZodType> = {}
    for (const [key, propSchema] of Object.entries(properties)) {
      let fieldSchema = jsonSchemaToZod(propSchema)
      if (!required?.includes(key)) {
        fieldSchema = fieldSchema.optional()
      }
      shape[key] = fieldSchema
    }

    const objectSchema = z.object(shape)
    if (additionalProperties === false) {
      return objectSchema.strict()
    }
    if (additionalProperties && typeof additionalProperties === 'object' && !Array.isArray(additionalProperties)) {
      return objectSchema.catchall(jsonSchemaToZod(additionalProperties as Record<string, unknown>))
    }
    return objectSchema.passthrough()
  }

  if (type === 'array') {
    const items = jsonSchema.items as Record<string, unknown> | undefined
    let schema = z.array(items ? jsonSchemaToZod(items) : z.unknown())
    const minItems = jsonSchema.minItems as number | undefined
    const maxItems = jsonSchema.maxItems as number | undefined
    if (minItems !== undefined) schema = schema.min(minItems)
    if (maxItems !== undefined) schema = schema.max(maxItems)
    if (jsonSchema.uniqueItems === true) {
      schema = schema.refine((items) => new Set(items.map((item) => JSON.stringify(item))).size === items.length, {
        message: 'Array items must be unique',
      })
    }
    return schema
  }

  if (type === 'string') {
    let schema: z.ZodType<string, string> = z.string()
    const format = jsonSchema.format as string | undefined
    const minLength = jsonSchema.minLength as number | undefined
    const maxLength = jsonSchema.maxLength as number | undefined
    const pattern = jsonSchema.pattern as string | undefined
    const enumValues = jsonSchema.enum as unknown[] | undefined
    const constValue = jsonSchema.const

    if (enumValues !== undefined && enumValues.length === 0) return z.never()

    if (format === 'email') {
      schema = z.email()
    } else if (format === 'uri' || format === 'url') {
      schema = z.url().refine((value) => scriptScheme(value) === undefined, {
        error: ({ input }) =>
          `A ${scriptScheme(input)} address can run code when it is opened, so it is refused; write the address of a page or a resource, such as https://example.com`,
      })
    } else if (format === 'uuid') {
      schema = z.uuid()
    } else if (format === 'date') {
      schema = z.iso.date()
    } else if (format === 'date-time') {
      // Delegate to the `datetime` primitive itself, so the field accepts exactly
      // what the primitive accepts (and nothing z.iso.datetime()'s fixed option
      // set can drift from it).
      schema = z.string().refine(datetime.isValid, { message: 'Invalid ISO datetime' })
    } else if (format === 'time') {
      // Delegate to the `time` primitive itself for the same reason.
      schema = z.string().refine(time.isValid, { message: 'Invalid ISO time' })
    }

    if (minLength !== undefined) {
      schema = (schema as z.ZodString).min(minLength)
    }
    if (maxLength !== undefined) {
      schema = (schema as z.ZodString).max(maxLength)
    }
    if (pattern !== undefined) {
      schema = (schema as z.ZodString).max(MAX_PATTERN_INPUT_LENGTH, { abort: true }).regex(createSafeRegex(pattern))
    }

    if (format === 'date' || format === 'date-time' || format === 'time') {
      const temporalFormat = format
      const formatMinimum = jsonSchema.formatMinimum as string | undefined
      const formatMaximum = jsonSchema.formatMaximum as string | undefined
      if (formatMinimum !== undefined) {
        schema = schema.refine(
          (value) => typeof value === 'string' && compareFormattedTemporal(temporalFormat, value, formatMinimum) >= 0,
          { message: `Must be on or after ${formatMinimum}` },
        )
      }
      if (formatMaximum !== undefined) {
        schema = schema.refine(
          (value) => typeof value === 'string' && compareFormattedTemporal(temporalFormat, value, formatMaximum) <= 0,
          { message: `Must be on or before ${formatMaximum}` },
        )
      }
    }

    // An enum or const narrows the string; its format, length, and pattern
    // checks still apply.
    if (enumValues !== undefined) {
      if (enumValues.every((value): value is string => typeof value === 'string')) {
        schema = z.enum(enumValues as [string, ...string[]]).pipe(schema)
      } else {
        schema = schema.refine((value) => enumValues.includes(value), {
          message: `Invalid value; expected one of ${enumValues.join(', ')}`,
        })
      }
    }
    if (typeof constValue === 'string') {
      schema = schema.refine((value) => value === constValue, {
        message: `Invalid value; expected ${constValue}`,
      })
    }
    return schema
  }

  if (type === 'number' || type === 'integer') {
    let schema = z.number()
    const minimum = jsonSchema.minimum as number | undefined
    const maximum = jsonSchema.maximum as number | undefined

    if (minimum !== undefined) {
      schema = schema.min(minimum)
    }
    if (maximum !== undefined) {
      schema = schema.max(maximum)
    }
    const multipleOf = jsonSchema.multipleOf as number | undefined
    if (multipleOf !== undefined) {
      schema = schema.multipleOf(multipleOf)
    }
    if (type === 'integer') {
      schema = schema.int()
    }
    return schema
  }

  if (type === 'boolean') {
    return z.boolean()
  }

  if (type === 'null') {
    return z.null()
  }

  // Handle union types (anyOf, oneOf)
  const anyOf = jsonSchema.anyOf as Record<string, unknown>[] | undefined
  const oneOf = jsonSchema.oneOf as Record<string, unknown>[] | undefined
  const unionTypes = anyOf || oneOf

  if (unionTypes && unionTypes.length > 0) {
    const schemas = unionTypes.map((s) => jsonSchemaToZod(s))
    if (schemas.length === 1) {
      return schemas[0]!
    }
    if (schemas.length >= 2) {
      return z.union([schemas[0]!, schemas[1]!, ...schemas.slice(2)])
    }
  }

  // Handle const
  if ('const' in jsonSchema) {
    return z.literal(jsonSchema.const as string | number | boolean)
  }

  // Handle enum
  const enumValues = jsonSchema.enum as (string | number)[] | undefined
  if (enumValues && enumValues.length > 0) {
    if (typeof enumValues[0] === 'string') {
      return z.enum(enumValues as [string, ...string[]])
    }
    if (enumValues.length >= 2) {
      const literals = enumValues.map((v) => z.literal(v))
      return z.union([literals[0]!, literals[1]!, ...literals.slice(2)])
    }
    return z.literal(enumValues[0])
  }

  // Default fallback
  return z.unknown()
}

function isRecordValue(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const PATTERN_MESSAGES = new Map([
  [
    PHONE_NUMBER_PATTERN,
    'Must be the full international number with no spaces or marks: +, the country code, the national number, such as +14155552671',
  ],
])

function patternSource(pattern: unknown): string {
  return String(pattern).replace(/^\/|\/[a-z]*$/g, '')
}

function quotedOption(value: unknown): string {
  return typeof value === 'string' ? JSON.stringify(value) : String(value)
}

/**
 * Map a single Zod issue to ValidationError format.
 */
export function mapZodIssueToValidationError(
  issue: z.ZodIssue,
  pathPrefix: Array<string | number> = [],
): ValidationError {
  const fullPath = [...pathPrefix, ...issue.path]
  const field = fullPath.join('.') || 'root'
  let message = issue.message

  // Enhance error messages based on code
  if (issue.code === 'invalid_type') {
    // Zod 4 names what it received only in the message
    if (message.includes('received undefined')) {
      message = `Missing required field: ${field}`
    }
  } else if (issue.code === 'too_small') {
    const tooSmallIssue = issue as { minimum?: number; type?: string }
    if (tooSmallIssue.minimum !== undefined) {
      message = `Must be at least ${tooSmallIssue.minimum}`
    }
  } else if (issue.code === 'too_big') {
    const tooBigIssue = issue as { maximum?: number; type?: string }
    if (tooBigIssue.maximum !== undefined) {
      message = `Must be at most ${tooBigIssue.maximum}`
    }
  } else if (issue.code === 'invalid_format') {
    const formatIssue = issue as { format?: string }
    if (formatIssue.format === 'email') {
      message = 'Invalid email format'
    } else if (formatIssue.format === 'url' || formatIssue.format === 'uri') {
      message = 'Invalid URL format'
    } else if (formatIssue.format === 'regex') {
      message =
        PATTERN_MESSAGES.get(patternSource((issue as { pattern?: unknown }).pattern)) ??
        'Does not match required pattern'
    }
  } else if (issue.code === 'invalid_value') {
    const valueIssue = issue as { values?: unknown[] }
    if (valueIssue.values) {
      message = `Must be one of: ${valueIssue.values.map(quotedOption).join(', ')}`
    }
  } else if (issue.code === 'invalid_union') {
    const unionIssue = issue as { errors?: Array<Array<{ values?: unknown[] }>> }
    const unionValues = unionIssue.errors
      ?.flatMap((branch) => branch)
      .flatMap((nestedIssue) => (Array.isArray(nestedIssue.values) ? nestedIssue.values : []))
    const uniqueValues = Array.from(new Set(unionValues))
    if (uniqueValues.length > 0) {
      message = `Must be one of: ${uniqueValues.map(quotedOption).join(', ')}`
    }
  } else if (issue.code === 'unrecognized_keys') {
    const keysIssue = issue as { keys?: string[] }
    if (keysIssue.keys) {
      message = `Unknown field(s): ${keysIssue.keys.join(', ')}`
    }
  }

  return {
    field,
    message,
    value: undefined, // Zod doesn't provide the invalid value directly
  }
}

/**
 * Map Zod issues array to ValidationError format.
 */
export function mapZodIssuesToValidationErrors(
  issues: z.ZodIssue[],
  pathPrefix: Array<string | number> = [],
): ValidationError[] {
  return issues.map((issue) => mapZodIssueToValidationError(issue, pathPrefix))
}

function fieldAtPayloadPath(
  fields: Record<string, FormField> | undefined,
  path: readonly PropertyKey[],
): FormField | undefined {
  if (!fields || path.length < 2 || path[0] !== 'fields') return undefined
  let current: FormField | undefined = fields[String(path[1])]
  for (let index = 2; index < path.length; index++) {
    if (!current) return undefined
    const segment = path[index]!
    if (current.type === 'fieldset') {
      current = current.fields[String(segment)]
    } else if (current.type === 'list') {
      if (typeof segment === 'number' || /^\d+$/.test(String(segment))) {
        current = current.item as FormField
      } else {
        return undefined
      }
    } else {
      return undefined
    }
  }
  return current
}

const ADDRESS_MEMBER_WORDS = { region: 'region', postalCode: 'postal code' } as const

/**
 * An error for each address that lacks a region or postal code its country's
 * addresses always have. Which members an address needs depends on its
 * country, so the compiled schema leaves both optional. The error of a
 * sensitive address does not name the country.
 */
export function addressMemberErrors(
  field: FormField,
  value: unknown,
  path: string,
  inherited = false,
): ValidationError[] {
  const sensitive = inherited || isSensitiveField(field)
  if (field.type === 'list')
    return Array.isArray(value)
      ? value.flatMap((item, index) => addressMemberErrors(field.item, item, `${path}.${index}`, sensitive))
      : []
  if (!isRecordValue(value)) return []
  if (field.type === 'fieldset')
    return Object.entries(field.fields).flatMap(([key, child]) =>
      addressMemberErrors(child, value[key], `${path}.${key}`, sensitive),
    )
  if (field.type !== 'address' || typeof value.country !== 'string') return []
  const where = sensitive ? 'its country' : countryCodeOf(value.country)
  return requiredAddressMembers(value.country)
    .filter((member) => value[member] === undefined)
    .map((member) => ({
      field: `${path}.${member}`,
      message: `Missing required field: ${path}.${member}. An address in ${where} needs a ${ADDRESS_MEMBER_WORDS[member]}.`,
    }))
}

const MASKED_PATTERN_MESSAGE =
  'Does not match required pattern (evaluated against the stored value without mask literals)'

/**
 * Validate user-submitted data against a form definition
 *
 * @param form - The form definition (artifact schema)
 * @param data - The data payload to validate
 * @returns Validation result with success status, data, and errors
 */
export function validateFormData<F extends Form>(
  form: F,
  data: Record<string, unknown>,
  options: { locale?: string; mode?: CanonicalizationMode; roles?: readonly string[] } = {},
): ValidationResult<InferFormPayload<F>> {
  const schemaForm = options.mode === 'progressive' ? progressiveForm(form) : form

  // Deep clone data to avoid mutating the original
  // Handle null/undefined gracefully by defaulting to empty object
  let dataCopy = data != null ? deepClone(data) : {}

  if (isRecordValue(dataCopy) && isRecordValue(dataCopy.fields)) {
    const canonical = canonicalizeFieldValues(form.fields, dataCopy.fields, {
      locale: options.locale,
      mode: options.mode ?? 'complete',
      path: 'fields',
    })
    if (!canonical.success) {
      return { success: false, data: null, errors: canonical.issues.map(canonicalizationError) }
    }
    dataCopy = { ...dataCopy, fields: canonical.value }
  }

  const jsonSchema = cachedForDefinition(
    schemaForm,
    'data-json-schema',
    () => compile(schemaForm) as Record<string, unknown>,
  )
  const zodSchema = cachedForDefinition(schemaForm, 'data-schema', () => jsonSchemaToZod(jsonSchema))

  // Validate the data
  const result = zodSchema.safeParse(dataCopy)

  const values = dataCopy.fields
  const addressErrors = isRecordValue(values)
    ? Object.entries(form.fields ?? {}).flatMap(([key, field]) =>
        addressMemberErrors(field, values[key], `fields.${key}`),
      )
    : []

  if (result.success && addressErrors.length === 0) {
    return {
      success: true,
      data: dataCopy as InferFormPayload<F>,
      errors: null,
    }
  }

  const errors = (result.error?.issues ?? []).map((issue) => {
    const error = mapZodIssueToValidationError(issue)
    if (issue.code === 'unrecognized_keys') {
      return {
        ...error,
        message: unknownFieldsAt(
          jsonSchema,
          issue.path as Array<string | number>,
          issue.keys,
          options.roles ?? Object.keys(form.parties ?? {}),
        ),
      }
    }
    if (
      issue.code === 'invalid_format' &&
      (issue as { format?: string }).format === 'regex' &&
      error.message === 'Does not match required pattern'
    ) {
      const field = fieldAtPayloadPath(form.fields, issue.path)
      if (field?.type === 'text' && field.mask !== undefined) {
        return { ...error, message: MASKED_PATTERN_MESSAGE }
      }
    }
    return error
  })

  return {
    success: false,
    data: null,
    errors: [...errors, ...addressErrors],
  }
}
