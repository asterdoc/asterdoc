import type { StandardSchemaV1 } from '@standard-schema/spec'
import type { Form, Document, Checklist, Bundle } from '@asterdoc/types'
import { validateLogic, type LogicValidatableArtifact } from '@/logic'
import { validateInlineTemplates, type TemplateArtifact } from '@/logic/design-time/validation/validate-templates'
import { parse } from '@/serialization/serialization'
import { findLoneSurrogates, LONE_SURROGATE_MESSAGE } from '@/integrity/canonical-json'
import { validatePdfBindingPaths } from './pdf-bindings'
import { validatePlaceDefinitions } from './place-definitions'
import { validateMaskConstraints } from './value-formats'
import { validateDefaults } from './default-values'
import { atPath, withInlineParts } from './inline-parts'
import { validateLayerReferences } from './layer-references'
import { validateFormReferences } from './form-references'
import { validateOwnership } from './ownership'
import {
  validateForm,
  validateDocument,
  validateChecklist,
  validateBundle,
  upgradeForValidation,
  type Validator,
} from './validators'

// Re-export ValidateOptions from centralized types.ts
export type { ValidateOptions } from '@/types'
export type { LayerIssueCode, LayerValidationIssue } from './pdf-layers'
export { LAYER_ISSUE_CODES } from './pdf-layers'

// Import for internal use
import type { ValidateOptions } from '@/types'

type ArtifactKind = 'form' | 'document' | 'checklist' | 'bundle'

const validatorMap: Record<ArtifactKind, Validator<unknown>> = {
  form: validateForm,
  document: validateDocument,
  checklist: validateChecklist,
  bundle: validateBundle,
}

/**
 * Validates an artifact's schema structure. The caller has brought it to the
 * current schema version.
 */
function validateSchema<T = unknown>(artifact: unknown): StandardSchemaV1.Result<T> {
  // Check if artifact has a kind property
  if (typeof artifact !== 'object' || artifact === null || !('kind' in artifact)) {
    return {
      issues: [
        {
          message: 'Artifact must be an object with a "kind" property',
          path: [],
        },
      ],
    }
  }

  const kind = (artifact as { kind: unknown }).kind

  if (typeof kind !== 'string' || !['form', 'document', 'checklist', 'bundle'].includes(kind)) {
    return {
      issues: [
        {
          message: `Invalid artifact kind: ${kind}. Must be one of: form, document, checklist, bundle`,
          path: ['kind'],
        },
      ],
    }
  }

  const result = validatorMap[kind as ArtifactKind](artifact)
  if (result.issues) return { issues: result.issues }
  const unreadable = prototypeKeys(artifact)
  if (unreadable.length > 0) return { issues: unreadable.map((path) => ({ message: PROTOTYPE_KEY_MESSAGE, path })) }
  const lone = findLoneSurrogates(artifact)
  if (lone.length > 0) return { issues: lone.map((path) => ({ message: LONE_SURROGATE_MESSAGE, path })) }
  return { value: artifact as T }
}

const PROTOTYPE_KEY_MESSAGE =
  'The name "__proto__" cannot be used: every object already has it, so what is under it cannot be read'

function prototypeKeys(value: unknown, path: (string | number)[] = []): (string | number)[][] {
  if (Array.isArray(value)) return value.flatMap((item, index) => prototypeKeys(item, [...path, index]))
  if (typeof value !== 'object' || value === null) return []
  return Object.entries(value).flatMap(([key, item]) =>
    key === '__proto__' ? [[...path, key]] : prototypeKeys(item, [...path, key]),
  )
}

/** Artifact kinds that support logic validation */
type LogicKind = 'form' | 'bundle'

/**
 * Checks if an artifact kind supports logic validation
 */
function isLogicValidatable(kind: string): kind is LogicKind {
  return kind === 'form' || kind === 'bundle'
}

