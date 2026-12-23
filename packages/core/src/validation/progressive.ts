import { fieldOwnershipRefusals } from '@/fill-state/ownership-refusals'
import type { FillScope } from './ownership'
import { isSensitiveField } from '@/logic/shared/sensitive-values'
import type { Attachment, Checklist, ChecklistItem, Form, FormField, FormParty, RuntimeParty } from '@asterdoc/types'
import type { ValidationError } from '@/types'
import type { z } from 'zod'
import { compile } from '@/inference'
import { cachedForDefinition, frozenForDefinition } from '@/utils/definition-cache'
import { ownValue } from '@/utils/own-value'
import {
  canonicalizationError,
  canonicalizeAddressMember,
  canonicalizeFieldValue,
  canonicalizeFieldValues,
  progressiveForm,
  type CanonicalizeResult,
} from './canonicalize'
import { unknownFieldsMessage } from './unknown-fields'
import type { MaskInputForm } from '@asterdoc/format'
import { addressMemberErrors, jsonSchemaToZod, mapZodIssueToValidationError } from './data'
import { validatePartyForRole, validatePartyId } from './party'

type JsonSchemaObject = Record<string, unknown>

export type ProgressiveValidationResult<T> =
  { success: true; value: T; errors: null } | { success: false; value: null; errors: ValidationError[] }

export interface FieldInputValidationInput {
  fieldPath: string | string[]
  value: unknown
  /** The input locale: country names in it are accepted besides English names. */
  locale?: string
  /**
   * For a member of a `codes: true` address (`home.region`): the address it
   * is written into, whose country a region is read in.
   */
  owner?: unknown
  /**
   * How a partial masked value is written: `canonical` (the default) or
   * `formatted`, as an editor that shows the mask's literals writes it.
   */
  input?: MaskInputForm
}

/** Options for validating a fields patch. */
export interface FieldsPatchValidationOptions {
  /** The input locale: country names in it are accepted besides English names. */
  locale?: string
  /**
   * The field values stored before the patch. A patch to a `codes: true`
   * address is canonicalized merged over the stored address.
   */
  current?: Record<string, unknown>
}

export interface PartyInputValidationInput {
  roleId: string
  index?: number
  value: unknown
}

export interface AnnexInputValidationInput {
  annexId: string
  value: unknown
}

export interface ChecklistItemInputValidationInput {
  itemId: string
  value: unknown
}

export interface NormalizedPartyInput {
  roleId: string
  index: number
  party: RuntimeParty
}

function success<T>(value: T): ProgressiveValidationResult<T> {
  return {
    success: true,
    value,
    errors: null,
  }
}

function failure<T>(errors: ValidationError[]): ProgressiveValidationResult<T> {
  return {
    success: false,
    value: null,
    errors,
  }
}

