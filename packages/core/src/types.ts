/**
 * @asterdoc/core - Public Type Definitions
 *
 * This file contains all public interfaces and types for the @asterdoc/core package.
 * Centralizing types here provides:
 * - Easy documentation generation
 * - Better discoverability for developers
 * - Clean separation of types from implementations
 */

import type {
  Form,
  Document,
  Bundle,
  Checklist,
  AsterdocRenderer,
  RendererLayer,
  Formatter,
  FormatterProgressivePolicy,
  FormData,
} from '@asterdoc/types'

import type { PlaceCandidate } from '@asterdoc/format'
import type { RendererRegistry } from './rendering/renderer-registry'
import type { DeepReadonly } from './artifacts/shared/definition-types'

// Re-export RendererLayer for convenience
export type { RendererLayer } from '@asterdoc/types'

// ============================================================================
// VALIDATION TYPES
// ============================================================================

/**
 * Instance template structure containing field values and optional annexes.
 * Used for validating form data payloads.
 */
export interface InstanceTemplate extends Record<string, unknown> {
  fields: Record<string, unknown>
  annexes?: Record<string, unknown>
}

/**
 * Why a fill cannot hold a value, when the cause is who gives the item.
 * `scope`: no owner of the item is a role of the fill or a given role.
 * `absent`: an owner is, and that role may not exist and has no party in the data.
 */
export type OwnershipCause = 'scope' | 'absent'

/**
 * Represents a validation error for a specific field.
 */
export interface ValidationError {
  /** The field path that failed validation (e.g., 'fields.age' or 'annexes.schedule') */
  field: string
  /** Human-readable error message */
  message: string
  /** The invalid value that caused the error */
  value?: unknown
  /**
   * Why the input could not be stored, when it is a structured outcome such
   * as `unknown_country` or `ambiguous_region`.
   */
  code?: string
  /** What to choose from instead: up to five nearest places, or every place an ambiguous input names. */
  candidates?: PlaceCandidate[]
  /** For a value a PDF layer cannot print (`code: 'unprintable'`), the layer. */
  layer?: string
  /** For a value a PDF layer cannot print, the AcroForm field that refuses it. */
  pdfField?: string
  /** For a value that its fill cannot hold because of who gives the item, why. */
  cause?: OwnershipCause
}

/**
 * Successful validation result containing the validated data.
 *
 * @typeParam T - The type of the validated data
 */
export interface ValidationSuccess<T> {
  /** Indicates successful validation */
  success: true
  /** The validated and potentially transformed data */
  data: T
  /** Always null on success */
  errors: null
}

/**
 * Failed validation result containing error details.
 */
export interface ValidationFailure {
  /** Indicates failed validation */
  success: false
  /** Always null on failure */
  data: null
  /** Array of validation errors */
  errors: ValidationError[]
}

/**
 * Result of a validation operation - either success with data or failure with errors.
 *
 * @typeParam T - The type of the validated data on success
 *
 * @example
 * ```typescript
 * const result = form.safeParseData(input)
 * if (result.success) {
 *   console.log(result.data)  // Validated data
 * } else {
 *   console.log(result.errors)  // Array of ValidationError
 * }
 * ```
 */
export type ValidationResult<T> = ValidationSuccess<T> | ValidationFailure

// ============================================================================
// ARTIFACT VALIDATION OPTIONS
// ============================================================================

/**
 * Options for validating artifact definitions.
 */
export interface ValidateOptions {
  /** Whether to validate schema structure. Default: true */
  schema?: boolean
  /** Whether to validate logic expressions. Default: true */
  logic?: boolean
  /** Whether to collect all errors or stop at first. Default: true */
  collectAllErrors?: boolean
  /**
   * Accept only the current schema version. By default an artifact that
   * declares an earlier version is upgraded in memory and validated as
   * upgraded; with `strictSchema` it is reported as an issue at `$schema`.
   */
  strictSchema?: boolean
}

// ============================================================================
// SERIALIZATION OPTIONS
// ============================================================================

/**
 * Supported serialization formats.
 */
export type SerializationFormat = 'json' | 'yaml'

/**
 * Options for serializing artifacts to JSON or YAML.
 */
export interface SerializationOptions {
  /** YAML indentation (default: 2) */
  yamlIndent?: number
  /** Sort object keys alphabetically */
  sortKeys?: boolean
  /** Include the current dated `$schema` address (default: true) */
  includeSchema?: boolean
}

// ============================================================================
// FORM RENDERING OPTIONS
// ============================================================================

/**
 * Options for rendering a form to a specific output format.
 *
 * @typeParam Output - The output type produced by the renderer (e.g., string, Uint8Array)
 *
 * @example
 * ```typescript
 * const output = await form.render({
 *   data: { fields: { name: 'John', age: 30 } },
 *   layer: 'markdown'
 * })
 * ```
 */
export interface RenderOptions<Output = string | Uint8Array> {
  /** Custom renderer override. Supported layer MIME types use the built-in renderer by default. */
  renderer?: AsterdocRenderer<RendererLayer, Output>

  /** Formatter policy applied throughout this artifact render. */
  formatter?: Formatter

  /** Explicit missing/incomplete value policy for progressive previews. */
  progressive?: FormatterProgressivePolicy

  /**
   * Renderers keyed by layer MIME type, consulted when no `renderer` override
   * is given and before the built-in engines. This is how a format core does
   * not ship, such as a React composition, reaches the render call.
   */
  renderers?: RendererRegistry

  /**
   * The values to populate the layer with, in the shape a filled form's render
   * hands its renderer: field values under `fields`, and `parties`, `annexes`
   * and `defs` beside them. Omitted, the layer renders with no values.
   */
  data?: FormData

  /** Key of the layer to use. If not provided, uses defaultLayer or first available. */
  layer?: string