/**
 * Validates an artifact's structure and logic expressions.
 * Returns Standard Schema compliant result.
 *
 * An artifact that declares an earlier schema version, on its root or on an
 * inline bundle part, is upgraded in memory first, and the upgraded artifact
 * is validated and returned as `value`; the input is never changed. With
 * `strictSchema`, an earlier version is an issue at `$schema` instead. A
 * version newer than this SDK knows, or one that cannot be upgraded without
 * loss, is always an issue at `$schema`.
 *
 * By default, validates both schema structure and logic expressions. With
 * schema validation, an artifact that passes those checks is also checked
 * for what its layers refer to, as render and seal would find it:
 * - `defaultLayer` names a layer;
 * - `bindingsFrom` names another PDF layer that has bindings of its own;
 * - each signature slot names a declared party role;
 * - a 'flow' slot is not on a PDF or DOCX layer, has type signature or initials, and
 *   is placed by a signing directive in an inline template;
 * - each party whose signature is required has a signature slot on every layer
 *   that declares `signatures`.
 * An inline part of a bundle, at any depth, gets the checks it would get on
 * its own, and its issues carry its path in the bundle. A path or registry
 * part is another file and is not read.
 *
 * Use options to customize validation behavior.
 *
 * @param artifact - The artifact to validate (Form, Document, etc.)
 * @param options - Validation options
 * @returns Standard Schema Result: { value } or { issues }
 *
 * @example
 * ```typescript
 * // Full validation (default)
 * const result = validate(myForm);
 *
 * // Schema only (skip logic validation)
 * const result = validate(myForm, { logic: false });
 *
 * // Logic only (skip schema validation)
 * const result = validate(myForm, { schema: false });
 *
 * // Stop at first error
 * const result = validate(myForm, { collectAllErrors: false });
 *
 * if (result.issues) {
 *   console.error('Validation failed:', result.issues);
 * } else {
 *   console.log('Valid artifact:', result.value);
 * }
 * ```
 */
export function validate<T = unknown>(input: unknown, options: ValidateOptions = {}): StandardSchemaV1.Result<T> {
  const upgraded = upgradeToValidate(input, options)
  if ('issues' in upgraded) return upgraded
  const artifact = upgraded.artifact
  const { schemaFailed, result } = checkDefinitionInternal<T>(artifact, options)
  if (schemaFailed || options.schema === false) return result
  if (options.collectAllErrors === false && result.issues) return result
  const referenceIssues = withInlineParts(artifact).flatMap((part) =>
    hasTemplateLayers(part.artifact) ? atPath(validateLayerReferences(part.artifact), part.path) : [],
  )
  if (referenceIssues.length === 0) return result
  const combined = [...(result.issues ?? []), ...referenceIssues]
  return { issues: options.collectAllErrors === false ? combined.slice(0, 1) : combined }
}

/**
 * Validates only the `$schema` version and Zod schema structure of an artifact,
 * without running logic or cross-reference checks.
 */
export function validateArtifactSchema<T = unknown>(
  input: unknown,
  options: Pick<ValidateOptions, 'strictSchema' | 'collectAllErrors' | 'schema'> = {},
): StandardSchemaV1.Result<T> {
  const upgraded = upgradeToValidate(input, options)
  if ('issues' in upgraded) return upgraded
  if (options.schema === false) return { value: upgraded.artifact as T }
  const schemaResult = validateSchema<T>(upgraded.artifact)
  if (schemaResult.issues && options.collectAllErrors === false) {
    return { issues: schemaResult.issues.slice(0, 1) }
  }
  return schemaResult
}

/**
 * Bring an artifact to the current schema version before it is validated. A
 * version problem is an issue at `$schema`; with schema validation off it is
 * not checked, and the artifact is validated as it is.
 */
function upgradeToValidate(
  input: unknown,
  options: ValidateOptions,
): { artifact: unknown } | { issues: StandardSchemaV1.Issue[] } {
  const upgraded = upgradeForValidation(input, { strictSchema: options.strictSchema })
  if (!('issues' in upgraded)) return upgraded
  if (options.schema === false) return { artifact: input }
  return { issues: options.collectAllErrors === false ? upgraded.issues.slice(0, 1) : upgraded.issues }
}

/**
 * The checks every runtime instance's definition must pass: schema
 * structure, logic expressions, and inline template expressions.
 * `validate()` adds the layer-reference checks, which seal (and render, for
 * `defaultLayer`) enforce again for the layer they use, so a definition with
 * such a problem still fills. The schema version rule is that of `validate()`.
 */