function createValidationError(field: string, message: string): ValidationError {
  return {
    field,
    message,
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function toFieldPathSegments(fieldPath: string | string[]): string[] {
  if (Array.isArray(fieldPath)) {
    return fieldPath.map((segment) => segment.trim()).filter((segment) => segment.length > 0)
  }

  return fieldPath
    .replace(/\[(\d+)\]/g, '.$1')
    .split('.')
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0)
}

function compiledSchema(form: Form): JsonSchemaObject {
  return frozenForDefinition(form, 'compiled-schema', () => compile(form) as JsonSchemaObject)
}

function zodSchemaFor(form: Form, schema: JsonSchemaObject): z.ZodType {
  const schemas = cachedForDefinition(form, 'zod-schemas', () => new WeakMap<JsonSchemaObject, z.ZodType>())
  const known = schemas.get(schema)
  if (known !== undefined) return known
  const built = jsonSchemaToZod(schema)
  schemas.set(schema, built)
  return built
}

function getFormFieldsSchema(form: Form): JsonSchemaObject | null {
  const schema = compiledSchema(form)
  const properties = isRecord(schema.properties) ? (schema.properties as Record<string, unknown>) : null
  if (!properties) return null
  const fieldsSchema = properties.fields
  return isRecord(fieldsSchema) ? fieldsSchema : null
}

type FieldTarget = (
  | { field: FormField; member?: undefined }
  | { field: FormField & { type: 'address' }; member: 'country' | 'region' | 'postalCode' }
) & { sensitive: boolean }

function getFieldAtPath(fields: Record<string, FormField> | undefined, path: string[]): FieldTarget | undefined {
  let field: FormField | undefined
  let children = fields
  let above = false
  for (const [index, segment] of path.entries()) {
    if (field?.type === 'list' && /^\d+$/.test(segment)) {
      above ||= isSensitiveField(field)
      field = field.item
      children = field.type === 'fieldset' ? field.fields : undefined
      continue
    }
    if (
      field?.type === 'address' &&
      index === path.length - 1 &&
      (segment === 'country' || segment === 'region' || segment === 'postalCode')
    ) {
      return { field, member: segment, sensitive: above || isSensitiveField(field) }
    }
    if (field) above ||= isSensitiveField(field)
    field = children && Object.hasOwn(children, segment) ? children[segment] : undefined
    if (!field) return undefined
    children = field.type === 'fieldset' ? field.fields : undefined
  }
  return field ? { field, sensitive: above } : undefined
}

function canonicalTarget(
  target: FieldTarget | undefined,
  input: FieldInputValidationInput,
  path: string,
): CanonicalizeResult {
  if (!target) return { success: true, value: input.value }
  if (target.member === undefined)
    return canonicalizeFieldValue(target.field, input.value, {
      locale: input.locale,
      mode: 'progressive',
      input: input.input,
      path,
      sensitive: target.sensitive,
    })
  if (target.member === 'postalCode')
    return { success: true, value: typeof input.value === 'string' ? input.value.toUpperCase() : input.value }
  if (target.field.codes !== true) return { success: true, value: input.value }
  return canonicalizeAddressMember(target.member, input.value, {
    locale: input.locale,
    mode: 'progressive',
    path,
    owner: input.owner,
    sensitive: target.sensitive,
  })
}

function getSchemaAtPath(rootSchema: JsonSchemaObject, path: string[]): JsonSchemaObject | null {
  let currentSchema: JsonSchemaObject = rootSchema

  for (const segment of path) {
    if (currentSchema.type === 'array' && /^\d+$/.test(segment)) {
      const items = currentSchema.items
      if (!isRecord(items)) return null
      currentSchema = items
      continue
    }
    const properties = isRecord(currentSchema.properties) ? (currentSchema.properties as Record<string, unknown>) : null
    if (!properties) {
      return null
    }

    const nextSchema = Object.hasOwn(properties, segment) ? properties[segment] : undefined
    if (!isRecord(nextSchema)) {
      return null
    }
    currentSchema = nextSchema
  }

  return currentSchema
}

function makeSchemaOptionalRecursively(schema: JsonSchemaObject): JsonSchemaObject {
  const nextSchema: JsonSchemaObject = { ...schema }

  if ('required' in nextSchema) {
    delete nextSchema.required
  }

  if (isRecord(nextSchema.properties)) {
    nextSchema.properties = Object.fromEntries(
      Object.entries(nextSchema.properties).map(([key, value]) => {
        if (!isRecord(value)) {
          return [key, value]
        }
        return [key, makeSchemaOptionalRecursively(value)]
      }),
    )
  }

  if (isRecord(nextSchema.items)) {
    nextSchema.items = makeSchemaOptionalRecursively(nextSchema.items)
  }

  if (Array.isArray(nextSchema.anyOf)) {
    nextSchema.anyOf = nextSchema.anyOf.map((value) => (isRecord(value) ? makeSchemaOptionalRecursively(value) : value))
  }

  if (Array.isArray(nextSchema.oneOf)) {
    nextSchema.oneOf = nextSchema.oneOf.map((value) => (isRecord(value) ? makeSchemaOptionalRecursively(value) : value))
  }

  return nextSchema
}

function collectUnknownKeysForObjectSchema(
  schema: JsonSchemaObject,
  value: unknown,
  roles: readonly string[],
  pathPrefix: string[] = [],
): ValidationError[] {
  if (schema.type === 'array' && Array.isArray(value) && isRecord(schema.items)) {
    return value.flatMap((item, index) =>
      collectUnknownKeysForObjectSchema(schema.items as JsonSchemaObject, item, roles, [...pathPrefix, String(index)]),
    )
  }
  if (!isRecord(value)) return []
  if (schema.type !== 'object') return []

  const properties = isRecord(schema.properties) ? (schema.properties as Record<string, unknown>) : null
  if (!properties) return []

  const errors: ValidationError[] = []
  for (const [key, nestedValue] of Object.entries(value)) {
    const nestedSchema = Object.hasOwn(properties, key) ? properties[key] : undefined
    if (!isRecord(nestedSchema)) {
      const fieldPath = ['fields', ...pathPrefix].join('.')
      errors.push(createValidationError(fieldPath, unknownFieldsMessage([key], schema, pathPrefix.length === 0, roles)))
      continue
    }
    errors.push(...collectUnknownKeysForObjectSchema(nestedSchema, nestedValue, roles, [...pathPrefix, key]))
  }

  return errors
}

function getPartyDefinition(form: Form, roleId: string): FormParty | null {
  return ownValue(form.parties, roleId) ?? null
}

function normalizePartyInput(
  roleId: string,
  index: number,
  value: unknown,
  formParty: FormParty,
): ProgressiveValidationResult<RuntimeParty> {
  const fieldPath = `parties.${roleId}[${index}]`

  if (!Number.isInteger(index) || index < 0) {
    return failure([
      createValidationError(fieldPath, `Invalid party index "${index}". Index must be a non-negative integer.`),
    ])
  }

  if (!isRecord(value)) {
    return failure([createValidationError(fieldPath, 'Party value must be an object.')])
  }

  const expectedPartyId = `${roleId}-${index}`
  const currentPartyId = value.id

  if (currentPartyId !== undefined && typeof currentPartyId !== 'string') {
    return failure([createValidationError(`${fieldPath}.id`, 'Party id must be a string when provided.')])
  }

  if (typeof currentPartyId === 'string' && currentPartyId !== expectedPartyId) {
    return failure([
      createValidationError(
        `${fieldPath}.id`,
        `Party ID "${currentPartyId}" does not match expected "${expectedPartyId}".`,
      ),
    ])
  }

  const idValidation = validatePartyId(expectedPartyId, roleId)
  if (!idValidation.success) {
    return failure(idValidation.errors.map((message) => createValidationError(`${fieldPath}.id`, message)))
  }

  const normalizedParty = { ...value, id: expectedPartyId }
  const partyValidation = validatePartyForRole(normalizedParty, formParty)
  if (!partyValidation.success) {
    return failure([
      createValidationError(fieldPath, partyValidation.error || `Invalid party data for role "${roleId}".`),
    ])
  }

  return success(normalizedParty as RuntimeParty)
}

function getChecklistItemDefinitions(checklist: Checklist): Map<string, ChecklistItem> {
  const map = new Map<string, ChecklistItem>()
  for (const item of checklist.items ?? []) {
    map.set(item.id, item)
  }
  return map
}

export function validateChecklistItemValue(
  itemId: string,
  value: unknown,
  itemDef: ChecklistItem,
): ProgressiveValidationResult<boolean | string> {
  const status = itemDef.status ?? { kind: 'boolean' as const }
  const fieldPath = `items.${itemId}`

  if (status.kind === 'boolean') {
    if (typeof value !== 'boolean') {
      return failure([
        createValidationError(fieldPath, `Invalid value for item "${itemId}": expected boolean, got ${typeof value}.`),
      ])
    }
    return success(value)
  }

  if (status.kind === 'enum') {
    if (typeof value !== 'string') {
      return failure([
        createValidationError(fieldPath, `Invalid value for item "${itemId}": expected string, got ${typeof value}.`),
      ])
    }
    const validValues = status.options.map((option) => option.value)
    if (!validValues.includes(value)) {
      return failure([
        createValidationError(
          fieldPath,
          `Invalid value for item "${itemId}": "${value}" is not in [${validValues.join(', ')}].`,
        ),
      ])
    }
    return success(value)
  }

  return failure([createValidationError(fieldPath, `Unsupported item status kind for "${itemId}".`)])
}

/**
 * Validate a single form field input at `fields.<path>`.
 */
export function validateFieldInput(
  form: Form,
  input: FieldInputValidationInput,
  scope?: FillScope,
): ProgressiveValidationResult<unknown> {
  const fieldPathSegments = toFieldPathSegments(input.fieldPath)
  if (fieldPathSegments.length === 0) {
    return failure([createValidationError('fields', 'fieldPath is required.')])
  }

  const fieldsSchema = getFormFieldsSchema(progressiveForm(form))
  if (!fieldsSchema) {
    return failure([createValidationError('fields', 'Form has no fields schema to validate against.')])
  }

  const targetSchema = getSchemaAtPath(fieldsSchema, fieldPathSegments)
  if (!targetSchema) {
    return failure([
      createValidationError(
        `fields.${fieldPathSegments.join('.')}`,
        `Unknown field path "${fieldPathSegments.join('.')}".`,
      ),
    ])
  }

  const target = getFieldAtPath(form.fields, fieldPathSegments)
  const canonical = canonicalTarget(target, input, ['fields', ...fieldPathSegments].join('.'))
  if (!canonical.success) return failure(canonical.issues.map(canonicalizationError))

  const parsed = zodSchemaFor(form, targetSchema).safeParse(canonical.value)
  if (parsed.success) {
    if (target && target.member === undefined) {
      const missing = addressMemberErrors(
        target.field,
        parsed.data,
        ['fields', ...fieldPathSegments].join('.'),
        target.sensitive,
      )
      if (missing.length > 0) return failure(missing)
    }
    if (scope && target) {
      const key = fieldPathSegments.join('.').replace(/\.(\d+)(?=\.|$)/g, '[$1]')
      const errors = fieldOwnershipRefusals(scope, target.field, parsed.data, key).map(({ key, verdict }) => ({
        field: `fields.${key}`,
        message: verdict.reason,
        cause: verdict.cause,
      }))
      if (errors.length > 0) return failure(errors)
    }
    return success(parsed.data)
  }

  return failure(
    parsed.error.issues.map((issue) => mapZodIssueToValidationError(issue, ['fields', ...fieldPathSegments])),
  )
}

/**
 * Validate a partial fields patch object without requiring unrelated fields.
 */
export function validateFieldsPatch(
  form: Form,
  fields: unknown,
  options: FieldsPatchValidationOptions = {},
): ProgressiveValidationResult<Record<string, unknown>> {
  const fieldsSchema = getFormFieldsSchema(progressiveForm(form))
  if (!fieldsSchema) {
    return failure([createValidationError('fields', 'Form has no fields schema to validate against.')])
  }

  const unknownFieldErrors = collectUnknownKeysForObjectSchema(fieldsSchema, fields, Object.keys(form.parties ?? {}))
  if (unknownFieldErrors.length > 0) {
    return failure(unknownFieldErrors)
  }

  const canonical = canonicalizeFieldValues(form.fields, fields, {
    locale: options.locale,
    mode: 'progressive',
    path: 'fields',
    current: options.current,
  })
  if (!canonical.success) return failure(canonical.issues.map(canonicalizationError))

  const partialSchema = frozenForDefinition(form, 'fields-patch-schema', () =>
    makeSchemaOptionalRecursively(fieldsSchema),
  )
  const parsed = zodSchemaFor(form, partialSchema).safeParse(canonical.value)
  if (parsed.success) {
    return success(parsed.data as Record<string, unknown>)
  }

  return failure(parsed.error.issues.map((issue) => mapZodIssueToValidationError(issue, ['fields'])))
}

/**
 * Validate a single party input for a role/index and normalize party id.
 */
export function validatePartyInput(
  form: Form,
  input: PartyInputValidationInput,
): ProgressiveValidationResult<NormalizedPartyInput> {
  const roleId = input.roleId.trim()
  if (roleId.length === 0) {
    return failure([createValidationError('parties', 'roleId is required.')])
  }

  const formParty = getPartyDefinition(form, roleId)
  if (!formParty) {
    return failure([createValidationError(`parties.${roleId}`, `Unknown party role "${roleId}".`)])
  }

  const index = input.index ?? 0
  const max = formParty.max ?? 1
  if (max <= 1 && index !== 0) {
    return failure([
      createValidationError(
        `parties.${roleId}[${index}]`,
        `Role "${roleId}" accepts a single party; only index 0 is valid.`,
      ),
    ])
  }
  if (max > 1 && index >= max) {
    return failure([
      createValidationError(
        `parties.${roleId}[${index}]`,
        `Role "${roleId}" allows at most ${max} parties. Highest valid index is ${max - 1}.`,
      ),
    ])
  }

  const normalized = normalizePartyInput(roleId, index, input.value, formParty)
  if (!normalized.success) {
    return normalized
  }

  return success({
    roleId,
    index,
    party: normalized.value,
  })
}

/**
 * Validate a partial parties patch object without requiring unrelated roles.
 */
export function validatePartiesPatch(
  form: Form,
  parties: unknown,
): ProgressiveValidationResult<Record<string, RuntimeParty | RuntimeParty[]>> {
  if (!isRecord(parties)) {
    return failure([createValidationError('parties', 'Parties patch must be an object.')])
  }

  const normalizedParties: Record<string, RuntimeParty | RuntimeParty[]> = {}
  const errors: ValidationError[] = []

  for (const [roleId, partyValue] of Object.entries(parties)) {
    const formParty = ownValue(form.parties, roleId)
    if (!formParty) {
      errors.push(createValidationError(`parties.${roleId}`, `Unknown party role "${roleId}".`))
      continue
    }

    const max = formParty.max ?? 1
    if (max > 1) {
      if (!Array.isArray(partyValue)) {
        errors.push(
          createValidationError(`parties.${roleId}`, `Role "${roleId}" expects an array of parties (max=${max}).`),
        )
        continue
      }
      if (partyValue.length > max) {
        errors.push(
          createValidationError(
            `parties.${roleId}`,
            `Role "${roleId}" allows at most ${max} parties, but received ${partyValue.length}.`,
          ),
        )
        continue
      }

      const normalizedRoleParties: RuntimeParty[] = []
      for (const [index, singleParty] of partyValue.entries()) {
        const normalized = normalizePartyInput(roleId, index, singleParty, formParty)
        if (!normalized.success) {
          errors.push(...normalized.errors)
          continue
        }
        normalizedRoleParties.push(normalized.value)
      }
      if (normalizedRoleParties.length === partyValue.length) {
        normalizedParties[roleId] = normalizedRoleParties
      }
      continue
    }

    if (Array.isArray(partyValue)) {
      errors.push(
        createValidationError(`parties.${roleId}`, `Role "${roleId}" takes one party object, not an array (max=1).`),
      )
      continue
    }

    const normalized = normalizePartyInput(roleId, 0, partyValue, formParty)
    if (!normalized.success) {
      errors.push(...normalized.errors)
      continue
    }
    normalizedParties[roleId] = normalized.value
  }

  if (errors.length > 0) {
    return failure(errors)
  }

  return success(normalizedParties)
}

/**
 * Validate a single annex input key/value. The value must be an Attachment.
 */
export function validateAnnexInput(
  form: Form,
  input: AnnexInputValidationInput,
): ProgressiveValidationResult<Attachment> {
  const annexId = input.annexId.trim()
  if (annexId.length === 0) {
    return failure([createValidationError('annexes', 'annexId is required.')])
  }

  const annexSchema = getAnnexSchema(getFormAnnexesSchema(form), annexId)
  if (!annexSchema) {
    return failure([createValidationError(`annexes.${annexId}`, `Unknown annex "${annexId}".`)])
  }

  return validateAttachment(form, annexId, annexSchema, input.value)
}

/**
 * Validate a partial annexes patch object. Each value must be an Attachment.
 */
export function validateAnnexesPatch(
  form: Form,
  annexes: unknown,
): ProgressiveValidationResult<Record<string, Attachment>> {
  if (!isRecord(annexes)) {
    return failure([createValidationError('annexes', 'Annexes patch must be an object.')])
  }

  const annexesSchema = getFormAnnexesSchema(form)
  const errors: ValidationError[] = []

  const validated: Record<string, Attachment> = {}

  for (const [annexId, value] of Object.entries(annexes)) {
    const annexSchema = getAnnexSchema(annexesSchema, annexId)
    if (!annexSchema) {
      errors.push(createValidationError(`annexes.${annexId}`, `Unknown annex "${annexId}".`))
      continue
    }
    // An undefined entry leaves the slot as it is, the same as an absent key.
    if (value === undefined) continue
    const attachment = validateAttachment(form, annexId, annexSchema, value)
    if (!attachment.success) {
      errors.push(...attachment.errors)
      continue
    }
    validated[annexId] = attachment.value
  }

  if (errors.length > 0) {
    return failure(errors)
  }

  return success(validated)
}

/**
 * The compiled annexes schema of the full payload schema. It is the one source
 * of which annex ids a form accepts (declared, or any when the form allows
 * additional annexes) and of the Attachment shape each value must have.
 */
function getFormAnnexesSchema(form: Form): JsonSchemaObject {
  const annexesSchema = compiledSchema(form).properties
  if (!isRecord(annexesSchema) || !isRecord(annexesSchema.annexes)) {
    throw new Error('Compiled form schema has no annexes schema.')
  }
  return annexesSchema.annexes
}

/**
 * The schema for one annex id, or null when the form does not accept that id.
 */
function getAnnexSchema(annexesSchema: JsonSchemaObject, annexId: string): JsonSchemaObject | null {
  const declared = isRecord(annexesSchema.properties) ? annexesSchema.properties : {}
  if (Object.hasOwn(declared, annexId) && isRecord(declared[annexId])) return declared[annexId]
  return isRecord(annexesSchema.additionalProperties) ? annexesSchema.additionalProperties : null
}

/**
 * Check one annex value against its Attachment schema, reporting issues
 * under `annexes.<annexId>`.
 */
function validateAttachment(
  form: Form,
  annexId: string,
  schema: JsonSchemaObject,
  value: unknown,
): ProgressiveValidationResult<Attachment> {
  const parsed = zodSchemaFor(form, schema).safeParse(value)
  if (parsed.success) {
    return success(parsed.data as Attachment)
  }
  return failure(parsed.error.issues.map((issue) => mapZodIssueToValidationError(issue, ['annexes', annexId])))
}

/**
 * Validate a single checklist item input.
 */
export function validateChecklistItemInput(
  checklist: Checklist,
  input: ChecklistItemInputValidationInput,
): ProgressiveValidationResult<boolean | string> {
  const itemId = input.itemId.trim()
  if (itemId.length === 0) {
    return failure([createValidationError('items', 'itemId is required.')])
  }

  const itemDefinitions = getChecklistItemDefinitions(checklist)
  const itemDef = itemDefinitions.get(itemId)
  if (!itemDef) {
    const validItemIds = Array.from(itemDefinitions.keys())
    return failure([
      createValidationError(
        `items.${itemId}`,
        `Unknown item "${itemId}". Valid item IDs are: [${validItemIds.join(', ')}].`,
      ),
    ])
  }

  return validateChecklistItemValue(itemId, input.value, itemDef)
}

/**
 * Validate a partial checklist items patch object.
 */
export function validateChecklistItemsPatch(
  checklist: Checklist,
  items: unknown,
): ProgressiveValidationResult<Record<string, boolean | string>> {
  if (!isRecord(items)) {
    return failure([createValidationError('items', 'Items patch must be an object.')])
  }

  const itemDefinitions = getChecklistItemDefinitions(checklist)
  const normalizedItems: Record<string, boolean | string> = {}
  const errors: ValidationError[] = []

  for (const [itemId, value] of Object.entries(items)) {
    const itemDef = itemDefinitions.get(itemId)
    if (!itemDef) {
      const validItemIds = Array.from(itemDefinitions.keys())
      errors.push(
        createValidationError(
          `items.${itemId}`,
          `Unknown item "${itemId}". Valid item IDs are: [${validItemIds.join(', ')}].`,
        ),
      )
      continue
    }

    const validation = validateChecklistItemValue(itemId, value, itemDef)
    if (!validation.success) {
      errors.push(...validation.errors)
      continue
    }
    normalizedItems[itemId] = validation.value
  }

  if (errors.length > 0) {
    return failure(errors)
  }

  return success(normalizedItems)
}