  /**
   * An existing fillable PDF of this form to stamp onto instead of the layer's
   * blank PDF. Supported only when the selected layer has MIME type
   * `application/pdf`.
   */
  basePdf?: Uint8Array

  /**
   * Party role ids whose already-filled AcroForm fields in `basePdf` are left
   * untouched. Requires `basePdf`.
   */
  preserveRoles?: readonly string[]
}

/**
 * Options for rendering a RuntimeForm (data is already attached).
 *
 * This is the same as RenderOptions but without the `data` property,
 * since RuntimeForm already contains the validated data.
 *
 * @typeParam Output - The output type produced by the renderer
 *
 * @example
 * ```typescript
 * const filled = form.fill({ name: 'John', age: 30 })
 *
 * // No data or renderer needed - the form already contains the validated data,
 * // and supported layer MIME types use the built-in renderer.
 * const output = await filled.render({ layer: 'html' })
 * ```
 */
export interface RuntimeFormRenderOptions<Output = string | Uint8Array> {
  /** Custom renderer override. Supported layer MIME types use the built-in renderer by default. */
  renderer?: AsterdocRenderer<RendererLayer, Output>

  /** Formatter policy applied throughout this artifact render. */
  formatter?: Formatter

  /** Explicit missing/incomplete value policy for progressive previews. */
  progressive?: FormatterProgressivePolicy

  /**
   * Renderers keyed by layer MIME type, consulted when no `renderer` override
   * is given and before the built-in engines. This is how a format core does
   * not ship, such as a React composition, reaches the render call.
   */
  renderers?: RendererRegistry

  /** Key of the layer to use. If not provided, uses defaultLayer or first available. */
  layer?: string

  /**
   * `'complete'` refuses to render unless the form passes the check `seal()`
   * makes: no value is missing or invalid and every error-severity rule
   * passes. Warnings never block. Omitted, the form renders as it is.
   *
   * @throws {FormValidationError} when a value is missing or invalid.
   * @throws {FormRuleViolationError} when an error-severity rule fails.
   */
  require?: 'complete'

  /**
   * An existing fillable PDF of this form to stamp onto instead of the layer's
   * blank PDF. Supported only when the selected layer has MIME type
   * `application/pdf`.
   */
  basePdf?: Uint8Array

  /**
   * Party role ids whose already-filled AcroForm fields in `basePdf` are left
   * untouched. Requires `basePdf`.
   */
  preserveRoles?: readonly string[]
}

/**
 * Options for rendering a RuntimeChecklist.
 *
 * The renderer is optional. Without one, the layer renders through the renderer
 * registered for its MIME type, or the built-in engine for that type, which
 * evaluates the template's expressions, such as {{items.reviewed}}.
 *
 * @typeParam Output - The output type produced by the renderer
 *
 * @example
 * ```typescript
 * const filled = checklist.fill({ reviewed: true, approved: false })
 *
 * // The built-in engine for the layer's MIME type evaluates {{items.x}}
 * const output = await filled.render({ layer: 'markdown' })
 *
 * // Or pass a renderer explicitly
 * const custom = await filled.render({ renderer: textRenderer(), layer: 'markdown' })
 * ```
 */
export interface RuntimeChecklistRenderOptions<Output = unknown> {
  /** Custom renderer override. Supported layer MIME types use the built-in renderer by default. */
  renderer?: AsterdocRenderer<RendererLayer, Output>

  /** Formatter policy applied throughout this artifact render. */
  formatter?: Formatter

  /** Explicit missing/incomplete value policy for progressive previews. */
  progressive?: FormatterProgressivePolicy

  /**
   * Renderers keyed by layer MIME type, consulted after an explicit `renderer`
   * and before the built-in engines.
   */
  renderers?: RendererRegistry

  /** Key of the layer to use. If not provided, uses defaultLayer or first available. */
  layer?: string
}

// ============================================================================
// ARTIFACT INPUT TYPES
// ============================================================================

/**
 * Input type for creating a Form instance.
 * The `kind` property is optional and defaults to 'form'.
 *
 * @example
 * ```typescript
 * const form = await a.form.load({
 *   name: 'my-form',
 *   version: '1.0.0',
 *   fields: { name: { type: 'text' } }
 * })
 * ```
 */
export type FormInput = Omit<Form, 'kind'> & { kind?: 'form' }

/**
 * Input type for creating a Document instance.
 * The `kind` property is optional and defaults to 'document'.
 *
 * @example
 * ```typescript
 * const doc = a.document({
 *   name: 'my-document',
 *   version: '1.0.0',
 *   layers: { markdown: { kind: 'inline', mimeType: 'text/markdown', text: '# Hello' } }
 * })
 * ```
 */
export type DocumentInput = Omit<Document, 'kind'> & { kind?: 'document' }

/**
 * Input type for creating a Bundle instance.
 * The `kind` property is optional and defaults to 'bundle'.
 *
 * @example
 * ```typescript
 * const bundle = a.bundle({
 *   name: 'my-bundle',
 *   version: '1.0.0',
 *   contents: [{ ref: './form.yaml' }]
 * })
 * ```
 */
export type BundleInput = DeepReadonly<Omit<Bundle, 'kind'>> & { readonly kind?: 'bundle' }

/**
 * Input type for creating a Checklist instance.
 * The `kind` property is optional and defaults to 'checklist'.
 *
 * @example
 * ```typescript
 * const checklist = a.checklist({
 *   name: 'my-checklist',
 *   version: '1.0.0',
 *   items: [{ id: 'item-1', label: 'First item' }]
 * })
 * ```
 */
export type ChecklistInput = DeepReadonly<Omit<Checklist, 'kind'>> & { readonly kind?: 'checklist' }