export function validateDefinition<T = unknown>(
  input: unknown,
  options: ValidateOptions = {},
): StandardSchemaV1.Result<T> {
  const upgraded = upgradeToValidate(input, options)
  return 'issues' in upgraded ? upgraded : checkDefinition<T>(upgraded.artifact, options)
}

function checkDefinition<T>(artifact: unknown, options: ValidateOptions): StandardSchemaV1.Result<T> {
  return checkDefinitionInternal<T>(artifact, options).result
}

function checkDefinitionInternal<T>(
  artifact: unknown,
  options: ValidateOptions,
): { schemaFailed: boolean; result: StandardSchemaV1.Result<T> } {
  const { schema: validateSchemaOption = true, logic = true, collectAllErrors = true } = options

  const allIssues: StandardSchemaV1.Issue[] = []

  if (validateSchemaOption) {
    const schemaResult = validateSchema<T>(artifact)
    if (schemaResult.issues) {
      if (!collectAllErrors) {
        return { schemaFailed: true, result: { issues: schemaResult.issues.slice(0, 1) } }
      }
      allIssues.push(...schemaResult.issues)
    }
  }

  if (allIssues.length > 0) {
    return { schemaFailed: true, result: { issues: allIssues } }
  }

  if (logic) {
    if (
      typeof artifact === 'object' &&
      artifact !== null &&
      'kind' in artifact &&
      typeof (artifact as { kind: unknown }).kind === 'string'
    ) {
      const kind = (artifact as { kind: string }).kind
      if (isLogicValidatable(kind)) {
        const logicResult = validateLogic(artifact as LogicValidatableArtifact, { collectAllErrors })
        if (logicResult.issues) {
          if (!collectAllErrors) {
            return { schemaFailed: false, result: { issues: logicResult.issues.slice(0, 1) } }
          }
          allIssues.push(...logicResult.issues)
        }
      }
    }
  }

  for (const part of withInlineParts(artifact)) {
    for (const check of partChecks(part.artifact, { schema: validateSchemaOption, logic })) {
      if (!collectAllErrors && allIssues.length > 0) break
      allIssues.push(...atPath(check(), part.path))
    }
  }
  if (!collectAllErrors && allIssues.length > 0) {
    return { schemaFailed: false, result: { issues: allIssues.slice(0, 1) } }
  }

  if (allIssues.length > 0) {
    return { schemaFailed: false, result: { issues: allIssues } }
  }

  return { schemaFailed: false, result: { value: artifact as T } }
}

function partChecks(
  artifact: unknown,
  { schema, logic }: { schema: boolean; logic: boolean },
): (() => StandardSchemaV1.Issue[])[] {
  if (!hasTemplateLayers(artifact)) return []
  const templates = () => validateInlineTemplates(artifact)
  if (!isFormDefinition(artifact)) return logic ? [templates] : []
  return [
    ...(logic ? [templates] : []),
    ...(schema
      ? [
          () => validatePlaceDefinitions(artifact),
          () => validateDefaults(artifact),
          () => validateFormReferences(artifact),
          () => validateOwnership(artifact),
        ]
      : []),
    ...(logic ? [() => validateMaskConstraints(artifact), () => validatePdfBindingPaths(artifact)] : []),
  ]
}

const TEMPLATE_KINDS = new Set(['form', 'document', 'checklist'])

function isFormDefinition(artifact: unknown): artifact is Form {
  return typeof artifact === 'object' && artifact !== null && (artifact as { kind?: unknown }).kind === 'form'
}

/** Whether an artifact kind has template layers: a form, a document or a checklist. */
export function hasTemplateLayers(artifact: unknown): artifact is TemplateArtifact {
  return (
    typeof artifact === 'object' &&
    artifact !== null &&
    TEMPLATE_KINDS.has(String((artifact as { kind?: unknown }).kind))
  )
}

export const parseArtifact = (content: string): Form | Document | Checklist | Bundle => {
  let parsed: unknown

  try {
    parsed = parse(content)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(`Invalid artifact: ${message}`, { cause: error })
  }

  const result = validate(parsed)
  if (result.issues) {
    const messages = result.issues.map((issue) => {
      const path = issue.path?.length ? ` at ${issue.path.join('.')}` : ''
      return `${issue.message}${path}`
    })
    throw new Error(`Invalid artifact: ${messages.join(', ')}`)
  }

  return result.value as Form | Document | Checklist | Bundle
}
