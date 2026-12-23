/**
 * Form Artifact - Closure-based implementation
 *
 * FormInstance, DraftForm, SignableForm, and ExecutedForm, in a single file
 * using closures and composition.
 */

import type {
  Attachment,
  Bindings,
  Form,
  FormField,
  FieldsetField,
  ListField,
  FormAnnex,
  FormParty,
  FilledBy,
  Layer,
  LayerFormat,
  Metadata,
  Party,
  RuntimeParty,
  Signer,
  PartySignatory,
  SignatureCapture,
  WitnessParty,
  Attestation,
  AdoptedSignature,
  SigningField,
  SealAdapter,
  SealLocator,
  SealingRequest,
  DefinitionIntegrity,
  SealIntegrity,
  SignatureSlot,
  DefsSection,
  RulesSection,
  FormTestCase,
  Expression,
  ContentRef,
  Resolver,
  AsterdocRenderer,
  Formatter,
  FormData,
  RuntimeFormJSON,
  ArtifactEdition,
  RendererExpressions,
} from '@asterdoc/types'
import { createLayerRenderer, parseBindings, pathSegments, resolveLayerBindings } from '@asterdoc/render'
import {
  fillLayer,
  fitWarnings,
  layerCapacities,
  loadEachLayerPrint,
  loadFormPrint,
  printErrors,
  RenderRefusedError,
  type FormPrint,
} from './print'
import type { SchemaVersion } from '@asterdoc/schemas'
import {
  migratedFromOf,
  originFor,
  restoreDefinition,
  storedDefinition,
  type DefinitionOrigin,
} from '@/artifacts/shared/definition-origin'
import { digestOf } from '@/integrity/digest'
import { contentHashOf, sealIntegrity, uncoveredByLayer } from '@/integrity/seal-integrity'
import { recordHashOf, type SealedRecord } from '@/integrity/seal-record'
import { flattenPdf, locate as locatePlacements } from '@asterdoc/render/pdf'
import { extractPdfData, selectPdfExtractionLayer } from '@asterdoc/render/pdf'
import type { PdfExtraction } from '@asterdoc/render/pdf'
import { SealConfigError, buildSlotPlan, hasSignatureSlots } from './seal-slots'
import { partySignerIds } from '@/primitives/party'
import type { PlacementProvenance, SealPreparation } from './seal-slots'
import {
  attestationProblem,
  captureProblem,
  partiesOfRole,
  reportedMapProblems,
  signatoriesOfUnchangedParties,
  signatoryProblem,
  signerProblem,
  witnessIdOf,
  witnessProblem,
  type SigningState,
} from './signing-records'
import { ownValue } from '@/utils/own-value'
import { readSavedForm } from './saved-form'
import {
  parseForm,
  readForm,
  parseFormField,
  parseFormAnnex,
  parseFormParty,
  parseLayer,
} from '@/validation/artifact-parsers'
import {
  validateFormData,
  validatePartiesForRole,
  validateFieldInput as validateProgressiveFieldInput,
  validateFieldsPatch as validateProgressiveFieldsPatch,
  validatePartyInput as validateProgressivePartyInput,
  validatePartiesPatch as validateProgressivePartiesPatch,
  validateAnnexInput as validateProgressiveAnnexInput,
  validateAnnexesPatch as validateProgressiveAnnexesPatch,
  type ValidationResult,
  type ValidationError,
  type ProgressiveValidationResult,
  type FieldInputValidationInput,
  type PartyInputValidationInput,
  type AnnexInputValidationInput,
  type NormalizedPartyInput,
} from '@/validation'
import { evaluatePartyRequiredness } from '@/validation/party'
import { formWithRulesInScope, rulesNotChecked } from '@/validation/ownership'
import { runFormTests, type FormTestReport } from './form-tests'
import { formSensitivity } from '@/logic/shared/sensitive-values'
import { TemplateError } from '@asterdoc/render/text'
import { toYAML } from '@/serialization/serialization'
import { deepClone, deepReadonlyClone } from '@/utils/clone'
import { derivedDefinition } from '@/utils/definition-cache'
import {
  assertValidArtifactDefinition,
  adoptRuntimeDefinition,
  snapshotArtifactDefinition,
  withArtifactMethods,
  type ArtifactMethods,
} from '../shared/artifact-methods'
import {
  layer as layerBuilder,
  type FileLayerBuilderType,
  type InlineLayerBuilderType,
} from '@/artifacts/builders/layer'
import { type Buildable, resolveBuildable } from '@/artifacts/shared/buildable'
import type {
  FieldsToDataType,
  InferFormPayload as InferredFormPayload,
  ProgressiveFormPayload as InferredProgressiveFormPayload,
} from '@/inference'
import type {
  FormRuntimeState,
  FieldRuntimeState,
  AnnexRuntimeState,
  FormRulesValidationResult,
  RuleEvaluationOptions,
} from '@/logic'
import { buildFormContext, evaluateFormDefs, evaluateFormRules } from '@/logic'
import { buildTemplateExpressionContext } from '@/logic/runtime/evaluation/context-builder'
import { signingStateOf } from '@/logic/runtime/evaluation/signing-state'
import type { RuntimeFormRenderOptions, RenderOptions, RendererLayer } from '@/types'
import { assertFileTemplateReads } from '../shared/file-template'
import { buildRendererLayer, refuseRenderOptions, refuseRequire, selectLayerRenderer } from '../shared/render-layer'
import type { ArtifactInstanceOptions } from '../shared/render-layer'
import type { RendererRegistry } from '@/rendering/renderer-registry'
import {
  createSealPass,
  flowTextSignatureOptions,
  resolveFlowPlacements,
  sealDrawing,
  selectSealRenderer,
  signingMarkersFor,
  type SealRenderer,
} from './seal-renderer'
import type {
  FillOptions,
  FillTargetOptions,
  FillTarget,
  FillState,
  FillBatch,
  FillBatchProblem,
} from '@/fill-state/types'
import {
  computeFillState,
  getAvailableFillTargets,
  getNextFillTarget,
  notApplicableProblems,
} from '@/fill-state/engine'
import { withValuesUnderNo } from '@/fill-state/under-no'
import { unprintedNameProblems } from '@/fill-state/printed-names'
import { unprintedPartProblems } from '@/fill-state/printed-parts'
import { fillBatch } from '@/fill-state/batch'
import { fillBoxes, withFillBoxes } from '@/fill-state/boxes'
import { dataFillScope, ownershipRefusals } from '@/fill-state/ownership-refusals'
import { defReads, fillScope, formOwnership, type FormOwnership } from '@/validation/ownership'
import { evaluateFormContext } from '@/logic/runtime/evaluation/context-builder'
import { effectiveFieldValues, emptyKeys, givenFieldValues, withEmpties, withoutEmpties } from './effective-values'
import { captureRuntimeContext, type RuntimeContext } from '../shared/runtime-context'

// ============================================================================
// Type Inference for Form Payloads
// ============================================================================

/**
 * Helper to extract the form schema from either a raw Form or FormInstance.
 * FormInstance exposes its form definition through the shared _data property.
 */
type ExtractFormSchema<T> = T extends { _data: infer S } ? S : T extends { _schema: infer S } ? S : T

type AddFormDefinition<
  Existing extends Record<string, unknown>,
  K extends string,
  Definition,
  DynamicDefinition,
> = string extends K
  ? Existing extends Record<string, never>
    ? Record<string, DynamicDefinition>
    : Existing & Record<string, DynamicDefinition>
  : Existing extends Record<string, never>
    ? { [P in K]: Definition }
    : Existing & { [P in K]: Definition }

/**
 * Extracts the fields record type from a form payload.
 * Works with both raw Form types and FormInstance types.
 */
export type ExtractFields<F> =
  ExtractFormSchema<F> extends { fields: infer Fields }
    ? Fields extends Record<string, FormField>
      ? FieldsToDataType<Fields>
      : Record<string, unknown>
    : Record<string, unknown>

/**
 * Extracts field keys from a form type.
 */
export type FieldKeys<F> = keyof ExtractFields<F> & string

/**
 * Extracts party role keys from a form type.
 */
export type PartyRoleKeys<F> =
  ExtractFormSchema<F> extends { parties: infer P }
    ? P extends Record<string, FormParty>
      ? keyof P & string
      : string
    : string

type FormFieldPath<Definition, Prefix extends string> =
  | Prefix
  | (Definition extends { type: 'fieldset'; fields: infer NestedFields }
      ? NestedFields extends Record<string, FormField>
        ? FormFieldPaths<NestedFields, Prefix>
        : never
      : Definition extends { type: 'list'; item: infer Item }
        ? Item extends FormField
          ? `${Prefix}[${number}]` | FormFieldPath<Item, `${Prefix}[${number}]`>
          : never
        : never)

type FormFieldPaths<Fields extends Record<string, FormField>, Prefix extends string = 'fields'> = {
  [K in keyof Fields & string]: FormFieldPath<Fields[K], `${Prefix}.${K}`>
}[keyof Fields & string]

type FormAnnexPaths<Annexes extends Record<string, FormAnnex>> = `annexes.${keyof Annexes & string}`

/** Schema-aware paths accepted by DraftForm.clear() and DraftForm.reset(). */
export type FormPath<F extends Form> =
  | (ExtractFormSchema<F> extends { fields?: infer Fields }
      ? NonNullable<Fields> extends Record<string, FormField>
        ? FormFieldPaths<NonNullable<Fields>>
        : never
      : never)
  | (ExtractFormSchema<F> extends { annexes?: infer Annexes }
      ? NonNullable<Annexes> extends Record<string, FormAnnex>
        ? FormAnnexPaths<NonNullable<Annexes>>
        : never
      : never)

/** Options for `prepareForSigning`. */
export interface PrepareForSigningOptions {
  /**
   * Check only what the roles the draft was filled for (`context.as`) must
   * answer, and keep those roles on the signed record. By default the whole
   * form is checked. It changes nothing on a draft filled for every role.
   */
  partial?: boolean
}

export interface SealOptions extends PrepareForSigningOptions {
  /** Artifact value formatting used on every sealing render pass. */
  formatter?: Formatter
  /**
   * Adapter required when the target layer is not already a PDF.
   *
   * Not required for a layer whose registered renderer produces the PDF
   * itself. A React composition is that case: its renderer writes PDF bytes,
   * so there is nothing left to convert.
   */
  adapter?: SealAdapter
  /**
   * Resolves anchor-block positions against the converted PDF when the
   * adapter returns no signature map. Lets pure byte converters (such as the
   * hosted converter) seal anchor-based layers.
   */
  locate?: SealLocator
  /**
   * Custom renderer override for the layer being sealed.
   *
   * Honoured on every pass except a flow one: flow placement is core writing
   * an invisible marker into the text it renders, and an override is opaque to
   * that, so `prepareSeal` and `seal` refuse the combination rather than
   * dropping the markers. See `renderers` for the whole order.
   */
  renderer?: AsterdocRenderer<RendererLayer, string | Uint8Array>
  /**
   * Renderers keyed by layer MIME type, the same registry `render` takes.
   *
   * **Which renderer the seal runs, in order.**
   *
   * 1. A renderer registered for a React layer's MIME type. It is handed the
   *    flow markers and writes the PDF itself, so it wins over `renderer` and
   *    needs no `adapter`.
   * 2. Core's own text renderer, whenever the layer places a slot in flow.
   *    Nothing else can inject core's markers, so neither `renderer` nor an
   *    entry here is consulted; an override alongside flow placement is a
   *    `SealConfigError` before anything renders.
   * 3. Otherwise `renderer`, then an entry here for the layer's MIME type,
   *    then core's own — the order `render` itself uses.
   */
  renderers?: RendererRegistry
}

/**
 * Infers the full payload type for filling a form.
 * Works with both raw Form types and FormInstance types.
 * Fields, parties, and annexes are required if defined in the form, optional otherwise.
 */
export type InferFormPayload<F> = InferredFormPayload<F>
export type ProgressiveFormPayload<F> = InferredProgressiveFormPayload<F>

function isMergeRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Merge a progressive patch into an existing value. Objects merge recursively,
 * arrays replace the previous value, and undefined never acts as a deletion
 * sentinel. Cloning keeps the runtime form immutable across updates.
 */
function mergePatchValues<T>(current: T, patch: unknown): T {
  if (patch === undefined) return deepClone(current)
  if (Array.isArray(patch)) return deepClone(patch) as T
  if (isMergeRecord(patch)) {
    const result = (isMergeRecord(current) ? deepClone(current) : {}) as Record<string, unknown>
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue
      result[key] = mergePatchValues(result[key], value)
    }
    return result as T
  }
  return deepClone(patch) as T
}

function replaceEntries<T>(current: Record<string, T>, patch: unknown): Record<string, T> {
  if (!isMergeRecord(patch)) return current
  const given = Object.entries(patch).filter(([, value]) => value !== undefined)
  return { ...current, ...(Object.fromEntries(given) as Record<string, T>) }
}

type FormPathSegment = string | number

interface ResolvedFormPath {
  section: 'fields' | 'annexes'
  segments: FormPathSegment[]
  definition: FormField | FormAnnex
}

function parseFormPath(path: string): FormPathSegment[] {
  if (typeof path !== 'string' || path.trim().length === 0) {
    throw new Error('Invalid form path: a non-empty path is required.')
  }

  const input = path.trim()
  const segments: FormPathSegment[] = []
  let cursor = 0

  const readKey = (): void => {
    const start = cursor
    while (cursor < input.length && input[cursor] !== '.' && input[cursor] !== '[' && input[cursor] !== ']') {
      cursor += 1
    }
    if (cursor === start) {
      throw new Error(`Invalid form path "${path}".`)
    }
    segments.push(input.slice(start, cursor))
  }

  readKey()
  while (cursor < input.length) {
    if (input[cursor] === '[') {
      const end = input.indexOf(']', cursor + 1)
      const indexText = end === -1 ? '' : input.slice(cursor + 1, end)
      if (!/^\d+$/.test(indexText)) {
        throw new Error(`Invalid list index in form path "${path}".`)
      }
      segments.push(Number(indexText))
      cursor = end + 1
      continue
    }

    if (input[cursor] !== '.') {
      throw new Error(`Invalid form path "${path}".`)
    }
    cursor += 1
    readKey()
  }

  return segments
}

function invalidFormPath(path: string, reason: string): never {
  throw new Error(`Invalid form path "${path}": ${reason}`)
}

function resolveFormPath(form: Form, path: string): ResolvedFormPath {
  const segments = parseFormPath(path)
  const section = segments[0]
  if (section !== 'fields' && section !== 'annexes') {
    return invalidFormPath(path, 'paths must start with "fields" or "annexes".')
  }

  if (section === 'annexes') {
    if (segments.length !== 2 || typeof segments[1] !== 'string') {
      return invalidFormPath(path, 'annex paths address one configured annex.')
    }
    const definition = ownValue(form.annexes, segments[1])
    if (!definition) {
      return invalidFormPath(path, `unknown annex "${segments[1]}".`)
    }
    return { section, segments: segments.slice(1), definition }
  }

  if (segments.length < 2 || typeof segments[1] !== 'string') {
    return invalidFormPath(path, 'a field target is required after "fields".')
  }

  const initialDefinition = ownValue(form.fields, segments[1])
  if (!initialDefinition) {
    return invalidFormPath(path, `unknown field "${segments[1]}".`)
  }
  let definition: FormField = initialDefinition

  for (const segment of segments.slice(2)) {
    if (definition.type === 'fieldset' && typeof segment === 'string') {
      const child: FormField | undefined = ownValue(definition.fields, segment)
      if (!child) {
        return invalidFormPath(path, `unknown field "${segment}" in fieldset.`)
      }
      definition = child
      continue
    }
    if (definition.type === 'list' && typeof segment === 'number') {
      definition = definition.item
      continue
    }
    if (definition.type === 'list') {
      return invalidFormPath(path, 'list items require a numeric bracket index.')
    }
    return invalidFormPath(path, `field "${String(segment)}" has no nested targets.`)
  }

  return { section, segments: segments.slice(1), definition }
}

function pathEntersValue(formDef: Form, key: string): boolean {
  let fields: Readonly<Record<string, FormField>> | undefined = formDef.fields
  let field: FormField | undefined
  for (const segment of parseFormPath(key)) {
    if (typeof segment === 'number') {
      if (field?.type !== 'list') return false
      field = field.item
      fields = field.type === 'fieldset' ? field.fields : undefined
      continue
    }
    if (field !== undefined && field.type !== 'fieldset') return field.type !== 'list'
    field = ownValue(fields, segment)
    if (field === undefined) return false
    fields = field.type === 'fieldset' ? field.fields : undefined
  }
  return false
}

function emptyFieldKeys(formDef: Form, fields: unknown): string[] {
  const keys = emptyKeys(fields)
  const errors = keys.flatMap((key) => {
    try {
      resolveFormPath(formDef, `fields.${key}`)
      return []
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      const message = pathEntersValue(formDef, key)
        ? `null leaves a whole field empty, so it is accepted only for a field or a fieldset member, not for a part of a value. ${reason}`
        : reason
      return [{ field: `fields.${key}`, message }]
    }
  })
  if (errors.length > 0) throw new FormValidationError(errors)
  return keys
}

function fieldKeyOf(segments: readonly FormPathSegment[]): string {
  return segments.reduce<string>(
    (key, segment) => (typeof segment === 'number' ? `${key}[${segment}]` : key ? `${key}.${segment}` : segment),
    '',
  )
}

function deleteValueAtPath(root: Record<string, unknown>, segments: FormPathSegment[]): void {
  if (segments.length === 0) return

  let current: unknown = root
  for (const segment of segments.slice(0, -1)) {
    if (Array.isArray(current)) {
      if (typeof segment !== 'number' || segment < 0 || segment >= current.length) return
      current = current[segment]
      continue
    }
    if (!isMergeRecord(current) || typeof segment !== 'string') return
    current = current[segment]
  }

  const target = segments[segments.length - 1]!
  if (Array.isArray(current)) {
    if (typeof target === 'number' && target >= 0 && target < current.length) {
      current.splice(target, 1)
    }
    return
  }
  if (isMergeRecord(current) && typeof target === 'string') {
    delete current[target]
  }
}

// ============================================================================
// Types
// ============================================================================

/**
 * Form input type for direct creation (kind is optional)
 */
export type FormInput = Omit<Form, 'kind'> & { kind?: 'form' }

/**
 * Capture options for signatures
 */
export interface CaptureOptions {
  /** For 'signature' / 'initials' captures: glyph image (data URI or base64). */
  image?: string
  /** For 'capacity' / 'printed_name' captures: typed text value. */
  text?: string
  method?: 'drawn' | 'typed' | 'uploaded' | 'certificate'
  timestamp?: string
}

export type { RuntimeFormJSON }

/**
 * Custom error class for data validation failures
 */
export class FormValidationError extends Error {
  readonly errors: ValidationError[]

  constructor(errors: ValidationError[]) {
    super(`Form data validation failed: ${errors.map((e) => e.message).join(', ')}`)
    this.name = 'FormValidationError'
    this.errors = errors
  }
}

/**
 * Custom error class for rule validation failures
 */
export class FormRuleViolationError extends Error {
  readonly ruleResult: FormRulesValidationResult

  constructor(result: FormRulesValidationResult) {
    super(`Form rules validation failed: ${result.errors.map((e) => e.message || e.ruleId).join(', ')}`)
    this.name = 'FormRuleViolationError'
    this.ruleResult = result
  }
}

interface CompleteFormData {
  fields: Record<string, unknown>
  parties: Record<string, RuntimeParty | RuntimeParty[]>
  annexes: Record<string, Attachment>
}

/**
 * Remove declared requiredness from the value schema. Requiredness is a
 * runtime concern for forms: visibility and required expressions are resolved
 * against the current payload before missing values are reported.
 */
const STRUCTURAL_TEMPLATE_CODES = new Set(['syntax', 'removed-syntax', 'markers', 'format-modifier'])

function templateErrorWithoutValues(form: Form, error: unknown): unknown {
  if (!(error instanceof TemplateError)) return error
  const { diagnostic } = error
  if (diagnostic.expression === undefined || STRUCTURAL_TEMPLATE_CODES.has(diagnostic.code)) return error
  const roots = new Set(Object.keys(buildFormContext(form, { fields: {} })))
  if (!formSensitivity(form).revealsInTemplate(diagnostic.expression, roots)) return error
  return new TemplateError({ ...diagnostic, message: 'The expression could not be evaluated.' }, error.layer)
}

function makeRuntimeOptionalField(field: FormField): FormField {
  if (field.type === 'fieldset') {
    const fieldset = field as FieldsetField
    return {
      ...fieldset,
      required: false,
      fields: makeRuntimeOptionalFields(fieldset.fields)!,
    }
  }

  if (field.type === 'list') {
    const list = field as ListField
    return {
      ...list,
      required: false,
      item: makeRuntimeOptionalField(list.item),
    }
  }

  return { ...field, required: false }
}

function makeRuntimeOptionalFields(
  fields: Record<string, FormField> | undefined,
): Record<string, FormField> | undefined {
  if (!fields) return fields

  return Object.fromEntries(
    Object.entries(fields).map(([fieldId, field]) => [fieldId, makeRuntimeOptionalField(field)]),
  ) as Record<string, FormField>
}

function makeRuntimeOptionalForm(formDef: Form): Form {
  return derivedDefinition(formDef, 'runtime-optional-form', () => buildRuntimeOptionalForm(formDef))
}

function buildRuntimeOptionalForm(formDef: Form): Form {
  return {
    ...formDef,
    fields: makeRuntimeOptionalFields(formDef.fields),
    parties: formDef.parties
      ? (Object.fromEntries(
          Object.entries(formDef.parties).map(([roleId, party]) => [roleId, { ...party, required: false }]),
        ) as Form['parties'])
      : formDef.parties,
    annexes: formDef.annexes
      ? (Object.fromEntries(
          Object.entries(formDef.annexes).map(([annexId, annex]) => [annexId, { ...annex, required: false }]),
        ) as Form['annexes'])
      : formDef.annexes,
  }
}

/**
 * The runtime state an evaluation produced, or, when it failed, an unresolved
 * state that carries its issues and no values.
 */
function runtimeStateFrom(result: ReturnType<typeof evaluateFormDefs>): FormRuntimeState {
  if ('value' in result) return result.value
  return {
    fields: new Map(),
    annexes: new Map(),
    defsValues: new Map(),
    resolved: false,
    issues: result.issues.map((issue) => ({
      message: issue.message,
      path: issue.path ? [...issue.path].map((segment) => String(segment)) : [],
    })),
  }
}

function createMissingValueError(kind: 'field' | 'annex', key: string): ValidationError {
  const label = kind === 'field' ? 'field' : 'annex'
  return {
    field: `${kind === 'field' ? 'fields' : 'annexes'}.${key}`,
    message: `Missing required ${label}: ${kind === 'field' ? 'fields' : 'annexes'}.${key}`,
  }
}

/** The only top-level keys `fill`, `safeFill`, `update` and `safeUpdate` accept. */
const KNOWN_PAYLOAD_KEYS = new Set(['fields', 'parties', 'annexes'])

/**
 * Reject a `fill`/`update` payload that carries a top-level key other than
 * `fields`, `parties` or `annexes`. Nothing supplied at the top level is ever
 * dropped silently: an unrecognized key that matches a declared party role
 * names where party data belongs; any other unrecognized key just names
 * itself.
 */
function assertKnownPayloadKeys(formDef: Form, payload: unknown): void {
  if (!isMergeRecord(payload)) return

  const partyRoles = new Set(Object.keys(formDef.parties ?? {}))
  const errors: ValidationError[] = []

  for (const key of Object.keys(payload)) {
    if (KNOWN_PAYLOAD_KEYS.has(key)) continue

    if (partyRoles.has(key)) {
      errors.push({
        field: key,
        message: `Unknown top-level key "${key}": party data belongs under "parties.${key}".`,
      })
      continue
    }

    errors.push({
      field: key,
      message: `Unknown top-level key "${key}". Valid top-level keys are: fields, parties, annexes.`,
    })
  }

  if (errors.length > 0) throw new FormValidationError(errors)
}

function problemError(problem: FillBatchProblem): ValidationError {
  return { field: problem.path, message: problem.message, ...(problem.cause !== undefined && { cause: problem.cause }) }
}

const SECTIONS = { field: 'fields', party: 'parties', annex: 'annexes' } as const

function ownershipValueErrors(formDef: Form, data: unknown, context: RuntimeContext | undefined): ValidationError[] {
  if (!isMergeRecord(data) || formOwnership(formDef) === undefined) return []
  const fields = isMergeRecord(data.fields) ? data.fields : {}
  const parties = isMergeRecord(data.parties) ? data.parties : {}
  const annexes = isMergeRecord(data.annexes) ? data.annexes : {}
  const records = Object.fromEntries(
    Object.entries(parties).filter(([, value]) =>
      Array.isArray(value) ? value.every((party) => isMergeRecord(party)) : isMergeRecord(value),
    ),
  )
  const { context: evaluation } = evaluateFormContext(formDef, { fields, parties: records as never, context })
  const scope = dataFillScope(formDef, parties, context, evaluation)
  if (scope === undefined) return []
  return ownershipRefusals(formDef, scope, fields, parties, annexes).map(({ kind, key, verdict }) => ({
    field: `${SECTIONS[kind]}.${key}`,
    message: verdict.reason,
    cause: verdict.cause,
  }))
}

function valueStepError(
  formDef: Form,
  data: unknown,
  context: RuntimeContext | undefined,
  errors: ValidationError[],
): FormValidationError {
  return new FormValidationError([...ownershipValueErrors(formDef, data, context), ...errors])
}

function assertKnownFillRoles(formDef: Form, context: RuntimeContext): void {
  const roles = Object.keys(formDef.parties ?? {})
  for (const [what, named] of [
    ['fill', context.as],
    ['given', context.given],
  ] as const) {
    const unknown = (named ?? []).filter((role) => !roles.includes(role))
    if (unknown.length === 0) continue
    throw new TypeError(
      `Unknown ${what} role ${unknown.map((role) => `"${role}"`).join(', ')}: not a party role of this form. The party roles are: ${roles.join(', ') || 'none'}.`,
    )
  }
}

function fieldOwnershipKey(form: Form, segments: readonly string[]): string | undefined {
  const [root, ...rest] = segments
  if (root === undefined) return undefined
  let field = ownValue(form.fields, root)
  if (field === undefined) return undefined
  let key = root
  for (const segment of rest) {
    if (field.type === 'fieldset') {
      const child: FormField | undefined = ownValue(field.fields, segment)
      if (child === undefined) return undefined
      field = child
      key = `${key}.${segment}`
    } else if (field.type === 'list' && /^\d+$/.test(segment)) {
      field = field.item
      key = `${key}[]`
    } else {
      break
    }
  }
  return key
}

function pathOwners(form: Form, ownership: FormOwnership, source: string): readonly string[] | null | undefined {
  const segments = pathSegments(source.trim())
  if (segments.length === 0) return undefined
  const [head, ...rest] = segments
  if (head === 'parties') return rest[0] !== undefined ? ownership.partyOwners(rest[0]) : undefined
  if (head === 'annexes') return rest[0] !== undefined ? ownership.annexOwners(rest[0]) : undefined
  if (head === 'defs') {
    const defName = rest[0]
    if (defName === undefined) return undefined
    const reads = defReads(form, defName)
    if ((reads.fields.length === 0 && reads.parties.length === 0) || reads.parties.includes('*')) return undefined
    const owners: string[] = []
    for (const key of reads.fields) {
      const fieldOwners = ownership.fieldOwners(key)
      if (!Array.isArray(fieldOwners) || fieldOwners.length === 0) return undefined
      owners.push(...fieldOwners)
    }
    for (const role of reads.parties) {
      const partyOwners = ownership.partyOwners(role)
      if (!Array.isArray(partyOwners) || partyOwners.length === 0) return undefined
      owners.push(...partyOwners)
    }
    return [...new Set(owners)]
  }
  if (head === '_signers' || head === '_captures') return undefined
  const fieldSegments = head === 'fields' ? rest : segments
  const key = fieldOwnershipKey(form, fieldSegments)
  return key !== undefined ? ownership.fieldOwners(key) : undefined
}

function preservedPdfFields(
  form: Form,
  bindings: Bindings | undefined,
  preserveRoles: readonly string[] | undefined,
): ReadonlySet<string> | undefined {
  if (!preserveRoles || preserveRoles.length === 0) return undefined
  const ownership = formOwnership(form)
  if (ownership === undefined) return undefined
  const preserved = new Set(preserveRoles)
  const ownedOnlyByPreserved = (source: string): boolean => {
    const owners = pathOwners(form, ownership, source)
    return Array.isArray(owners) && owners.length > 0 && owners.every((role) => preserved.has(role))
  }
  const fields = new Set<string>()
  if (bindings) {
    for (const binding of parseBindings(bindings)) {
      if (binding.parts.length > 0 && binding.parts.every((part) => ownedOnlyByPreserved(part.source))) {
        fields.add(binding.field)
      }
    }
  } else {
    for (const [name, definition] of Object.entries(form.fields ?? {})) {
      if (definition.type !== 'fieldset' && ownedOnlyByPreserved(`fields.${name}`)) {
        fields.add(name)
      }
    }
  }
  return fields.size > 0 ? fields : undefined
}

function assertBasePdfOptions(basePdf: Uint8Array | undefined, preserveRoles: readonly string[] | undefined): void {
  if (preserveRoles !== undefined && basePdf === undefined) {
    throw new Error('Render option "preserveRoles" requires "basePdf".')
  }
}

function assertBasePdfLayer(key: string, layerSpec: Layer, basePdf: Uint8Array | undefined): void {
  if (basePdf !== undefined && layerSpec.mimeType.toLowerCase() !== 'application/pdf') {
    throw new Error(
      `Render option "basePdf" requires a PDF layer, but layer "${key}" has MIME type "${layerSpec.mimeType}".`,
    )
  }
}

/**
 * Validate every form payload section, then apply the role-specific party
 * checks that are not represented by the compiled payload schema.
 */
function validateCompleteFormData(
  formDef: Form,
  data: CompleteFormData,
  options?: { context?: RuntimeContext },
): CompleteFormData {
  // Schema validation checks every supplied value, but does not decide which
  // values are required. That decision comes from the evaluated runtime state.
  const result = validateFormData(makeRuntimeOptionalForm(formDef), data as unknown as Record<string, unknown>)
  if (!result.success) {
    throw valueStepError(formDef, data, options?.context, result.errors)
  }

  const validated = result.data as Partial<CompleteFormData>
  const fields = validated.fields ?? data.fields
  const parties = validated.parties ?? data.parties
  const annexes = validated.annexes ?? data.annexes
  const runtimeResult = evaluateFormDefs(formDef, { fields, parties, context: options?.context })
  const runtimeState = runtimeStateFrom(runtimeResult)
  const fillState = computeFillState(formDef, fields, parties, annexes, runtimeState, undefined, [], options?.context)
  // Any expression failure blocks completion, including a failed computed
  // value that leaves the presentation state resolved.
  if (runtimeState.issues.length > 0) {
    const refused = { notApplicable: fillState.notApplicable.filter((item) => item.reason !== undefined) }
    throw new FormValidationError([
      ...runtimeState.issues.map((issue) => ({
        field: 'form.logic',
        message: issue.message,
      })),
      ...notApplicableProblems(refused).map(problemError),
    ])
  }
  const missingValues = fillState.openRequired
    .filter((item) => item.kind === 'field' || item.kind === 'annex')
    .map((item) => createMissingValueError(item.kind === 'field' ? 'field' : 'annex', item.key))
  const notApplicable = notApplicableProblems(fillState).map(problemError)
  const unprintedNames = unprintedNameProblems(fillState).map((problem) => ({
    field: problem.path,
    message: problem.message,
  }))
  const unprintedParts = unprintedPartProblems(fillState).map((problem) => ({
    field: problem.path,
    message: problem.message,
  }))
  const partyContext = buildFormContext(formDef, { fields, parties, context: options?.context })
  const releasedRoles = new Set(
    [...fillState.blocked, ...fillState.notApplicable.filter((item) => item.reason !== undefined)]
      .filter((item) => item.kind === 'party')
      .map((item) => item.key),
  )
  const partyErrors = Object.entries(formDef.parties ?? {}).flatMap(([roleId, formParty]) => {
    const required = evaluatePartyRequiredness(formParty, partyContext) && !releasedRoles.has(roleId)
    const partyResult = validatePartiesForRole(
      parties[roleId],
      { ...formParty, required, ...(releasedRoles.has(roleId) && { min: 0 }) },
      roleId,
    )
    return partyResult.success ? [] : partyResult.errors.map((message) => ({ field: `parties.${roleId}`, message }))
  })
  const problems = [...missingValues, ...notApplicable, ...unprintedNames, ...unprintedParts, ...partyErrors]
  if (problems.length > 0) throw new FormValidationError(problems)

  return {
    fields,
    parties,
    annexes,
  }
}

function collectRuntimeValidationErrors(
  formDef: Form,
  data: CompleteFormData,
  context?: RuntimeContext,
): ValidationError[] {
  try {
    validateCompleteFormData(formDef, data, { context })
    return []
  } catch (error) {
    if (error instanceof FormValidationError) {
      return error.errors
    }
    return [
      {
        field: 'root',
        message: error instanceof Error ? error.message : String(error),
      },
    ]
  }
}

/**
 * Comprehensive validation result returned by DraftForm.validate().
 */
export interface FormValidationResult {
  /** True when the current values are valid and all error-severity rules pass. */
  valid: boolean
  /** Value, constraint, and effective-requiredness errors. */
  errors: ValidationError[]
  /** Full rule evaluation results. */
  rules: FormRulesValidationResult
}

/** Result of safeFill() — success means the supplied patch was accepted. */
export type SafeFillResult<F extends Form> = { success: true; data: DraftForm<F> } | { success: false; error: Error }

/**
 * FormInstance - design-time wrapper for Form artifacts
 */
/** Options for {@link FormInstance.extract}. */
export interface ExtractOptions {
  /** The PDF layer to read against. Required when the form has more than one PDF layer. */
  layer?: string
  /** The formatter the PDF was filled with. Defaults to the default formatter. */
  formatter?: Formatter
  /**
   * Extract matching bindings even when the PDF lacks some bound AcroForm
   * fields (such as an official issuer PDF missing fields repaired in the
   * artifact's template). Still throws `not_matching` when none match.
   */
  allowMissingFields?: boolean
}

/**
 * Data read back from a filled PDF, with a per-field report.
 *
 * `data` holds only values recovered exactly, in the fill payload shape; pass
 * it to `fill` or `safeFill` to apply validation and fill state. `report` has
 * one entry per binding target and lists PDF fields with values no binding
 * covers.
 */
export interface FormExtraction extends PdfExtraction {
  /** The PDF layer the PDF was read against. */
  layer: string
}

export interface FormInstance<F extends Form> extends ArtifactMethods<F> {
  /** Form defs section */
  readonly defs: F extends { defs: infer L } ? L : DefsSection | undefined

  /** Form fields */
  readonly fields: F extends { fields: infer Flds } ? Flds : Record<string, FormField> | undefined

  /** Form layers */
  readonly layers: F extends { layers: infer Lyrs } ? Lyrs : Record<string, Layer> | undefined

  /** Default layer key */
  readonly defaultLayer: F extends { defaultLayer: infer DL } ? DL : string | undefined

  /** Form annexes */
  readonly annexes: F extends { annexes: infer Anx } ? Anx : Record<string, FormAnnex> | undefined

  /** Allow additional annexes */
  readonly allowAdditionalAnnexes: F extends { allowAdditionalAnnexes: infer AAA } ? AAA : boolean | undefined

  /** Form parties */
  readonly parties: F extends { parties: infer Pts } ? Pts : Record<string, FormParty> | undefined

  /**
   * Validates data payload against this form.
   * @throws FormValidationError if validation fails
   */
  parseData(data: Record<string, unknown>, options?: FillOptions): InferFormPayload<F>

  /**
   * Validates data payload against this form.
   * Returns a result object instead of throwing.
   */
  safeParseData(data: Record<string, unknown>, options?: FillOptions): ValidationResult<InferFormPayload<F>>

  /**
   * Validate a single field input against a `fields.<path>` schema.
   */
  validateFieldInput(input: FieldInputValidationInput, options?: FillOptions): ProgressiveValidationResult<unknown>

  /**
   * Validate a partial fields patch without requiring unrelated fields.
   */
  validateFieldsPatch(fields: unknown): ProgressiveValidationResult<Record<string, unknown>>

  /**
   * Validate one party value for a role/index and normalize party ID.
   */
  validatePartyInput(input: PartyInputValidationInput): ProgressiveValidationResult<NormalizedPartyInput>

  /**
   * Validate a partial parties patch without requiring unrelated roles.
   */
  validatePartiesPatch(parties: unknown): ProgressiveValidationResult<Record<string, RuntimeParty | RuntimeParty[]>>

  /**
   * Validate one annex value: the key must be a configured annex and the value an Attachment.
   */
  validateAnnexInput(input: AnnexInputValidationInput): ProgressiveValidationResult<Attachment>

  /**
   * Validate a partial annexes patch: each key must be a configured annex and each value an Attachment.
   */
  validateAnnexesPatch(annexes: unknown): ProgressiveValidationResult<Record<string, Attachment>>

  /**
   * Create a draft form from empty, partial, or complete data.
   * Supplied values are validated immediately; omitted values remain draft state.
   */
  fill(seed?: ProgressiveFormPayload<F>, options?: FillOptions): DraftForm<F>

  /**
   * Safely create a RuntimeForm, returning a result object instead of throwing.
   * Success means supplied values were accepted. Use validate() to assess readiness.
   */
  safeFill(seed?: ProgressiveFormPayload<F>, options?: FillOptions): SafeFillResult<F>

  /**
   * Run the form's `tests`. Each test case fills an empty draft with its
   * `context`, applies its `input` through `update()`, validates, and compares
   * the outcome with its `expect`. An input `update()` refuses makes the draft
   * invalid with no rule failures.
   */
  runTests(): FormTestReport

  /**
   * Render form content directly.
   */
  render<Output = string | Uint8Array>(options?: RenderOptions<Output>): Promise<Output>

  /**
   * Read a filled PDF back into form data through a PDF layer's bindings.
   * Reads AcroForm field values only; the PDF is not modified.
   * @throws PdfEncryptedError when the PDF is encrypted
   * @throws PdfExtractionError when the PDF or the layer choice cannot be read
   */
  extract(pdf: Uint8Array, options?: ExtractOptions): Promise<FormExtraction>

  /**
   * Create an exact copy of this instance.
   */
  clone(): FormInstance<F>
}

// ============================================================================
// Phase-Specific Interfaces (Discriminated Union)
// ============================================================================

/**
 * Base interface with shared read-only properties and methods (all phases)
 */
interface RuntimeFormBase<F extends Form> {
  /** Embedded form definition */
  readonly form: F

  /**
   * The schema version the definition was written for, when it was upgraded
   * in memory. `toJSON()` writes the definition as stored, so a restore keeps it.
   */
  readonly migratedFrom: SchemaVersion | undefined

  /**
   * The `sha256:` digest of the RFC 8785 canonical JSON of the definition as
   * stored, at the schema version it declares; the one `toJSON()` writes.
   */
  contentHash(): Promise<string>

  /** Target layer key */
  readonly targetLayer: string

  /** Field values: the given values and the defaults of the fields that apply. */
  readonly fields: Record<string, unknown>

  /**
   * The field values the caller gave, without defaults. Fill a new draft from
   * these, not from `fields`, so a default stays a default. Equal to `fields`
   * once the form leaves the draft phase.
   */
  readonly givenFields: Record<string, unknown>

  /** Party data indexed by role ID. Each party carries its `<role>-<index>` id. */
  readonly parties: Record<string, RuntimeParty | RuntimeParty[]>

  /** Fixed evaluation context captured when this instance was created. */
  readonly context: RuntimeContext

  /** Annex data indexed by annex ID */
  readonly annexes: Record<string, Attachment>

  /** Global registry of signers */
  readonly signers: Record<string, Signer>

  /** Maps parties to their signatories */
  readonly signatories: Record<string, Record<string, PartySignatory[]>>

  // Convenience getters
  readonly name: string
  readonly version: string | undefined
  readonly title: string | undefined

  // Field Access
  getField<K extends FieldKeys<F>>(fieldId: K): ExtractFields<F>[K] | undefined
  getAllFields(): ExtractFields<F>

  // Party Access
  getParty<R extends PartyRoleKeys<F>>(roleId: R): RuntimeParty | RuntimeParty[] | undefined
  getParties<R extends PartyRoleKeys<F>>(roleId: R): RuntimeParty[]
  getPartyCount<R extends PartyRoleKeys<F>>(roleId: R): number

  // Signer Access
  getSigner(signerId: string): Signer | undefined
  hasSigner(signerId: string): boolean
  getSignerAdoptedSignature(signerId: string): AdoptedSignature | undefined

  // Signatory Access
  getSignatories<R extends PartyRoleKeys<F>>(roleId: R, partyId: string): PartySignatory[]

  // Annex Access
  getAnnex(annexId: string): unknown

  // Status Methods
  getSignatureStatus<R extends PartyRoleKeys<F>>(
    roleId: R,
  ): {
    required: number
    collected: number
    complete: boolean
    parties: Array<{ partyId: string; hasSignatory: boolean; hasCapture: boolean; witnessed: boolean }>
  }
  getOverallSignatureStatus(): {
    roles: Record<string, { required: number; collected: number; complete: boolean }>
    complete: boolean
    totalRequired: number
    totalCollected: number
  }

  // Runtime State (Logic Evaluation)
  readonly runtimeState: FormRuntimeState
  getFieldState(fieldId: string): FieldRuntimeState | undefined
  isFieldVisible(fieldId: string): boolean
  isFieldRequired(fieldId: string): boolean
  isFieldDisabled(fieldId: string): boolean
  getVisibleFields(): FieldRuntimeState[]
  getRequiredVisibleFields(): FieldRuntimeState[]
  getAnnexState(annexId: string): AnnexRuntimeState | undefined
  isAnnexVisible(annexId: string): boolean
  isAnnexRequired(annexId: string): boolean
  getLogicValue(key: string): unknown

  // Rules Validation
  /**
   * Evaluates the form's rules. A failed rule explains the values it read,
   * with sensitive values redacted unless `explain.raw` is set.
   */
  validateRules(options?: RuleEvaluationOptions): FormRulesValidationResult

  // Validation
  /**
   * Returns true when the form has no value or requiredness errors and every
   * error-severity rule passes. The same as `validate().valid`.
   */
  isValid(): boolean
  /**
   * Returns comprehensive validation result including rule details. A failed
   * rule explains the values it read, with sensitive values redacted unless
   * `explain.raw` is set. It answers whether the data matches the artifact,
   * and reads no layer: `renderProblems` answers whether it renders.
   */
  validate(options?: RuleEvaluationOptions): FormValidationResult
  /**
   * What would stop the data from rendering on a layer, before any render:
   * a value too wide for its PDF field, longer than a comb, or with a
   * character no font draws. Each problem names the field, the layer and
   * the PDF field. A render of the layer runs this check first and refuses
   * with the same report (`RenderRefusedError`). A layer that is not a PDF
   * layer has no such problems.
   *
   * @param layer - The layer to check; defaults to the target layer.
   */
  renderProblems(layer?: string, options?: { formatter?: Formatter }): ValidationError[]

  // Serialization
  render<Output = string | Uint8Array>(options?: RuntimeFormRenderOptions<Output>): Promise<Output>
  /**
   * Serialize the form state. A sealed form keeps `signatureMap` and
   * `canonicalPdfHash`; `canonicalPdfBytes` is binary and is not serialized,
   * so persist those bytes out of band, keyed by `canonicalPdfHash`.
   */
  toJSON(): RuntimeFormJSON<F>
  toYAML(): string
}

/**
 * Draft phase - can modify fields, parties, signers, annexes
 */
export interface DraftForm<F extends Form> extends RuntimeFormBase<F> {
  /** Phase discriminator */
  readonly phase: 'draft'

  /** No captures in draft */
  readonly captures: []

  /** No witnesses in draft */
  readonly witnesses: []

  /** No attestations in draft */
  readonly attestations: []

  /** No execution timestamp in draft */
  readonly executedAt: undefined

  /** No signature map in draft */
  readonly signatureMap: undefined

  /** No canonical hash in draft */
  readonly canonicalPdfHash: undefined
  readonly canonicalPdfBytes: undefined
  /** No seal record in draft */
  readonly integrity: undefined

  // Party Mutation
  /**
   * Replace a role's parties. Each party is validated for the role and
   * given its `<role>-<index>` id; a supplied id must already match it.
   */
  setParty<R extends PartyRoleKeys<F>>(roleId: R, party: Party | Party[]): DraftForm<F>
  /** Append a party to a multiply-filled role, assigning the next `<role>-<index>` id. */
  addParty<R extends PartyRoleKeys<F>>(roleId: R, party: Party): DraftForm<F>
  /**
   * Remove the party at `index`. Later parties move down one index, take the
   * matching `<role>-<index>` id, and keep their signatories.
   */
  removeParty<R extends PartyRoleKeys<F>>(roleId: R, index: number): DraftForm<F>

  // Signer Mutation
  addSigner(signerId: string, signer: Signer): DraftForm<F>
  removeSigner(signerId: string): DraftForm<F>

  // Signatory Mutation
  /**
   * Make a registered signer a signatory for a filled party. Throws when the
   * role, the party, or the signer does not exist, or when the signer already
   * signs for that party.
   */
  addSignatory<R extends PartyRoleKeys<F>>(roleId: R, partyId: string, signatory: PartySignatory): DraftForm<F>

  // Annex Mutation
  setAnnex(annexId: string, annexData: Attachment): DraftForm<F>

  // Progressive Fill
  /**
   * Merge a patch into current data and return a new DraftForm.
   * @throws FormValidationError if validation fails
   */
  update(patch: ProgressiveFormPayload<F>): DraftForm<F>

  /**
   * Safely merge a patch, returning a result object instead of throwing.
   */
  safeUpdate(patch: ProgressiveFormPayload<F>): SafeFillResult<F>

  /**
   * Leave the field at a schema-qualified path empty on purpose: the draft
   * keeps the choice as `null`, so the field gets no default. An annex or a
   * list row is removed.
   * @throws Error if the path is not present in the form definition.
   */
  clear(path: FormPath<F>): DraftForm<F>

  /**
   * Remove the value given, or the choice to leave the field empty, at a
   * schema-qualified field or annex path, so the declared default applies
   * again while the field applies.
   * @throws Error if the path is not present in the form definition.
   */
  reset(path: FormPath<F>): DraftForm<F>

  /**
   * Compute the full fill state: open/blocked/done items, candidates, summary.
   */
  getFillState(options?: FillTargetOptions): FillState

  /**
   * Describe every target that is open now, for a filler that supplies them in
   * one batch, with the count that waits behind unfilled answers.
   */
  getFillBatch(options?: { layer?: string }): FillBatch

  /**
   * Get the next recommended fill target, or null if all required are done.
   */
  getNextFillTarget(options?: FillTargetOptions): FillTarget | null

  /**
   * Get available fill targets in dependency order, required before optional by default.
   */
  getAvailableFillTargets(options?: FillTargetOptions): FillTarget[]

  // Layer Management
  setTargetLayer<K extends keyof F['layers'] & string>(layer: K): DraftForm<F>

  // Phase Transitions (draft → signable)
  /**
   * Freeze the data and allow signatures. The whole form must be complete,
   * also when the draft was filled for named roles (`context.as`), unless
   * `partial` is set.
   */
  prepareForSigning(options?: PrepareForSigningOptions): SignableForm<F>
  /**
   * Freeze the data, write the canonical PDF and record both. The whole form
   * must be complete, also when the draft was filled for named roles
   * (`context.as`), unless `partial` is set.
   */
  seal(options?: SealOptions): Promise<SignableForm<F>>

  /**
   * Resolve the signature map and the exact converted PDF it describes,
   * without flattening, hashing, or changing phase. Requires a layer that
   * declares signature slots (`signatures`). `seal()` runs the same plan on
   * such a layer, so the two agree on every slot and every refusal.
   *
   * @throws {SealConfigError} for any configuration failure, before anything renders.
   */
  prepareSeal(options?: SealOptions): Promise<SealPreparation>

  // Formal signing helpers (always false in draft)
  readonly isFormal: false
  getSignerForField(fieldId: string): undefined
  getFieldsForSigner(signerId: string): []

  // Clone
  clone(): DraftForm<F>
}

/**
 * Signable phase - can capture signatures, add witnesses, attestations
 */
export interface SignableForm<F extends Form> extends RuntimeFormBase<F> {
  /** Phase discriminator */
  readonly phase: 'signable'

  /** Signature captures */
  readonly captures: SignatureCapture[]

  /** Declared witnesses */
  readonly witnesses: WitnessParty[]

  /** Witness attestations */
  readonly attestations: Attestation[]

  /** No execution timestamp in signable */
  readonly executedAt: undefined

  /** Signing field coordinates (when formal) */
  readonly signatureMap: SigningField[] | undefined

  /** SHA-256 hash of canonical PDF (when formal) */
  readonly canonicalPdfHash: string | undefined
  /** Exact flattened PDF bytes covered by canonicalPdfHash. */
  readonly canonicalPdfBytes: Uint8Array | undefined
  /**
   * What the seal recorded about the definition it sealed (when sealed): its
   * content hash, the SDK version, `migratedFrom`, and what the hash does not
   * cover, with the hash of the sealed record beside it.
   */
  readonly integrity: SealIntegrity | undefined
  /**
   * What the seal reported without failing, as `prepareSeal` does. Empty on a
   * form that was not sealed, and on one loaded from JSON, which does not
   * keep it.
   */
  readonly sealWarnings: readonly string[]

  // Capture Methods
  captureSignature(
    role: string,
    partyId: string,
    signerId: string,
    locationId: string,
    options?: CaptureOptions,
  ): SignableForm<F>
  captureInitials(
    role: string,
    partyId: string,
    signerId: string,
    locationId: string,
    options?: CaptureOptions,
  ): SignableForm<F>
  captureCapacity(
    role: string,
    partyId: string,
    signerId: string,
    locationId: string,
    text: string,
    options?: Omit<CaptureOptions, 'text'>,
  ): SignableForm<F>
  capturePrintedName(
    role: string,
    partyId: string,
    signerId: string,
    locationId: string,
    text: string,
    options?: Omit<CaptureOptions, 'text'>,
  ): SignableForm<F>
  getCapture(
    role: string,
    partyId: string,
    signerId: string,
    locationId: string,
    type: 'signature' | 'initials' | 'capacity' | 'printed_name',
  ): SignatureCapture | undefined
  getCapturesForLocation(locationId: string): SignatureCapture[]
  getCapturesForParty(roleId: string, partyId: string): SignatureCapture[]
  getCapturesForSigner(signerId: string): SignatureCapture[]

  // Witness Methods
  getWitness(witnessId: string): WitnessParty | undefined
  hasWitness(witnessId: string): boolean
  addWitness(witness: WitnessParty): SignableForm<F>

  // Attestation Methods
  getAttestationsByWitness(witnessId: string): Attestation[]
  getAttestationsForParty<R extends PartyRoleKeys<F>>(roleId: R, partyId: string, signerId?: string): Attestation[]
  addAttestation(attestation: Attestation): SignableForm<F>

  /**
   * Retarget an unsealed signable form. Throws once the form is sealed:
   * canonicalPdfHash and signatureMap cover the sealed layer only.
   */
  setTargetLayer<K extends keyof F['layers'] & string>(layer: K): SignableForm<F>

  /**
   * Move to the executed phase. On a sealed form, throws listing each
   * signatureMap slot (other than `required: false` and date_signed) that
   * has no capture.
   */
  finalize(): ExecutedForm<F>

  // Formal signing helpers
  readonly isFormal: boolean
  getSignerForField(fieldId: string): Signer | undefined
  getFieldsForSigner(signerId: string): SigningField[]

  // Clone
  clone(): SignableForm<F>
}

/**
 * Executed phase - immutable, read-only
 */
export interface ExecutedForm<F extends Form> extends RuntimeFormBase<F> {
  /** Phase discriminator */
  readonly phase: 'executed'

  /** Signature captures */
  readonly captures: SignatureCapture[]

  /** Declared witnesses */
  readonly witnesses: WitnessParty[]

  /** Witness attestations */
  readonly attestations: Attestation[]

  /** Execution timestamp (always defined) */
  readonly executedAt: string

  /** Signing field coordinates (when formal) */
  readonly signatureMap: SigningField[] | undefined

  /** SHA-256 hash of canonical PDF (when formal) */
  readonly canonicalPdfHash: string | undefined
  readonly canonicalPdfBytes: Uint8Array | undefined
  /** What the seal recorded about the definition it sealed (when sealed). */
  readonly integrity: SealIntegrity | undefined

  // Capture read-only access
  getCapture(
    role: string,
    partyId: string,
    signerId: string,
    locationId: string,
    type: 'signature' | 'initials' | 'capacity' | 'printed_name',
  ): SignatureCapture | undefined
  getCapturesForLocation(locationId: string): SignatureCapture[]
  getCapturesForParty(roleId: string, partyId: string): SignatureCapture[]
  getCapturesForSigner(signerId: string): SignatureCapture[]

  // Witness read-only access
  getWitness(witnessId: string): WitnessParty | undefined
  hasWitness(witnessId: string): boolean

  // Attestation read-only access
  getAttestationsByWitness(witnessId: string): Attestation[]
  getAttestationsForParty<R extends PartyRoleKeys<F>>(roleId: R, partyId: string, signerId?: string): Attestation[]

  // Formal signing helpers
  readonly isFormal: boolean
  getSignerForField(fieldId: string): Signer | undefined
  getFieldsForSigner(signerId: string): SigningField[]

  // Clone
  clone(): ExecutedForm<F>
}

/**
 * RuntimeForm - discriminated union of all phases
 */
export type RuntimeForm<F extends Form> = DraftForm<F> | SignableForm<F> | ExecutedForm<F>

// ============================================================================
// Constants
// ============================================================================

/** A Map snapshot whose mutators cannot alter a runtime state's public view. */
class RuntimeStateMap<K, V> extends Map<K, V> {
  constructor(entries: Iterable<readonly [K, V]>) {
    super()
    for (const [key, value] of entries) Map.prototype.set.call(this, key, value)
  }

  set(): this {
    throw new TypeError('Runtime state snapshots are read-only')
  }

  delete(): boolean {
    throw new TypeError('Runtime state snapshots are read-only')
  }

  clear(): void {
    throw new TypeError('Runtime state snapshots are read-only')
  }
}

// ============================================================================
// RuntimeForm Factory
// ============================================================================

interface RuntimeFormConfigBase<F extends Form> {
  form: F
  fields: Record<string, unknown>
  parties: Record<string, RuntimeParty | RuntimeParty[]>
  annexes: Record<string, Attachment>
  signers: Record<string, Signer>
  signatories: Record<string, Record<string, PartySignatory[]>>
  targetLayer: string
  /**
   * Reads the bytes of file-backed layers. Bound when the form is
   * constructed and spread forward by every mutator, so a form that renders
   * or seals a file-backed layer keeps that ability through every
   * transition. See `ArtifactInstanceOptions`.
   */
  resolver?: Resolver
  /** The print profiles the form was loaded with, which the render check reads. */
  print: FormPrint
  origin?: DefinitionOrigin<F>
  captures?: SignatureCapture[]
  witnesses?: WitnessParty[]
  attestations?: Attestation[]
  signatureMap?: SigningField[]
  canonicalPdfHash?: string
  canonicalPdfBytes?: Uint8Array
  integrity?: SealIntegrity
  sealWarnings?: string[]
  context: RuntimeContext
}

interface RuntimeFormConfigDraft<F extends Form> extends RuntimeFormConfigBase<F> {
  phase: 'draft'
  executedAt?: undefined
}

interface RuntimeFormConfigSignable<F extends Form> extends RuntimeFormConfigBase<F> {
  phase: 'signable'
  executedAt?: undefined
}

interface RuntimeFormConfigExecuted<F extends Form> extends RuntimeFormConfigBase<F> {
  phase: 'executed'
  executedAt: string
}

type RuntimeFormConfig<F extends Form> =
  RuntimeFormConfigDraft<F> | RuntimeFormConfigSignable<F> | RuntimeFormConfigExecuted<F>

/** A sealed document: its flattened bytes and their hash. */
interface CanonicalPdf {
  canonicalPdfBytes: Uint8Array
  canonicalPdfHash: string
}

async function sealedRecordHash(record: SealedRecord, definition: DefinitionIntegrity): Promise<string> {
  try {
    return await recordHashOf(record, definition)
  } catch (error) {
    if (!(error instanceof TypeError)) throw error
    const problem = `the form data has no canonical JSON form: ${error.message}`
    throw new SealConfigError(`Cannot seal: ${problem}`, [problem])
  }
}

/** Flattens a converted PDF into the canonical document and hashes it. */
async function canonicalizePdf(pdf: Uint8Array): Promise<CanonicalPdf> {
  const canonicalPdfBytes = await flattenPdf(pdf)
  return { canonicalPdfBytes, canonicalPdfHash: await digestOf(canonicalPdfBytes) }
}

/**
 * Sealed PDF byte buffers that a runtime owns. A sealed PDF is immutable, and
 * an owned buffer is never mutated or exposed (the public getter returns a
 * detached copy), so every instance derived from it, by clone or by a phase
 * transition, shares the one buffer instead of copying it.
 */
const ownedCanonicalPdfBytes = new WeakSet<Uint8Array>()

function ownCanonicalPdfBytes(bytes: Uint8Array): Uint8Array {
  if (ownedCanonicalPdfBytes.has(bytes)) return bytes
  const owned = deepClone(bytes)
  ownedCanonicalPdfBytes.add(owned)
  return owned
}

/**
 * The `FormData` a definition-level render hands its renderer.
 *
 * `data` is a `FormData`: field values under `fields`, with `parties`,
 * `annexes` and `defs` beside them, the shape a filled form's render passes.
 * Nothing is hoisted out of `fields`, so a field may take any id. A payload
 * with no `fields` record is refused rather than guessed at.
 */
function renderPayload(data: FormData | undefined): FormData {
  if (data === undefined) return { fields: {} }
  const fields = (data as { fields?: unknown }).fields
  if (typeof fields !== 'object' || fields === null || Array.isArray(fields)) {
    throw new TypeError(
      'render `data` must be FormData: field values under `fields`, with `parties`, `annexes` and `defs` beside them.',
    )
  }
  if (data.parties === undefined) return data
  return { ...data, parties: partiesForRender(data.parties, data.signatories, data.signers) }
}

type RenderSignatory = PartySignatory & { signer: Signer; _role: string; _partyId: string }
type RenderParty = RuntimeParty & { _role: string; signatories: RenderSignatory[] }

/**
 * The parties a renderer reads: each with its `<role>-<index>` id, its role
 * and its resolved signatories, which a signature mark needs to name its
 * signer. A definition's render and a filled form's render both pass these.
 */
function partiesForRender(
  parties: Record<string, RuntimeParty | RuntimeParty[]>,
  signatories: FormData['signatories'] = {},
  signers: Record<string, Signer> = {},
): Record<string, RenderParty | RenderParty[]> {
  const forRender = (party: RuntimeParty, role: string, index: number): RenderParty => {
    const id = party.id ?? `${role}-${index}`
    return {
      ...party,
      id,
      _role: role,
      signatories: (ownValue(ownValue(signatories, role) ?? {}, id) ?? []).map((signatory) => ({
        ...signatory,
        signer: ownValue(signers, signatory.signerId)!,
        _role: role,
        _partyId: id,
      })),
    }
  }
  return Object.fromEntries(
    Object.entries(parties)
      .filter(([, value]) => value != null)
      .map(([role, value]) => [
        role,
        Array.isArray(value) ? value.map((party, index) => forRender(party, role, index)) : forRender(value, role, 0),
      ]),
  )
}

function withComputedDefs(formDef: Form, data: FormData): FormData {
  if (data.defs !== undefined || formDef.defs === undefined) return data
  const state = runtimeStateFrom(
    evaluateFormDefs(formDef, {
      fields: data.fields,
      parties: (data.parties ?? {}) as Record<string, Party | Party[]>,
      signing: signingStateOf(data.captures ?? [], [], data.signatories),
    }),
  )
  if (state.defsValues.size === 0) return data
  return { ...data, defs: Object.fromEntries(state.defsValues) }
}

/**
 * Creates a RuntimeForm object (replaces DraftForm, SignableForm, ExecutedForm classes)
 * Uses function overloads for correct return type narrowing.
 */
function createRuntimeForm<F extends Form>(config: RuntimeFormConfigDraft<F>): DraftForm<F>
function createRuntimeForm<F extends Form>(config: RuntimeFormConfigSignable<F>): SignableForm<F>
function createRuntimeForm<F extends Form>(config: RuntimeFormConfigExecuted<F>): ExecutedForm<F>
function createRuntimeForm<F extends Form>(config: RuntimeFormConfig<F>): RuntimeForm<F>
function createRuntimeForm<F extends Form>(config: RuntimeFormConfig<F>): RuntimeForm<F> {
  const {
    form: formDef,
    fields: fieldsInput,
    parties: partiesInput,
    annexes: annexesInput,
    signers: signersInput,
    signatories: signatoriesInput,
    targetLayer,
    resolver,
    print,
    phase,
    captures: capturesInput,
    witnesses: witnessesInput,
    attestations: attestationsInput,
    executedAt,
    signatureMap: signatureMapInput,
    canonicalPdfHash,
    canonicalPdfBytes: canonicalPdfBytesInput,
    integrity: integrityInput,
    sealWarnings = [],
    context,
    origin,
  } = config
  adoptRuntimeDefinition(formDef)
  const storedForm = (): F => storedDefinition(origin, formDef)

  // Runtime state is owned by the instance. Guarded mutation methods create a
  // new instance, so cloning at this boundary prevents aliases from the
  // caller's input or a previous instance from bypassing those methods.
  const givenFields = deepClone(fieldsInput)
  const partyValues = deepClone(partiesInput)
  const annexValues = deepClone(annexesInput)
  const signerValues = deepClone(signersInput)
  const signatoryValues = deepClone(signatoriesInput)
  const captures = deepClone(capturesInput ?? [])
  const witnesses = deepClone(witnessesInput ?? [])
  const attestations = deepClone(attestationsInput ?? [])
  const signatureMap = signatureMapInput === undefined ? undefined : deepClone(signatureMapInput)
  const canonicalPdfBytes =
    canonicalPdfBytesInput === undefined ? undefined : ownCanonicalPdfBytes(canonicalPdfBytesInput)
  const integrity = integrityInput === undefined ? undefined : deepClone(integrityInput)
  const effective =
    phase === 'draft'
      ? effectiveFieldValues(formDef, givenFields, {
          parties: partyValues,
          witnesses,
          signing: signingStateOf(captures, attestations, signatoryValues),
          context,
        })
      : { fields: givenFields, stored: givenFields, defaulted: [] }
  const fieldValues = effective.fields
  config = {
    ...config,
    fields: givenFields,
    parties: partyValues,
    annexes: annexValues,
    signers: signerValues,
    signatories: signatoryValues,
    captures,
    witnesses,
    attestations,
    signatureMap,
    canonicalPdfBytes,
    integrity,
  } as RuntimeFormConfig<F>

  // These views are detached from the closure state and frozen deeply where
  // the value type permits it. Internal rendering, validation, and transitions
  // continue to use the private values above.
  const fieldsView = deepReadonlyClone(fieldValues)
  const givenFieldsView = phase === 'draft' ? deepReadonlyClone(givenFields) : fieldsView
  const partiesView = deepReadonlyClone(partyValues)
  const annexesView = deepReadonlyClone(annexValues)
  const signersView = deepReadonlyClone(signerValues)
  const signatoriesView = deepReadonlyClone(signatoryValues)
  const capturesView = deepReadonlyClone(captures)
  const witnessesView = deepReadonlyClone(witnesses)
  const attestationsView = deepReadonlyClone(attestations)
  const signatureMapView = signatureMap === undefined ? undefined : deepReadonlyClone(signatureMap)
  const integrityView = integrity === undefined ? undefined : deepReadonlyClone(integrity)
  // Made on first read, so a clone or transition copies no bytes until a
  // caller asks for them.
  let canonicalPdfBytesView: Uint8Array | undefined
  const contextView = deepReadonlyClone(context)

  // Cached runtime state
  let _runtimeState: FormRuntimeState | null = null
  let _runtimeStateView: FormRuntimeState | null = null

  // Helper functions
  const validateRoleId = (roleId: string): void => {
    const formParties = formDef.parties ?? {}
    if (!Object.hasOwn(formParties, roleId)) {
      const validRoles = Object.keys(formParties)
      throw new Error(`Role "${roleId}" not found in form. Valid roles: ${validRoles.join(', ') || 'none'}`)
    }
  }

  const getPartiesInternal = (roleId: string): RuntimeParty[] => partiesOfRole(partyValues, roleId)

  /**
   * Validate a role's parties and give each its `<role>-<index>` id, so every
   * party a form holds carries the id signatories and captures reference.
   */
  const normalizeRoleParties = (roleId: string, value: unknown): RuntimeParty | RuntimeParty[] => {
    const result = validateProgressivePartiesPatch(formDef, { [roleId]: value })
    if (!result.success) throw new FormValidationError(result.errors)
    return result.value[roleId]!
  }

  const withParties = (parties: Record<string, RuntimeParty | RuntimeParty[]>) => ({
    parties,
    signatories: signatoriesOfUnchangedParties(signatoryValues, partyValues, parties),
  })

  const ensureDraft = (operation: string): void => {
    if (phase !== 'draft') {
      throw new Error(`Cannot ${operation}: form is in ${phase} phase (only draft phase allows modifications)`)
    }
  }

  const withGivenChange = (path: string, empty: boolean): DraftForm<F> => {
    const resolved = resolveFormPath(formDef, path)
    let nextFields = deepClone(givenFields)
    const nextAnnexes = deepClone(annexValues)
    const last = resolved.segments[resolved.segments.length - 1]
    if (empty && resolved.section === 'fields' && typeof last === 'string') {
      nextFields = withEmpties(nextFields, [fieldKeyOf(resolved.segments)])
    } else {
      deleteValueAtPath(resolved.section === 'fields' ? nextFields : nextAnnexes, resolved.segments)
    }
    return createRuntimeForm({
      ...config,
      fields: nextFields,
      annexes: nextAnnexes,
      phase: 'draft',
      executedAt: undefined,
    })
  }

  const ensureSignable = (operation: string): void => {
    if (phase !== 'signable') {
      throw new Error(`Cannot ${operation}: form is in ${phase} phase (only signable phase allows this)`)
    }
  }

  const signingState: SigningState = {
    form: formDef,
    parties: partyValues,
    signers: signerValues,
    signatories: signatoryValues,
    signatureMap,
    captures,
    witnesses,
    attestations,
  }

  const refuse = (operation: string, problem: string | undefined): void => {
    if (problem !== undefined) throw new Error(`Cannot ${operation}: ${problem}`)
  }

  const withCapture = (operation: string, capture: SignatureCapture): RuntimeForm<F> => {
    ensureSignable(operation)
    refuse(operation, captureProblem(signingState, capture))
    return createRuntimeForm({ ...config, captures: [...captures, capture] })
  }

  /**
   * Rejects finalizing a formal form while a required signatureMap slot has
   * no capture. A slot counts as captured when a capture has its locationId,
   * signerId, and type. date_signed slots are stamped by the signing act,
   * not captured, so they are not checked.
   */
  const ensureRequiredSlotsCaptured = (): void => {
    if (signatureMap !== undefined && canonicalPdfHash !== undefined) {
      const missing = signatureMap.filter(
        (field) =>
          field.required !== false &&
          field.type !== 'date_signed' &&
          !captures.some((c) => c.locationId === field.id && c.signerId === field.signerId && c.type === field.type),
      )
      if (missing.length > 0) {
        const list = missing.map((field) => `"${field.id}" (${field.type}, signer "${field.signerId}")`).join(', ')
        throw new Error(`Cannot finalize: required signing slots have no capture: ${list}`)
      }
    }
    if (!runtime.getOverallSignatureStatus().complete) {
      throw new Error('Cannot finalize: required signatures, witnesses, or notary attestations are incomplete')
    }
  }

  const getRuntimeState = (): FormRuntimeState => {
    if (!_runtimeState) {
      const result = evaluateFormDefs(formDef, {
        fields: fieldValues,
        parties: partyValues,
        witnesses,
        signing: signingStateOf(captures, attestations, signatoryValues),
        context,
      })
      _runtimeState = runtimeStateFrom(result)
    }
    return _runtimeState
  }

  const getRuntimeStateView = (): FormRuntimeState => {
    if (!_runtimeStateView) {
      const state = getRuntimeState()
      _runtimeStateView = {
        fields: new RuntimeStateMap(
          [...state.fields].map(([fieldId, fieldState]) => [fieldId, deepReadonlyClone(fieldState)] as const),
        ),
        annexes: new RuntimeStateMap(
          [...state.annexes].map(([annexId, annexState]) => [annexId, deepReadonlyClone(annexState)] as const),
        ),
        defsValues: new RuntimeStateMap(
          [...state.defsValues].map(([key, value]) => [key, deepReadonlyClone(value)] as const),
        ),
        resolved: state.resolved,
        issues: deepReadonlyClone(state.issues),
      }
    }
    return _runtimeStateView
  }

  /**
   * The runtime `FormData` a render reads, and the expression context its
   * templates read: `fields` holds field values and nothing else, and
   * parties (with the signing records their marks are placed for),
   * annexes, signers, captures and computed values travel beside it.
   */
  const renderPayload = (): { data: FormData; expressions: RendererExpressions } => {
    const augmentedParties = partiesForRender(partyValues, signatoryValues, signerValues)
    const defsValuesObj: Record<string, unknown> = {}
    for (const [k, v] of getRuntimeState().defsValues) {
      defsValuesObj[k] = v
    }
    const data: FormData = {
      fields: { ...fieldValues },
      ...(Object.keys(augmentedParties).length > 0 && { parties: augmentedParties }),
      ...(Object.keys(annexValues).length > 0 && { annexes: annexValues as Record<string, Attachment> }),
      ...(Object.keys(signerValues).length > 0 && { signers: signerValues }),
      ...(captures.length > 0 && { captures }),
      ...(Object.keys(defsValuesObj).length > 0 && { defs: defsValuesObj }),
    }
    const expressions = {
      context: buildTemplateExpressionContext(
        formDef,
        {
          fields: fieldValues,
          parties: partyValues,
          witnesses,
          signing: signingStateOf(captures, attestations, signatoryValues),
          context,
        },
        augmentedParties,
      ),
    }
    return { data, expressions }
  }

  const withUnderNo = (state: Omit<FillState, 'underNo'>, runtimeState: FormRuntimeState): FillState =>
    withValuesUnderNo(formDef, state, runtimeState, {
      fields: fieldValues,
      parties: partyValues,
      witnesses,
      context,
    })

  const withLayerFit = (state: FillState, requested: string | undefined): FillState => {
    const layer = fillLayer(print, targetLayer, requested)
    if (layer === undefined) return state
    const { data, expressions } = renderPayload()
    return withFillBoxes(
      formDef,
      state,
      fillBoxes(layer, layerCapacities(print, layer)),
      fitWarnings(print, layer, data, expressions),
    )
  }

  // ============================================================================
  // Seal planning: the one pipeline behind prepareSeal and seal
  // ============================================================================

  /** The request a SealAdapter converts, for this form's current values. */
  const sealingRequest = (anchorFields: SigningField[] = []): SealingRequest<F> => ({
    form: formDef,
    fields: fieldValues,
    parties: partyValues,
    signers: signerValues,
    signatories: signatoryValues,
    targetLayer,
    ...(anchorFields.length > 0 && { anchorFields }),
  })

  /** Runs one render of the target layer with the renderer the seal chose. */
  const renderSealPass = (options: SealOptions) => (renderer: SealRenderer) =>
    runtime.render<string | Uint8Array>({ renderer, layer: targetLayer, formatter: options.formatter })

  /** Converts one rendered pass to PDF through the caller's adapter. */
  const convertSealPass =
    (options: SealOptions, request: SealingRequest<F>, layerSpec: Layer) =>
    async (content: string | Uint8Array): Promise<Uint8Array> =>
      (await options.adapter!.convert({ ...request, document: { content, mimeType: layerSpec.mimeType } })).pdf

  const assertComplete = (): void => {
    const validation = runtime.validate()
    if (validation.errors.length > 0) throw new FormValidationError(validation.errors)
    if (!validation.rules.valid) throw new FormRuleViolationError(validation.rules)
  }

  const formToSign = (options: { partial?: boolean }): DraftForm<F> => {
    if (context.as === undefined || options.partial) return runtime as unknown as DraftForm<F>
    const whole = createRuntimeForm<F>({
      ...config,
      phase: 'draft',
      executedAt: undefined,
      context: { asOf: context.asOf },
    })
    const { errors } = whole.validate()
    if (errors.length === 0) return whole
    const roles = context.as.map((role) => `"${role}"`).join(', ')
    throw new FormValidationError([
      ...errors,
      {
        field: 'context.as',
        message:
          `This draft was filled for ${roles} only, and signing checks the whole form. ` +
          'Fill the other roles, or pass { partial: true } to sign what these roles answer',
      },
    ])
  }

  /**
   * What both seal entry points check first: the form is complete and the
   * target layer exists.
   *
   * @throws {FormValidationError} when a value is missing or invalid.
   * @throws {FormRuleViolationError} when an error-severity rule fails.
   * @throws {SealConfigError} when the target layer is missing.
   */
  const sealTarget = (
    options: SealOptions,
    verb: string,
  ): { layerSpec: Layer; sealRenderer: SealRenderer | undefined } => {
    assertComplete()
    const layerSpec = ownValue(formDef.layers, targetLayer)
    if (!layerSpec) {
      const problem = `target layer "${targetLayer}" was not found`
      throw new SealConfigError(`Cannot ${verb}: ${problem}`, [problem])
    }
    return { layerSpec, sealRenderer: selectSealRenderer(layerSpec, options.renderers) }
  }

  /**
   * Refuses a layer that cannot reach a PDF. A PDF layer is one already; a
   * layer whose registered renderer writes the PDF needs nothing more; every
   * other layer needs an adapter to convert it. Runs after the checks that
   * name a more specific authoring problem.
   *
   * @throws {SealConfigError} naming the missing converter.
   */
  const requireConverter = (
    options: SealOptions,
    layerSpec: Layer,
    sealRenderer: SealRenderer | undefined,
    verb: string,
  ): void => {
    if (layerSpec.mimeType === 'application/pdf' || options.adapter || sealRenderer) return
    throw new SealConfigError(
      `Cannot ${verb} ${layerSpec.mimeType} without a converter. Pass a SealAdapter (adapter option); ` +
        'PDF layers seal locally, and a layer whose registered renderer writes the PDF needs none.',
      ['missing converter'],
    )
  }

  /**
   * Plans a slot layer's signatures and renders the PDF they describe.
   *
   * `prepareSeal` returns this; `seal` flattens and hashes it. Because both
   * run it, they agree on every slot, every placement, and every refusal.
   *
   * @throws {SealConfigError} when a slot cannot be planned or placed.
   * @throws {LocateError} when a flow marker is not found.
   */
  const planSlots = async (
    options: SealOptions,
    layerSpec: Layer & { signatures: Record<string, SignatureSlot> },
    sealRenderer: SealRenderer | undefined,
    verb: string,
  ): Promise<SealPreparation> => {
    requireConverter(options, layerSpec, sealRenderer, verb)
    const slots = layerSpec.signatures
    const plan = buildSlotPlan({ formDef, slots, partyValues, signatoryValues })
    if (plan.flow.length > 0) {
      const problems: string[] = []
      for (const field of plan.flow) {
        if (field.type !== 'signature' && field.type !== 'initials') {
          problems.push(
            `slot "${field.id}" has placement 'flow' with type "${field.type}"; flow supports signature and initials`,
          )
        }
      }
      if (layerSpec.mimeType === 'application/pdf') {
        problems.push("'flow' placement needs a text-template layer; PDF layers use absolute or anchor placement")
      }
      // An override is opaque: core cannot inject a marker into it. A
      // registered renderer is not — it is handed the markers and draws
      // them itself — so the incompatibility is the override's alone.
      if (options.renderer && !sealRenderer) {
        problems.push(
          "'flow' placement is incompatible with a custom renderer override; core must inject markers during rendering",
        )
      }
      if (problems.length > 0) {
        throw new SealConfigError(`Cannot ${verb}: ${problems.join('; ')}`, problems)
      }
    }

    const pass = createSealPass({
      layerSpec,
      flow: plan.flow.length > 0,
      sealRenderer,
      markers: signingMarkersFor(slots, plan.flow),
      textRenderer: (withMarkers) =>
        createLayerRenderer({ textSignatureOptions: flowTextSignatureOptions(plan.flow, withMarkers) }),
      override: options.renderer,
      renderers: options.renderers,
      render: renderSealPass(options),
      convert: convertSealPass(options, sealingRequest(plan.anchors.map((entry) => entry.field)), layerSpec),
    })

    const provenance: Record<string, PlacementProvenance> = {}
    const map: SigningField[] = [...plan.resolved]
    for (const field of plan.resolved) provenance[field.id] = 'declared'
    let pdf: Uint8Array

    if (layerSpec.mimeType === 'application/pdf') {
      const document = await pass.render(false)
      if (typeof document === 'string') throw new Error('PDF renderer returned text instead of binary content.')
      pdf = document
    } else if (plan.flow.length > 0) {
      // Flow placement renders twice; see resolveFlowPlacements.
      const placements = await resolveFlowPlacements(pass, plan.flow)
      for (const field of placements.flowResolved) {
        map.push(field)
        provenance[field.id] = 'marker'
      }
      pdf = placements.cleanPdf
    } else {
      pdf = await pass.pdf(false)
    }

    if (plan.anchors.length > 0) {
      const slotLocator = options.locate ?? { locate: locatePlacements }
      const hits = await slotLocator.locate(
        pdf,
        plan.anchors.map((entry) => ({
          id: entry.field.id,
          kind: 'anchor' as const,
          text: entry.text,
          ...(entry.occurrence !== undefined && { occurrence: entry.occurrence }),
        })),
      )
      const hitsById = new Map(hits.map((hit) => [hit.id, hit]))
      for (const entry of plan.anchors) {
        const hit = hitsById.get(entry.field.id)
        if (!hit) throw new Error(`Locator did not resolve anchor slot "${entry.field.id}".`)
        map.push({ ...entry.field, page: hit.page, x: hit.x + entry.offsetX, y: hit.y + entry.offsetY })
        provenance[entry.field.id] = 'anchor'
      }
    }
    map.sort((a, b) => a.signerIndex - b.signerIndex)

    return { pdf, signatureMap: map, provenance, warnings: [...plan.skipped, ...plan.unplaced] }
  }

  // Note: This object is typed as a union to allow all methods to be defined.
  // The overloads on createRuntimeForm ensure consumers get the correct phase-specific type.
  // Runtime checks (ensureDraft, ensureSignable) enforce correct behavior.
  const runtime = {
    phase,
    form: formDef,
    targetLayer,
    migratedFrom: origin?.migratedFrom,
    contentHash(): Promise<string> {
      return contentHashOf(storedForm())
    },
    get fields() {
      return fieldsView
    },
    get givenFields() {
      return givenFieldsView
    },
    get parties() {
      return partiesView
    },
    get context() {
      return contextView
    },
    get annexes() {
      return annexesView
    },
    get signers() {
      return signersView
    },
    get signatories() {
      return signatoriesView
    },
    get captures() {
      return capturesView
    },
    get witnesses() {
      return witnessesView
    },
    get attestations() {
      return attestationsView
    },
    executedAt,
    get signatureMap() {
      return signatureMapView
    },
    canonicalPdfHash,
    integrity: integrityView,
    sealWarnings: Object.freeze([...sealWarnings]),
    get canonicalPdfBytes() {
      if (canonicalPdfBytes === undefined) return undefined
      canonicalPdfBytesView ??= deepReadonlyClone(canonicalPdfBytes)
      return canonicalPdfBytesView
    },

    // Convenience getters
    get name() {
      return formDef.name
    },
    get version() {
      return formDef.version
    },
    get title() {
      return formDef.title
    },

    // ============================================================================
    // Field Access
    // ============================================================================

    getField<K extends FieldKeys<F>>(fieldId: K): ExtractFields<F>[K] | undefined {
      return ownValue(fieldsView, fieldId) as ExtractFields<F>[K] | undefined
    },

    getAllFields(): ExtractFields<F> {
      return fieldsView as ExtractFields<F>
    },

    // ============================================================================
    // Party Access
    // ============================================================================

    getParty<R extends PartyRoleKeys<F>>(roleId: R): RuntimeParty | RuntimeParty[] | undefined {
      validateRoleId(roleId)
      return partiesView[roleId]
    },

    getParties<R extends PartyRoleKeys<F>>(roleId: R): RuntimeParty[] {
      validateRoleId(roleId)
      const parties = partiesView[roleId]
      return deepReadonlyClone(Array.isArray(parties) ? parties : parties ? [parties] : [])
    },

    getPartyCount<R extends PartyRoleKeys<F>>(roleId: R): number {
      validateRoleId(roleId)
      return getPartiesInternal(roleId).length
    },

    // ============================================================================
    // Party Mutation (draft only)
    // ============================================================================

    setParty<R extends PartyRoleKeys<F>>(roleId: R, party: Party | Party[]): RuntimeForm<F> {
      ensureDraft('setParty')
      validateRoleId(roleId)
      return createRuntimeForm({
        ...config,
        ...withParties({ ...partyValues, [roleId]: normalizeRoleParties(roleId, party) }),
      })
    },

    addParty<R extends PartyRoleKeys<F>>(roleId: R, party: Party): RuntimeForm<F> {
      ensureDraft('addParty')
      validateRoleId(roleId)
      const currentParties = getPartiesInternal(roleId)
      const max = formDef.parties?.[roleId]?.max ?? 1
      if (max <= 1 && currentParties.length > 0) {
        throw new Error(
          `Cannot addParty: role "${roleId}" accepts a single party and already has one. Use setParty to replace it.`,
        )
      }
      const nextParties = [...currentParties, party]
      return createRuntimeForm({
        ...config,
        ...withParties({
          ...partyValues,
          [roleId]: normalizeRoleParties(roleId, max > 1 ? nextParties : nextParties[0]),
        }),
      })
    },

    removeParty<R extends PartyRoleKeys<F>>(roleId: R, index: number): RuntimeForm<F> {
      ensureDraft('removeParty')
      validateRoleId(roleId)
      const currentParties = getPartiesInternal(roleId)

      if (!Number.isInteger(index) || index < 0 || index >= currentParties.length) {
        throw new Error(
          `Invalid party index ${index} for role "${roleId}". Valid indices: 0-${currentParties.length - 1}`,
        )
      }

      // Later parties move down one index, so each takes the id of its new
      // position and brings its signatories along.
      const remaining = currentParties
        .filter((_, partyIndex) => partyIndex !== index)
        .map(({ id: _id, ...party }) => party)
      const newPartiesRecord = { ...partyValues }
      if (remaining.length === 0) {
        delete newPartiesRecord[roleId]
      } else {
        newPartiesRecord[roleId] = normalizeRoleParties(roleId, remaining)
      }

      const newSignatories = { ...signatoryValues }
      const roleSignatories = signatoryValues[roleId]
      if (roleSignatories) {
        const partyIds = new Set(currentParties.map((party) => party.id))
        const movedSignatories: Record<string, PartySignatory[]> = {}
        for (const [partyId, signatories] of Object.entries(roleSignatories)) {
          if (!partyIds.has(partyId)) movedSignatories[partyId] = signatories
        }
        currentParties.forEach((party, partyIndex) => {
          if (partyIndex === index) return
          const signatories = roleSignatories[party.id]
          if (!signatories) return
          const newIndex = partyIndex < index ? partyIndex : partyIndex - 1
          movedSignatories[`${roleId}-${newIndex}`] = signatories
        })
        if (Object.keys(movedSignatories).length === 0) {
          delete newSignatories[roleId]
        } else {
          newSignatories[roleId] = movedSignatories
        }
      }

      return createRuntimeForm({
        ...config,
        parties: newPartiesRecord,
        signatories: newSignatories,
      })
    },

    // ============================================================================
    // Signer Access/Mutation
    // ============================================================================

    getSigner(signerId: string): Signer | undefined {
      return ownValue(signersView, signerId)
    },

    hasSigner(signerId: string): boolean {
      return ownValue(signerValues, signerId) !== undefined
    },

    getSignerAdoptedSignature(signerId: string): AdoptedSignature | undefined {
      return ownValue(signersView, signerId)?.adopted?.signature
    },

    addSigner(signerId: string, signer: Signer): RuntimeForm<F> {
      ensureDraft('addSigner')
      if (ownValue(signerValues, signerId)) {
        throw new Error(`Signer with ID "${signerId}" already exists`)
      }
      refuse('addSigner', signerProblem(signerId, signer))
      return createRuntimeForm({
        ...config,
        signers: { ...signerValues, [signerId]: signer },
      })
    },

    removeSigner(signerId: string): RuntimeForm<F> {
      ensureDraft('removeSigner')
      const newSigners = { ...signerValues }
      delete newSigners[signerId]

      // Remove signatories referencing this signer
      const newSignatories: Record<string, Record<string, PartySignatory[]>> = {}
      for (const [roleId, roleSignatories] of Object.entries(signatoryValues)) {
        newSignatories[roleId] = {}
        for (const [partyId, signatoryList] of Object.entries(roleSignatories)) {
          const filtered = signatoryList.filter((s) => s.signerId !== signerId)
          if (filtered.length > 0) {
            newSignatories[roleId][partyId] = filtered
          }
        }
        if (Object.keys(newSignatories[roleId]).length === 0) {
          delete newSignatories[roleId]
        }
      }

      return createRuntimeForm({
        ...config,
        signers: newSigners,
        signatories: newSignatories,
      })
    },

    // ============================================================================
    // Signatory Access/Mutation
    // ============================================================================

    getSignatories<R extends PartyRoleKeys<F>>(roleId: R, partyId: string): PartySignatory[] {
      validateRoleId(roleId)
      return deepReadonlyClone(ownValue(signatoriesView[roleId], partyId) ?? [])
    },

    addSignatory<R extends PartyRoleKeys<F>>(roleId: R, partyId: string, signatory: PartySignatory): RuntimeForm<F> {
      ensureDraft('addSignatory')
      validateRoleId(roleId)
      refuse('addSignatory', signatoryProblem(signingState, roleId, partyId, signatory))
      const currentSignatories = signatoryValues[roleId]?.[partyId] ?? []
      const newSignatories: Record<string, Record<string, PartySignatory[]>> = {
        ...signatoryValues,
        [roleId]: {
          ...signatoryValues[roleId],
          [partyId]: [...currentSignatories, signatory],
        },
      }
      return createRuntimeForm({
        ...config,
        signatories: newSignatories,
      })
    },

    // ============================================================================
    // Annex Access/Mutation
    // ============================================================================

    getAnnex(annexId: string): unknown {
      return ownValue(annexesView, annexId)
    },

    setAnnex(annexId: string, annexData: Attachment): RuntimeForm<F> {
      ensureDraft('setAnnex')
      const annexResult = validateProgressiveAnnexInput(formDef, { annexId, value: annexData })
      if (!annexResult.success) throw new FormValidationError(annexResult.errors)
      return createRuntimeForm({
        ...config,
        annexes: { ...annexValues, [annexId]: annexResult.value },
      })
    },

    // ============================================================================
    // Progressive Fill Methods (draft only)
    // ============================================================================

    update(patch: ProgressiveFormPayload<F>): DraftForm<F> {
      ensureDraft('update')
      assertKnownPayloadKeys(formDef, patch)

      const patchFields = (patch as Record<string, unknown>).fields as Record<string, unknown> | undefined
      const patchParties = (patch as Record<string, unknown>).parties
      const patchAnnexes = (patch as Record<string, unknown>).annexes as Record<string, unknown> | undefined

      let validatedFields = mergePatchValues(givenFields, patchFields)
      let validatedParties = replaceEntries(partyValues, patchParties)
      let validatedAnnexes = replaceEntries(annexValues, patchAnnexes)
      const patchStepError = (errors: ValidationError[]) =>
        valueStepError(
          formDef,
          { fields: validatedFields, parties: validatedParties, annexes: validatedAnnexes },
          context,
          errors,
        )

      if (patchFields !== undefined) {
        const empties = emptyFieldKeys(formDef, patchFields)
        const presentFields = isMergeRecord(patchFields) ? withoutEmpties(patchFields) : patchFields
        const fieldResult = validateProgressiveFieldsPatch(formDef, presentFields, {
          current: withoutEmpties(givenFields),
        })
        if (!fieldResult.success) throw patchStepError(fieldResult.errors)
        validatedFields = withEmpties(mergePatchValues(givenFields, fieldResult.value), empties)
      }
      if (patchParties !== undefined) {
        const partyResult = validateProgressivePartiesPatch(formDef, patchParties)
        if (!partyResult.success) throw patchStepError(partyResult.errors)
        validatedParties = replaceEntries(partyValues, partyResult.value)
      }
      if (patchAnnexes !== undefined) {
        const annexResult = validateProgressiveAnnexesPatch(formDef, patchAnnexes)
        if (!annexResult.success) throw patchStepError(annexResult.errors)
        validatedAnnexes = replaceEntries(annexValues, annexResult.value)
      }

      const draft = createRuntimeForm<F>({
        ...config,
        fields: validatedFields,
        ...withParties(validatedParties),
        annexes: validatedAnnexes,
        phase: 'draft',
        executedAt: undefined,
      })

      return draft
    },

    safeUpdate(patch: ProgressiveFormPayload<F>): SafeFillResult<F> {
      ensureDraft('safeUpdate')
      try {
        const draft = runtime.update(patch)
        return { success: true, data: draft }
      } catch (err) {
        return { success: false, error: err as Error }
      }
    },

    clear(path: FormPath<F>): DraftForm<F> {
      ensureDraft('clear')
      return withGivenChange(path, true)
    },

    reset(path: FormPath<F>): DraftForm<F> {
      ensureDraft('reset')
      return withGivenChange(path, false)
    },

    getFillState(options?: FillTargetOptions): FillState {
      const state = getRuntimeState()
      return withLayerFit(
        withUnderNo(
          computeFillState(formDef, fieldValues, partyValues, annexValues, state, options, witnesses, context),
          state,
        ),
        options?.layer,
      )
    },

    getFillBatch(options?: { layer?: string }): FillBatch {
      const state = getRuntimeState()
      return fillBatch(
        formDef,
        withLayerFit(
          withUnderNo(
            computeFillState(formDef, fieldValues, partyValues, annexValues, state, undefined, witnesses, context),
            state,
          ),
          options?.layer,
        ),
        { as: context?.as, given: context?.given },
      )
    },

    getNextFillTarget(options?: FillTargetOptions): FillTarget | null {
      const state = getRuntimeState()
      return getNextFillTarget(formDef, fieldValues, partyValues, annexValues, state, options, witnesses, context)
    },

    getAvailableFillTargets(options?: FillTargetOptions): FillTarget[] {
      const state = getRuntimeState()
      return getAvailableFillTargets(formDef, fieldValues, partyValues, annexValues, state, options, witnesses, context)
    },

    // ============================================================================
    // Capture Methods (signable only)
    // ============================================================================

    captureSignature(
      role: string,
      partyId: string,
      signerId: string,
      locationId: string,
      options?: CaptureOptions,
    ): RuntimeForm<F> {
      return withCapture('captureSignature', {
        role,
        partyId,
        signerId,
        locationId,
        type: 'signature',
        timestamp: options?.timestamp ?? new Date().toISOString(),
        ...(options?.image && { image: options.image }),
        ...(options?.method && { method: options.method }),
      })
    },

    captureInitials(
      role: string,
      partyId: string,
      signerId: string,
      locationId: string,
      options?: CaptureOptions,
    ): RuntimeForm<F> {
      return withCapture('captureInitials', {
        role,
        partyId,
        signerId,
        locationId,
        type: 'initials',
        timestamp: options?.timestamp ?? new Date().toISOString(),
        ...(options?.image && { image: options.image }),
        ...(options?.method && { method: options.method }),
      })
    },

    captureCapacity(
      role: string,
      partyId: string,
      signerId: string,
      locationId: string,
      text: string,
      options?: Omit<CaptureOptions, 'text'>,
    ): RuntimeForm<F> {
      return withCapture('captureCapacity', {
        role,
        partyId,
        signerId,
        locationId,
        type: 'capacity',
        text,
        timestamp: options?.timestamp ?? new Date().toISOString(),
        ...(options?.method && { method: options.method }),
      })
    },

    capturePrintedName(
      role: string,
      partyId: string,
      signerId: string,
      locationId: string,
      text: string,
      options?: Omit<CaptureOptions, 'text'>,
    ): RuntimeForm<F> {
      return withCapture('capturePrintedName', {
        role,
        partyId,
        signerId,
        locationId,
        type: 'printed_name',
        text,
        timestamp: options?.timestamp ?? new Date().toISOString(),
        ...(options?.method && { method: options.method }),
      })
    },

    getCapture(
      role: string,
      partyId: string,
      signerId: string,
      locationId: string,
      type: 'signature' | 'initials' | 'capacity' | 'printed_name',
    ): SignatureCapture | undefined {
      return capturesView.find(
        (c) =>
          c.role === role &&
          c.partyId === partyId &&
          c.signerId === signerId &&
          c.locationId === locationId &&
          c.type === type,
      )
    },

    getCapturesForLocation(locationId: string): SignatureCapture[] {
      return deepReadonlyClone(capturesView.filter((c) => c.locationId === locationId))
    },

    getCapturesForParty(roleId: string, partyId: string): SignatureCapture[] {
      return deepReadonlyClone(capturesView.filter((c) => c.role === roleId && c.partyId === partyId))
    },

    getCapturesForSigner(signerId: string): SignatureCapture[] {
      return deepReadonlyClone(capturesView.filter((c) => c.signerId === signerId))
    },

    // ============================================================================
    // Witness Methods (signable only)
    // ============================================================================

    getWitness(witnessId: string): WitnessParty | undefined {
      return witnessesView.find((w) => w.id === witnessId)
    },

    hasWitness(witnessId: string): boolean {
      return witnesses.some((w) => w.id === witnessId)
    },

    addWitness(witness: WitnessParty): RuntimeForm<F> {
      ensureSignable('addWitness')
      refuse('addWitness', witnessProblem(signingState, witness))
      return createRuntimeForm({
        ...config,
        witnesses: [...witnesses, witness],
      })
    },

    // ============================================================================
    // Attestation Methods (signable only)
    // ============================================================================

    getAttestationsByWitness(witnessId: string): Attestation[] {
      return deepReadonlyClone(attestationsView.filter((a) => a.witnessId === witnessId))
    },

    getAttestationsForParty<R extends PartyRoleKeys<F>>(roleId: R, partyId: string, signerId?: string): Attestation[] {
      validateRoleId(roleId)
      return deepReadonlyClone(
        attestationsView.filter((a) =>
          a.attestsTo.some(
            (t) => t.role === roleId && t.partyId === partyId && (signerId === undefined || t.signerId === signerId),
          ),
        ),
      )
    },

    addAttestation(attestation: Attestation): RuntimeForm<F> {
      ensureSignable('addAttestation')
      refuse('addAttestation', attestationProblem(signingState, attestation))
      return createRuntimeForm({
        ...config,
        attestations: [...attestations, attestation],
      })
    },

    // ============================================================================
    // Status Methods
    // ============================================================================

    getSignatureStatus<R extends PartyRoleKeys<F>>(
      roleId: R,
    ): {
      required: number
      collected: number
      complete: boolean
      parties: Array<{ partyId: string; hasSignatory: boolean; hasCapture: boolean; witnessed: boolean }>
    } {
      validateRoleId(roleId)
      const roleParties = getPartiesInternal(roleId)
      const roleSignatories = signatoryValues[roleId] ?? {}

      const formParty = formDef.parties?.[roleId]
      const signatureRequired = formParty?.signature?.required ?? false
      const witnessesRequired = formParty?.signature?.witnesses ?? 0
      const notarized = formParty?.signature?.notarized ?? false

      const partyCompletion: boolean[] = []
      const partyStatuses = roleParties.map((party) => {
        const partyId = party.id
        const signerIds = partySignerIds(party, roleSignatories[partyId])
        const hasSignatory = signerIds.length > 0
        const hasCapture =
          hasSignatory &&
          signerIds.every((signerId) =>
            captures.some(
              (c) => c.role === roleId && c.partyId === partyId && c.signerId === signerId && c.type === 'signature',
            ),
          )
        const partyAttestations = attestations.filter((a) =>
          a.attestsTo.some((t) => t.role === roleId && t.partyId === partyId),
        )
        const witnessFor = (attestation: Attestation) =>
          attestation.witness ?? witnesses.find((w) => w.id === attestation.witnessId)
        const witnessed = partyAttestations.length > 0
        const witnessesComplete = new Set(partyAttestations.map(witnessIdOf)).size >= witnessesRequired
        const hasNotary = partyAttestations.some((a) => witnessFor(a)?.notary === true)
        partyCompletion.push((!signatureRequired || hasCapture) && witnessesComplete && (!notarized || hasNotary))
        return { partyId, hasSignatory, hasCapture, witnessed }
      })

      const required = signatureRequired ? roleParties.length : 0
      const collected = partyStatuses.filter((p) => p.hasCapture).length

      return {
        required,
        collected,
        complete: partyCompletion.every(Boolean),
        parties: partyStatuses,
      }
    },

    getOverallSignatureStatus(): {
      roles: Record<string, { required: number; collected: number; complete: boolean }>
      complete: boolean
      totalRequired: number
      totalCollected: number
    } {
      const formParties = formDef.parties ?? {}

      const roles: Record<string, { required: number; collected: number; complete: boolean }> = {}
      let totalRequired = 0
      let totalCollected = 0

      for (const roleId of Object.keys(formParties)) {
        const status = runtime.getSignatureStatus(roleId as PartyRoleKeys<F>)
        roles[roleId] = {
          required: status.required,
          collected: status.collected,
          complete: status.complete,
        }
        totalRequired += status.required
        totalCollected += status.collected
      }

      return {
        roles,
        complete: Object.values(roles).every((role) => role.complete),
        totalRequired,
        totalCollected,
      }
    },

    // ============================================================================
    // Runtime State (Logic Evaluation)
    // ============================================================================

    get runtimeState(): FormRuntimeState {
      return getRuntimeStateView()
    },

    getFieldState(fieldId: string): FieldRuntimeState | undefined {
      const fieldState = getRuntimeState().fields.get(fieldId)
      return fieldState === undefined ? undefined : deepReadonlyClone(fieldState)
    },

    isFieldVisible(fieldId: string): boolean {
      return runtime.getFieldState(fieldId)?.visible ?? true
    },

    isFieldRequired(fieldId: string): boolean {
      return runtime.getFieldState(fieldId)?.required ?? false
    },

    getAnnexState(annexId: string): AnnexRuntimeState | undefined {
      const annexState = getRuntimeState().annexes.get(annexId)
      return annexState === undefined ? undefined : deepReadonlyClone(annexState)
    },

    getLogicValue(key: string): unknown {
      const value = getRuntimeState().defsValues.get(key)
      return value === undefined ? undefined : deepReadonlyClone(value)
    },

    validateRules(options?: RuleEvaluationOptions): FormRulesValidationResult {
      const state = getRuntimeState()
      const evaluationContext = buildFormContext(formDef, {
        fields: fieldValues,
        parties: partyValues,
        witnesses,
        signing: signingStateOf(captures, attestations, signatoryValues),
        context,
      })
      const notChecked = rulesNotChecked(formDef, context.as, context.given)
      return {
        ...evaluateFormRules(
          formWithRulesInScope(formDef, context.as, context.given),
          state.defsValues,
          evaluationContext,
          options,
        ),
        ...(notChecked.length > 0 && { notChecked }),
      }
    },

    getVisibleFields(): FieldRuntimeState[] {
      const state = getRuntimeState()
      const result: FieldRuntimeState[] = []
      for (const [_fieldId, fieldState] of state.fields) {
        if (fieldState.visible) {
          result.push(deepReadonlyClone(fieldState))
        }
      }
      return deepReadonlyClone(result)
    },

    getRequiredVisibleFields(): FieldRuntimeState[] {
      const state = getRuntimeState()
      const result: FieldRuntimeState[] = []
      for (const [_fieldId, fieldState] of state.fields) {
        if (fieldState.visible && fieldState.required) {
          result.push(deepReadonlyClone(fieldState))
        }
      }
      return deepReadonlyClone(result)
    },

    isAnnexVisible(annexId: string): boolean {
      return runtime.getAnnexState(annexId)?.visible ?? true
    },

    isAnnexRequired(annexId: string): boolean {
      return runtime.getAnnexState(annexId)?.required ?? false
    },

    isFieldDisabled(fieldId: string): boolean {
      return runtime.getFieldState(fieldId)?.disabled ?? false
    },

    // ============================================================================
    // Validation
    // ============================================================================

    isValid(): boolean {
      return runtime.validate().valid
    },

    validate(options?: RuleEvaluationOptions): FormValidationResult {
      const rules = runtime.validateRules(options)
      const errors = collectRuntimeValidationErrors(
        formDef,
        {
          fields: fieldValues,
          parties: partyValues,
          annexes: annexValues,
        },
        context,
      )
      return { valid: errors.length === 0 && rules.valid, errors, rules }
    },

    renderProblems(layer?: string, options: { formatter?: Formatter } = {}): ValidationError[] {
      const key = layer ?? targetLayer
      if (!ownValue(formDef.layers, key)) {
        throw new Error(`Layer "${key}" not found. Available layers: ${Object.keys(formDef.layers ?? {}).join(', ')}`)
      }
      const { data, expressions } = renderPayload()
      return printErrors(print, key, data, expressions, options.formatter)
    },

    // ============================================================================
    // Layer Management
    // ============================================================================

    setTargetLayer<K extends keyof F['layers'] & string>(layer: K): RuntimeForm<F> {
      const layers = formDef.layers ?? {}
      if (!Object.hasOwn(layers, layer)) {
        throw new Error(
          `Layer "${layer}" not found in form. Available layers: ${Object.keys(layers).join(', ') || 'none'}`,
        )
      }
      // The seal state describes the sealed layer's exact output. Retargeting
      // would leave canonicalPdfHash and signatureMap describing a document
      // render() no longer produces, so a sealed or executed form keeps its layer.
      if (phase === 'executed') {
        throw new Error(`Cannot setTargetLayer: form is in executed phase (the target layer is fixed once executed)`)
      }
      if (signatureMap !== undefined || canonicalPdfHash !== undefined) {
        throw new Error(
          `Cannot setTargetLayer: form is sealed on layer "${targetLayer}". ` +
            'Its canonicalPdfHash and signatureMap cover that layer only; seal a draft on the other layer instead.',
        )
      }
      return createRuntimeForm({
        ...config,
        targetLayer: layer,
      })
    },

    // ============================================================================
    // Phase Transitions
    // ============================================================================

    prepareForSigning(options: PrepareForSigningOptions = {}): RuntimeForm<F> {
      ensureDraft('prepareForSigning')
      const target = formToSign(options)
      if (target !== (runtime as unknown)) return target.prepareForSigning(options)
      assertComplete()
      return createRuntimeForm({
        ...config,
        fields: fieldValues,
        phase: 'signable',
        captures: [],
        witnesses: [],
        attestations: [],
        executedAt: undefined,
      })
    },

    async prepareSeal(options: SealOptions = {}): Promise<SealPreparation> {
      ensureDraft('prepareSeal')
      const form = formToSign(options)
      if (form !== (runtime as unknown)) return await form.prepareSeal(options)
      const target = sealTarget(options, 'prepare seal')
      if (!hasSignatureSlots(target.layerSpec)) {
        const problem = `layer "${targetLayer}" declares no signature slots (\`signatures\`)`
        throw new SealConfigError(`Cannot prepare seal: ${problem}`, [problem])
      }
      return await planSlots(options, target.layerSpec, target.sealRenderer, 'prepare seal')
    },

    async seal(options: SealOptions = {}): Promise<RuntimeForm<F>> {
      ensureDraft('seal')
      const form = formToSign(options)
      if (form !== (runtime as unknown)) return await form.seal(options)
      const { layerSpec, sealRenderer } = sealTarget(options, 'seal')
      const contentHash = await contentHashOf(storedForm())

      const sealed = async (signatureMap: SigningField[], canonical: CanonicalPdf, warnings: string[] = []) => {
        const definition = sealIntegrity(
          contentHash,
          origin?.migratedFrom,
          uncoveredByLayer(targetLayer, layerSpec, sealDrawing(layerSpec, options)),
        )
        const { canonicalPdfHash } = canonical
        const record = {
          fields: fieldValues,
          parties: partyValues,
          annexes: annexValues,
          signers: signerValues,
          signatories: signatoryValues,
          targetLayer,
          context,
          signatureMap,
          canonicalPdfHash,
        }
        return createRuntimeForm({
          ...config,
          ...record,
          phase: 'signable',
          captures: [],
          witnesses: [],
          attestations: [],
          canonicalPdfBytes: canonical.canonicalPdfBytes,
          integrity: { ...definition, recordHash: await sealedRecordHash(record, definition) },
          sealWarnings: warnings,
          executedAt: undefined,
        })
      }

      // Slot mode: the layer declares `signatures`. The same plan
      // `prepareSeal` returns, flattened and hashed.
      if (hasSignatureSlots(layerSpec)) {
        const preparation = await planSlots(options, layerSpec, sealRenderer, 'seal')
        return sealed(preparation.signatureMap, await canonicalizePdf(preparation.pdf), preparation.warnings)
      }

      // Undeclared-field mode: the layer places no slots, so the signature
      // map is whatever the adapter reports for the converted document.
      const problems: string[] = []
      if (Object.keys(partyValues).length === 0) {
        problems.push('form has no parties')
      } else {
        const hasRequiredSignature = Object.entries(formDef.parties ?? {}).some(([roleId, partyDef]) => {
          if (!partyDef.signature?.required) return false
          return getPartiesInternal(roleId).some(
            (party) => partySignerIds(party, signatoryValues[roleId]?.[party.id]).length > 0,
          )
        })
        if (!hasRequiredSignature) {
          problems.push(
            'no party has a required signature. Ensure parties are assigned, and give each organization a signatory',
          )
        }
      }
      if (problems.length > 0) throw new SealConfigError(`Cannot seal: ${problems.join('; ')}`, problems)
      requireConverter(options, layerSpec, sealRenderer, 'seal')

      const request = sealingRequest()
      const pass = createSealPass({
        layerSpec,
        flow: false,
        sealRenderer,
        markers: [],
        textRenderer: () => createLayerRenderer(),
        override: options.renderer,
        renderers: options.renderers,
        render: renderSealPass(options),
        convert: convertSealPass(options, request, layerSpec),
      })
      if (sealRenderer) return sealed([], await canonicalizePdf(await pass.pdf(false)))
      const document = await pass.render(false)
      if (layerSpec.mimeType === 'application/pdf') {
        if (typeof document === 'string') throw new Error('PDF renderer returned text instead of binary content.')
        return sealed([], await canonicalizePdf(document))
      }
      // The adapter's own signature map is kept here, which is why this
      // converts itself rather than going through `pass.pdf`.
      const converted = await options.adapter!.convert({
        ...request,
        document: { content: document, mimeType: layerSpec.mimeType },
      })
      const reported = converted.signatureMap ?? []
      const unusable = reportedMapProblems(signingState, reported)
      if (unusable.length > 0) {
        throw new SealConfigError(
          `Cannot seal: the signature map the adapter reported does not fit this form: ${unusable.join('; ')}`,
          unusable,
        )
      }
      return sealed(reported, await canonicalizePdf(converted.pdf))
    },

    finalize(): RuntimeForm<F> {
      ensureSignable('finalize')
      ensureRequiredSlotsCaptured()
      return createRuntimeForm({
        ...config,
        phase: 'executed',
        executedAt: new Date().toISOString(),
      })
    },

    // ============================================================================
    // Formal Signing Helpers
    // ============================================================================

    get isFormal(): boolean {
      return signatureMap !== undefined && canonicalPdfHash !== undefined
    },

    getSignerForField(fieldId: string): Signer | undefined {
      if (!signatureMap) return undefined
      const field = signatureMap.find((f) => f.id === fieldId)
      if (!field) return undefined
      return ownValue(signersView, field.signerId)
    },

    getFieldsForSigner(signerId: string): SigningField[] {
      if (!signatureMap) return deepReadonlyClone([])
      return deepReadonlyClone(signatureMapView!.filter((f) => f.signerId === signerId))
    },

    // ============================================================================
    // Rendering
    // ============================================================================

    async render<Output = string | Uint8Array>(options: RuntimeFormRenderOptions<Output> = {}): Promise<Output> {
      const {
        renderer: rendererOverride,
        renderers,
        formatter,
        progressive,
        layer: layerKey,
        require,
        basePdf,
        preserveRoles,
      } = options
      refuseRenderOptions(
        options,
        ['renderer', 'renderers', 'formatter', 'progressive', 'layer', 'require', 'basePdf', 'preserveRoles'],
        'A form',
      )
      assertBasePdfOptions(basePdf, preserveRoles)

      if (require !== undefined && require !== 'complete') {
        throw new TypeError(`Unknown render option require: ${JSON.stringify(require)}; the one value is 'complete'.`)
      }
      if (require === 'complete') assertComplete()

      if (!formDef.layers) {
        throw new Error('Form has no layers defined')
      }

      const key = layerKey || targetLayer || formDef.defaultLayer || Object.keys(formDef.layers)[0]
      if (!key) {
        throw new Error('No layer key provided and no defaultLayer set.')
      }

      const layerSpec = ownValue(formDef.layers, key)
      if (!layerSpec) {
        throw new Error(`Layer "${key}" not found. Available layers: ${Object.keys(formDef.layers).join(', ')}`)
      }
      assertBasePdfLayer(key, layerSpec, basePdf)

      const renderer = selectLayerRenderer<Output>(key, layerSpec, rendererOverride, renderers)

      const bindings = resolveLayerBindings(formDef.layers, layerSpec)
      const preserveWhenFilled =
        basePdf !== undefined ? preservedPdfFields(formDef, bindings, preserveRoles) : undefined

      const { data, expressions } = renderPayload()
      const problems = printErrors(print, key, data, expressions, formatter)
      if (problems.length > 0) throw new RenderRefusedError(key, problems)

      const template = await buildRendererLayer(key, layerSpec, bindings, resolver, 'artifact', basePdf)
      await assertFileTemplateReads(formDef, key, layerSpec, template.content)

      try {
        return (await renderer.render({
          kind: 'form',
          template,
          artifact: formDef,
          data,
          ctx: {
            expressions,
            ...(formatter && { formatter }),
            ...(progressive && { progressive }),
            ...(preserveWhenFilled && { preserveWhenFilled }),
            ...(basePdf !== undefined && { allowUnusedMissingFields: true }),
          },
        })) as Output
      } catch (error) {
        throw templateErrorWithoutValues(formDef, error)
      }
    },

    // ============================================================================
    // Serialization
    // ============================================================================

    toJSON(): RuntimeFormJSON<F> {
      if (phase === 'draft') {
        return {
          phase: 'draft',
          form: deepClone(storedForm()),
          fields: deepClone(effective.stored),
          ...(effective.defaulted.length > 0 && { defaulted: [...effective.defaulted] }),
          parties: deepClone(partyValues),
          annexes: deepClone(annexValues),
          signers: deepClone(signerValues),
          signatories: deepClone(signatoryValues),
          context: deepClone(context),
          targetLayer,
        }
      }
      if (phase === 'signable') {
        return {
          phase: 'signable',
          form: deepClone(storedForm()),
          fields: deepClone(fieldValues),
          parties: deepClone(partyValues),
          annexes: deepClone(annexValues),
          signers: deepClone(signerValues),
          signatories: deepClone(signatoryValues),
          captures: deepClone(captures),
          witnesses: deepClone(witnesses),
          attestations: deepClone(attestations),
          context: deepClone(context),
          targetLayer,
          ...(signatureMap && { signatureMap: deepClone(signatureMap) }),
          ...(canonicalPdfHash && { canonicalPdfHash }),
          ...(integrity && { integrity: deepClone(integrity) }),
        }
      }
      return {
        phase: 'executed',
        form: deepClone(storedForm()),
        fields: deepClone(fieldValues),
        parties: deepClone(partyValues),
        annexes: deepClone(annexValues),
        signers: deepClone(signerValues),
        signatories: deepClone(signatoryValues),
        captures: deepClone(captures),
        witnesses: deepClone(witnesses),
        attestations: deepClone(attestations),
        context: deepClone(context),
        targetLayer,
        executedAt: executedAt!,
        ...(signatureMap && { signatureMap: deepClone(signatureMap) }),
        ...(canonicalPdfHash && { canonicalPdfHash }),
        ...(integrity && { integrity: deepClone(integrity) }),
      }
    },

    toYAML(): string {
      return toYAML(runtime.toJSON())
    },

    clone(): RuntimeForm<F> {
      const { form: _frozen, resolver: _bound, print: _loaded, canonicalPdfBytes: sealedBytes, ...cloneable } = config
      return createRuntimeForm({
        ...structuredClone(cloneable),
        form: formDef,
        resolver,
        print,
        canonicalPdfBytes: sealedBytes,
      } as RuntimeFormConfig<F>)
    },
  }

  // Cast to RuntimeForm<F> - the overloads will narrow this appropriately for consumers
  return runtime as unknown as RuntimeForm<F>
}

/**
 * Load a RuntimeForm from JSON.
 *
 * The whole JSON is checked as the form's own methods check it: the values,
 * parties and annexes, and the signers, signatories, captures, witnesses and
 * attestations. A sealed form is compared with the hashes its seal recorded;
 * they find a change, and are not a signature (see `verifySeal`).
 *
 * A resolver is behavior, not data, so it is not in the JSON: bind it here to
 * give the rehydrated form its file-backed layers back.
 *
 * @throws {TypeError} when the phase is unknown, or an executed form has no `executedAt`.
 * @throws {SealMismatchError} when a sealed form is not what its seal recorded, or its seal is incomplete.
 * @throws {FormValidationError} naming every other part that is not valid.
 */
export async function runtimeFormFromJSON<F extends Form>(
  json: RuntimeFormJSON<F>,
  options?: ArtifactInstanceOptions,
): Promise<RuntimeForm<F>> {
  const { definition, origin } = restoreDefinition(json.form, options)
  const read = await readSavedForm(definition, json)
  if (!read.success) throw new FormValidationError(read.errors)
  const { form: _form, defaulted, fields, phase, executedAt, ...saved } = read.value
  assertKnownFillRoles(definition, saved.context)
  const print = await loadFormPrint(definition, options)
  const config = {
    ...saved,
    form: definition,
    resolver: options?.resolver,
    print,
    origin,
  }
  if (phase === 'draft') {
    return createRuntimeForm<F>({ ...config, phase, fields: givenFieldValues(fields, defaulted) })
  }
  const signable = createRuntimeForm<F>({ ...config, phase: 'signable', fields })
  if (phase === 'signable') return signable
  try {
    signable.finalize()
  } catch (error) {
    throw new FormValidationError([
      {
        field: 'captures',
        message: `Invalid executed form: ${error instanceof Error ? error.message : String(error)}`,
      },
    ])
  }
  return createRuntimeForm<F>({ ...config, phase, fields, executedAt: executedAt! })
}

// ============================================================================
// FormInstance Factory
// ============================================================================

/**
 * Creates a FormInstance object (replaces FormInstance class)
 */
function createFormInstance<F extends Form>(
  formDef: F,
  options: ArtifactInstanceOptions | undefined,
  origin: DefinitionOrigin<F> | undefined,
  print: FormPrint,
): FormInstance<F> {
  const artifactMethods = withArtifactMethods(formDef, origin)
  const resolver = options?.resolver

  const instance: FormInstance<F> = {
    ...artifactMethods,
    get migratedFrom() {
      return migratedFromOf(origin, formDef)
    },

    // Form-specific properties (type assertions needed for conditional types)
    defs: formDef.defs as FormInstance<F>['defs'],
    fields: formDef.fields as FormInstance<F>['fields'],
    layers: formDef.layers as FormInstance<F>['layers'],
    defaultLayer: formDef.defaultLayer as FormInstance<F>['defaultLayer'],
    annexes: formDef.annexes as FormInstance<F>['annexes'],
    allowAdditionalAnnexes: formDef.allowAdditionalAnnexes as FormInstance<F>['allowAdditionalAnnexes'],
    parties: formDef.parties as FormInstance<F>['parties'],

    parseData(data: Record<string, unknown>, options?: FillOptions): InferFormPayload<F> {
      const result = instance.safeParseData(data, options)
      if (!result.success) {
        throw new FormValidationError(result.errors)
      }
      return result.data
    },

    safeParseData(data: Record<string, unknown>, options?: FillOptions): ValidationResult<InferFormPayload<F>> {
      const failed = (errors: ValidationError[]) =>
        ({ success: false, data: null, errors }) as ValidationResult<InferFormPayload<F>>
      let context: RuntimeContext
      let empties: string[]
      try {
        context = captureRuntimeContext(options)
        assertKnownFillRoles(formDef, context)
        empties = emptyFieldKeys(formDef, data?.fields)
      } catch (error) {
        if (error instanceof FormValidationError) return failed(error.errors)
        return failed([{ field: 'context', message: error instanceof Error ? error.message : String(error) }])
      }
      const rawParties = isMergeRecord(data?.parties) ? data.parties : {}
      const partyResult =
        Object.keys(rawParties).length > 0
          ? validateProgressivePartiesPatch(formDef, rawParties)
          : { success: true as const, value: {} }
      if (!partyResult.success) return failed(valueStepError(formDef, data, context, partyResult.errors).errors)
      const present = {
        ...data,
        ...(isMergeRecord(data?.fields) && { fields: withoutEmpties(data.fields) }),
        ...(Object.keys(rawParties).length > 0 && { parties: partyResult.value }),
      }
      const checked = validateFormData(makeRuntimeOptionalForm(formDef), present)
      if (!checked.success) return failed(valueStepError(formDef, data, context, checked.errors).errors)
      const payload = checked.data as unknown as Partial<CompleteFormData>
      const parties = payload.parties ?? {}
      const given = withEmpties(payload.fields ?? {}, empties)
      const fields = effectiveFieldValues(formDef, given, { parties, context }).fields
      try {
        const parsed = validateCompleteFormData(
          formDef,
          { fields, parties, annexes: payload.annexes ?? {} },
          { context },
        )
        return { success: true, data: parsed as unknown as InferFormPayload<F>, errors: null }
      } catch (error) {
        if (error instanceof FormValidationError) return { success: false, data: null, errors: error.errors }
        throw error
      }
    },

    validateFieldInput(input: FieldInputValidationInput, options?: FillOptions): ProgressiveValidationResult<unknown> {
      if (options === undefined) return validateProgressiveFieldInput(formDef, input)
      assertValidArtifactDefinition(formDef)
      const context = captureRuntimeContext(options)
      assertKnownFillRoles(formDef, context)
      const scope = fillScope({
        form: formDef,
        as: context.as,
        given: context.given,
        present: () => true,
        demanded: () => false,
      })
      return validateProgressiveFieldInput(formDef, input, scope)
    },

    validateFieldsPatch(fields: unknown): ProgressiveValidationResult<Record<string, unknown>> {
      return validateProgressiveFieldsPatch(formDef, fields)
    },

    validatePartyInput(input: PartyInputValidationInput): ProgressiveValidationResult<NormalizedPartyInput> {
      return validateProgressivePartyInput(formDef, input)
    },

    validatePartiesPatch(parties: unknown): ProgressiveValidationResult<Record<string, RuntimeParty | RuntimeParty[]>> {
      return validateProgressivePartiesPatch(formDef, parties)
    },

    validateAnnexInput(input: AnnexInputValidationInput): ProgressiveValidationResult<Attachment> {
      return validateProgressiveAnnexInput(formDef, input)
    },

    validateAnnexesPatch(annexes: unknown): ProgressiveValidationResult<Record<string, Attachment>> {
      return validateProgressiveAnnexesPatch(formDef, annexes)
    },

    fill(seed?: ProgressiveFormPayload<F>, options?: FillOptions): DraftForm<F> {
      assertValidArtifactDefinition(formDef)
      assertKnownPayloadKeys(formDef, seed)
      const context = captureRuntimeContext(options)
      assertKnownFillRoles(formDef, context)

      const fields = (seed as Record<string, unknown> | undefined)?.fields ?? {}
      const parties = (seed as Record<string, unknown> | undefined)?.parties ?? {}
      const annexes = (seed as Record<string, unknown> | undefined)?.annexes ?? {}
      const fieldsOnlyForm = derivedDefinition(
        formDef,
        'runtime-optional-fields-form',
        () =>
          ({
            ...makeRuntimeOptionalForm(formDef),
            parties: undefined,
            annexes: undefined,
          }) as Form,
      )
      let validatedParties: Record<string, RuntimeParty | RuntimeParty[]> = {}
      let validatedAnnexes: Record<string, Attachment> = {}
      if (Object.keys(parties as Record<string, unknown>).length > 0) {
        const partyResult = validateProgressivePartiesPatch(formDef, parties)
        if (!partyResult.success)
          throw valueStepError(formDef, { fields, parties, annexes }, context, partyResult.errors)
        validatedParties = partyResult.value
      }
      const empties = emptyFieldKeys(formDef, fields)
      const presentFields = isMergeRecord(fields) ? withoutEmpties(fields) : fields
      const fieldResult = validateFormData(
        fieldsOnlyForm,
        { fields: presentFields },
        { mode: 'progressive', roles: Object.keys(formDef.parties ?? {}) },
      )
      if (!fieldResult.success) throw valueStepError(formDef, { fields, parties, annexes }, context, fieldResult.errors)
      const validatedFields = withEmpties(
        (fieldResult.data as { fields?: Record<string, unknown> }).fields ?? {},
        empties,
      )
      if (Object.keys(annexes as Record<string, unknown>).length > 0) {
        const annexResult = validateProgressiveAnnexesPatch(formDef, annexes)
        if (!annexResult.success)
          throw valueStepError(formDef, { fields, parties, annexes }, context, annexResult.errors)
        validatedAnnexes = annexResult.value
      }

      const targetLayer = formDef.defaultLayer || (formDef.layers ? Object.keys(formDef.layers)[0] : '') || ''

      const snapshot = snapshotArtifactDefinition(formDef)
      const draft = createRuntimeForm({
        form: snapshot,
        fields: validatedFields,
        parties: validatedParties,
        annexes: validatedAnnexes,
        signers: {},
        signatories: {},
        targetLayer,
        resolver,
        print,
        origin: originFor(origin, snapshot),
        phase: 'draft',
        context,
      })

      return draft
    },

    safeFill(seed?: ProgressiveFormPayload<F>, options?: FillOptions): SafeFillResult<F> {
      try {
        const draft = instance.fill(seed, options)
        return { success: true, data: draft }
      } catch (err) {
        return { success: false, error: err as Error }
      }
    },

    runTests(): FormTestReport {
      return runFormTests(formDef, instance as unknown as FormInstance<Form>)
    },

    async render<Output = string | Uint8Array>(options: RenderOptions<Output> = {}): Promise<Output> {
      assertValidArtifactDefinition(formDef)
      refuseRequire(options, 'A form definition')
      const {
        renderer: rendererOverride,
        renderers,
        formatter,
        progressive,
        data,
        layer: layerKey,
        basePdf,
        preserveRoles,
      } = options
      refuseRenderOptions(
        options,
        ['renderer', 'renderers', 'formatter', 'progressive', 'data', 'layer', 'require', 'basePdf', 'preserveRoles'],
        'A form definition',
      )
      assertBasePdfOptions(basePdf, preserveRoles)
      const formData = data === undefined ? renderPayload(data) : withComputedDefs(formDef, renderPayload(data))

      if (!formDef.layers) {
        throw new Error('Form has no layers defined')
      }

      const key = layerKey || formDef.defaultLayer || Object.keys(formDef.layers)[0]
      if (!key) {
        throw new Error('No layer key provided and no defaultLayer set.')
      }

      const layerSpec = ownValue(formDef.layers, key)
      if (!layerSpec) {
        throw new Error(`Layer "${key}" not found. Available layers: ${Object.keys(formDef.layers).join(', ')}`)
      }
      assertBasePdfLayer(key, layerSpec, basePdf)

      const renderer = selectLayerRenderer<Output>(key, layerSpec, rendererOverride, renderers)

      const bindings = resolveLayerBindings(formDef.layers, layerSpec)
      const preserveWhenFilled =
        basePdf !== undefined ? preservedPdfFields(formDef, bindings, preserveRoles) : undefined

      const template = await buildRendererLayer(key, layerSpec, bindings, resolver, 'artifact', basePdf)
      await assertFileTemplateReads(formDef, key, layerSpec, template.content)

      const parties = (formData.parties ?? {}) as Record<string, Party | Party[]>
      const expressions = {
        context: buildTemplateExpressionContext(
          formDef,
          {
            fields: formData.fields,
            parties,
            signing: signingStateOf(formData.captures ?? [], [], formData.signatories),
          },
          parties,
        ),
      }
      const problems = printErrors(print, key, formData, expressions, formatter)
      if (problems.length > 0) throw new RenderRefusedError(key, problems)

      try {
        return (await renderer.render({
          kind: 'form',
          template,
          artifact: formDef,
          data: formData,
          ctx: {
            expressions,
            ...(formatter && { formatter }),
            ...(progressive && { progressive }),
            ...(preserveWhenFilled && { preserveWhenFilled }),
            ...(basePdf !== undefined && { allowUnusedMissingFields: true }),
          },
        })) as Output
      } catch (error) {
        throw templateErrorWithoutValues(formDef, error)
      }
    },

    async extract(pdf: Uint8Array, extractOptions: ExtractOptions = {}): Promise<FormExtraction> {
      assertValidArtifactDefinition(formDef)
      const { key, bindings, format } = selectPdfExtractionLayer(formDef.layers, extractOptions.layer)
      const result = await extractPdfData({
        pdf,
        form: formDef,
        bindings,
        formatter: extractOptions.formatter,
        format,
        allowMissingFields: extractOptions.allowMissingFields,
      })
      return { layer: key, ...result }
    },

    clone(): FormInstance<F> {
      const current = originFor(origin, formDef)
      return createFormInstance(structuredClone(formDef), options, current, print)
    },
  }

  return instance
}

// ============================================================================
// FormBuilder
// ============================================================================

export interface FormBuilderInterface<
  TFields extends Record<string, FormField> = Record<string, never>,
  TParties extends Record<string, FormParty> = Record<string, never>,
  TAnnexes extends Record<string, FormAnnex> = Record<string, never>,
  TAllowAdditionalAnnexes extends boolean = false,
> {
  from(formValue: Form): FormBuilderInterface<TFields, TParties, TAnnexes, TAllowAdditionalAnnexes>
  name(value: string): FormBuilderInterface<TFields, TParties, TAnnexes, TAllowAdditionalAnnexes>
  version(value?: string): FormBuilderInterface<TFields, TParties, TAnnexes, TAllowAdditionalAnnexes>
  title(value?: string): FormBuilderInterface<TFields, TParties, TAnnexes, TAllowAdditionalAnnexes>
  description(value: string): FormBuilderInterface<TFields, TParties, TAnnexes, TAllowAdditionalAnnexes>
  code(value: string): FormBuilderInterface<TFields, TParties, TAnnexes, TAllowAdditionalAnnexes>
  language(value: string): FormBuilderInterface<TFields, TParties, TAnnexes, TAllowAdditionalAnnexes>
  issuer(value: string): FormBuilderInterface<TFields, TParties, TAnnexes, TAllowAdditionalAnnexes>
  edition(value: ArtifactEdition): FormBuilderInterface<TFields, TParties, TAnnexes, TAllowAdditionalAnnexes>
  metadata(value: Metadata): FormBuilderInterface<TFields, TParties, TAnnexes, TAllowAdditionalAnnexes>
  instructions(value: ContentRef): FormBuilderInterface<TFields, TParties, TAnnexes, TAllowAdditionalAnnexes>
  agentInstructions(value: ContentRef): FormBuilderInterface<TFields, TParties, TAnnexes, TAllowAdditionalAnnexes>
  defs(defsDef: DefsSection): FormBuilderInterface<TFields, TParties, TAnnexes, TAllowAdditionalAnnexes>
  def(
    name: string,
    expression: string | Expression,
  ): FormBuilderInterface<TFields, TParties, TAnnexes, TAllowAdditionalAnnexes>
  /** Set the form-level validation rules, keyed by rule id */
  rules(value: RulesSection): FormBuilderInterface<TFields, TParties, TAnnexes, TAllowAdditionalAnnexes>
  /** Set the form's test cases, which `runTests()` and `asterdoc validate` run. Use synthetic values only. */
  tests(value: readonly FormTestCase[]): FormBuilderInterface<TFields, TParties, TAnnexes, TAllowAdditionalAnnexes>
  field<const K extends string, const D extends Buildable<FormField>>(
    id: K,
    fieldDef: D,
  ): FormBuilderInterface<
    AddFormDefinition<
      TFields,
      K,
      D extends { build(): infer T extends FormField } ? T : D extends FormField ? D : FormField,
      FormField
    >,
    TParties,
    TAnnexes,
    TAllowAdditionalAnnexes
  >
  fields<const F extends Record<string, Buildable<FormField>>>(
    fieldsObj: F,
  ): FormBuilderInterface<
    {
      [K in keyof F]: F[K] extends { build(): infer T extends FormField }
        ? T
        : F[K] extends FormField
          ? F[K]
          : FormField
    },
    TParties,
    TAnnexes,
    TAllowAdditionalAnnexes
  >
  layers(
    value: Record<string, Layer | FileLayerBuilderType | InlineLayerBuilderType>,
  ): FormBuilderInterface<TFields, TParties, TAnnexes, TAllowAdditionalAnnexes>
  layer(
    key: string,
    layerDef: Layer | FileLayerBuilderType | InlineLayerBuilderType,
  ): FormBuilderInterface<TFields, TParties, TAnnexes, TAllowAdditionalAnnexes>
  inlineLayer(
    key: string,
    layer: {
      mimeType: string
      text: string
      title?: string
      description?: string
      format?: LayerFormat
      signatures?: Record<string, SignatureSlot>
    },
  ): FormBuilderInterface<TFields, TParties, TAnnexes, TAllowAdditionalAnnexes>
  fileLayer(
    key: string,
    layer: {
      mimeType: string
      path: string
      title?: string
      description?: string
      checksum?: string
      format?: LayerFormat
      bindings?: Bindings
      signatures?: Record<string, SignatureSlot>
    },
  ): FormBuilderInterface<TFields, TParties, TAnnexes, TAllowAdditionalAnnexes>
  defaultLayer(key: string): FormBuilderInterface<TFields, TParties, TAnnexes, TAllowAdditionalAnnexes>
  annex<const K extends string, const D extends Buildable<FormAnnex>>(
    annexId: K,
    annexDef: D,
  ): FormBuilderInterface<
    TFields,
    TParties,
    AddFormDefinition<
      TAnnexes,
      K,
      D extends { build(): infer T extends FormAnnex } ? T : D extends FormAnnex ? D : FormAnnex,
      FormAnnex
    >,
    TAllowAdditionalAnnexes
  >
  annexes<const A extends Record<string, Buildable<FormAnnex>>>(
    annexesRecord: A,
  ): FormBuilderInterface<
    TFields,
    TParties,
    {
      [K in keyof A]: A[K] extends Buildable<infer T extends FormAnnex> ? T : A[K] extends FormAnnex ? A[K] : FormAnnex
    },
    TAllowAdditionalAnnexes
  >
  allowAdditionalAnnexes<const V extends boolean>(value: V): FormBuilderInterface<TFields, TParties, TAnnexes, V>
  /** Set the party role that gives every field, party role and annex that states no `filledBy` of its own. */
  filledBy(value: FilledBy): FormBuilderInterface<TFields, TParties, TAnnexes, TAllowAdditionalAnnexes>
  party<const K extends string, const D extends Buildable<FormParty>>(
    roleId: K,
    partyDef: D,
  ): FormBuilderInterface<
    TFields,
    AddFormDefinition<
      TParties,
      K,
      D extends { build(): infer T extends FormParty } ? T : D extends FormParty ? D : FormParty,
      FormParty
    >,
    TAnnexes,
    TAllowAdditionalAnnexes
  >
  parties<const P extends Record<string, Buildable<FormParty>>>(
    partiesObj: P,
  ): FormBuilderInterface<
    TFields,
    {
      [K in keyof P]: P[K] extends Buildable<infer T extends FormParty> ? T : P[K] extends FormParty ? P[K] : FormParty
    },
    TAnnexes,
    TAllowAdditionalAnnexes
  >
  /** The form definition the builder describes. Load it with `form.load()` to fill it. */
  build(): Omit<Form, 'fields' | 'parties' | 'annexes' | 'allowAdditionalAnnexes'> & {
    kind: 'form'
    fields: TFields
    parties: TParties extends Record<string, never> ? undefined : TParties
    annexes: TAnnexes extends Record<string, never> ? undefined : TAnnexes
    allowAdditionalAnnexes: TAllowAdditionalAnnexes
  }
}

/**
 * Creates a FormBuilder (closure-based)
 */
function createFormBuilder<
  TFields extends Record<string, FormField> = Record<string, never>,
  TParties extends Record<string, FormParty> = Record<string, never>,
  TAnnexes extends Record<string, FormAnnex> = Record<string, never>,
  TAllowAdditionalAnnexes extends boolean = false,
>(): FormBuilderInterface<TFields, TParties, TAnnexes, TAllowAdditionalAnnexes> {
  const _def: Record<string, unknown> = {
    kind: 'form',
    name: '',
    version: undefined,
    title: undefined,
    description: undefined,
    code: undefined,
    language: undefined,
    issuer: undefined,
    edition: undefined,
    metadata: {},
    instructions: undefined,
    agentInstructions: undefined,
    defs: undefined,
    rules: undefined,
    fields: undefined,
    layers: undefined,
    defaultLayer: undefined,
    annexes: undefined,
    allowAdditionalAnnexes: undefined,
    parties: undefined,
    filledBy: undefined,
  }

  const builder: FormBuilderInterface<TFields, TParties, TAnnexes, TAllowAdditionalAnnexes> = {
    from(formValue: Form) {
      const parsed = parseForm(formValue)
      _def.kind = 'form'
      _def.name = parsed.name
      _def.version = parsed.version
      _def.title = parsed.title
      _def.description = parsed.description
      _def.code = parsed.code
      _def.language = parsed.language
      _def.issuer = parsed.issuer
      _def.edition = parsed.edition
      _def.metadata = parsed.metadata ? { ...parsed.metadata } : {}
      _def.instructions = parsed.instructions
      _def.agentInstructions = parsed.agentInstructions
      _def.defs = parsed.defs ? { ...parsed.defs } : undefined
      _def.rules = parsed.rules ? { ...parsed.rules } : undefined
      _def.fields = parsed.fields
        ? Object.fromEntries(Object.entries(parsed.fields).map(([id, field]) => [id, parseFormField(field)]))
        : undefined
      _def.layers = parsed.layers
        ? Object.fromEntries(Object.entries(parsed.layers).map(([key, layer]) => [key, parseLayer(layer)]))
        : undefined
      _def.defaultLayer = parsed.defaultLayer
      _def.annexes = parsed.annexes
        ? Object.fromEntries(Object.entries(parsed.annexes).map(([key, annexItem]) => [key, parseFormAnnex(annexItem)]))
        : undefined
      _def.allowAdditionalAnnexes = parsed.allowAdditionalAnnexes
      _def.filledBy = parsed.filledBy
      _def.parties = parsed.parties
        ? Object.fromEntries(Object.entries(parsed.parties).map(([roleId, p]) => [roleId, parseFormParty(p)]))
        : undefined
      _def.tests = parsed.tests ? structuredClone(parsed.tests) : undefined
      return builder
    },

    name(value: string) {
      _def.name = value
      return builder
    },

    version(value?: string) {
      _def.version = value
      return builder
    },

    title(value?: string) {
      _def.title = value
      return builder
    },

    description(value: string) {
      _def.description = value
      return builder
    },

    code(value: string) {
      _def.code = value
      return builder
    },

    language(value: string) {
      _def.language = value
      return builder
    },

    issuer(value: string) {
      _def.issuer = value
      return builder
    },

    edition(value: ArtifactEdition) {
      _def.edition = value
      return builder
    },

    metadata(value: Metadata) {
      _def.metadata = value
      return builder
    },

    instructions(value: ContentRef) {
      _def.instructions = value
      return builder
    },

    agentInstructions(value: ContentRef) {
      _def.agentInstructions = value
      return builder
    },

    defs(defsDef: DefsSection) {
      _def.defs = defsDef
      return builder
    },

    def(name: string, expression: string | Expression) {
      const defs = (_def.defs as DefsSection) || {}
      if (typeof expression === 'string') {
        defs[name] = { type: 'boolean', value: expression }
      } else {
        defs[name] = expression
      }
      _def.defs = defs
      return builder
    },

    rules(value: RulesSection) {
      _def.rules = value
      return builder
    },

    tests(value: readonly FormTestCase[]) {
      _def.tests = value
      return builder
    },

    field<const K extends string, const D extends Buildable<FormField>>(id: K, fieldDef: D) {
      const fields = (_def.fields as Record<string, Buildable<FormField>>) || {}
      fields[id] = fieldDef
      _def.fields = fields
      return builder as unknown as FormBuilderInterface<
        AddFormDefinition<
          TFields,
          K,
          D extends { build(): infer T extends FormField } ? T : D extends FormField ? D : FormField,
          FormField
        >,
        TParties,
        TAnnexes,
        TAllowAdditionalAnnexes
      >
    },

    fields<const F extends Record<string, Buildable<FormField>>>(fieldsObj: F) {
      _def.fields = { ...fieldsObj }
      return builder as unknown as FormBuilderInterface<
        {
          [K in keyof F]: F[K] extends { build(): infer T extends FormField }
            ? T
            : F[K] extends FormField
              ? F[K]
              : FormField
        },
        TParties,
        TAnnexes,
        TAllowAdditionalAnnexes
      >
    },

    layers(value: Record<string, Layer | FileLayerBuilderType | InlineLayerBuilderType>) {
      const parsed: Record<string, Layer> = {}
      for (const [key, layerValue] of Object.entries(value)) {
        const resolved = layerBuilder.isBuilder(layerValue) ? layerBuilder.resolve(layerValue) : layerValue
        parsed[key] = parseLayer(resolved)
      }
      _def.layers = parsed
      return builder
    },

    layer(key: string, layerDef: Layer | FileLayerBuilderType | InlineLayerBuilderType) {
      const layers = (_def.layers as Record<string, Layer>) || {}
      const resolved = layerBuilder.isBuilder(layerDef) ? layerBuilder.resolve(layerDef) : layerDef
      layers[key] = parseLayer(resolved)
      _def.layers = layers
      return builder
    },

    inlineLayer(
      key: string,
      layer: {
        mimeType: string
        text: string
        title?: string
        description?: string
        format?: LayerFormat
      },
    ) {
      return builder.layer(key, { kind: 'inline', ...layer })
    },

    fileLayer(
      key: string,
      layer: {
        mimeType: string
        path: string
        title?: string
        description?: string
        checksum?: string
        format?: LayerFormat
        bindings?: Bindings
      },
    ) {
      return builder.layer(key, { kind: 'file', ...layer })
    },

    defaultLayer(key: string) {
      _def.defaultLayer = key
      return builder
    },

    annex<const K extends string, const D extends Buildable<FormAnnex>>(annexId: K, annexDef: D) {
      const annexes = (_def.annexes as Record<string, FormAnnex>) || {}
      annexes[annexId] = parseFormAnnex(resolveBuildable(annexDef))
      _def.annexes = annexes
      return builder as unknown as FormBuilderInterface<
        TFields,
        TParties,
        AddFormDefinition<
          TAnnexes,
          K,
          D extends { build(): infer T extends FormAnnex } ? T : D extends FormAnnex ? D : FormAnnex,
          FormAnnex
        >,
        TAllowAdditionalAnnexes
      >
    },

    annexes<const A extends Record<string, Buildable<FormAnnex>>>(annexesRecord: A) {
      const parsed: Record<string, FormAnnex> = {}
      for (const [key, annexDef] of Object.entries(annexesRecord)) {
        parsed[key] = parseFormAnnex(resolveBuildable(annexDef))
      }
      _def.annexes = parsed
      return builder as unknown as FormBuilderInterface<
        TFields,
        TParties,
        {
          [K in keyof A]: A[K] extends Buildable<infer T extends FormAnnex>
            ? T
            : A[K] extends FormAnnex
              ? A[K]
              : FormAnnex
        },
        TAllowAdditionalAnnexes
      >
    },

    allowAdditionalAnnexes<const V extends boolean>(value: V) {
      _def.allowAdditionalAnnexes = value
      return builder as unknown as FormBuilderInterface<TFields, TParties, TAnnexes, V>
    },

    filledBy(value: FilledBy) {
      _def.filledBy = value
      return builder
    },

    party<const K extends string, const D extends Buildable<FormParty>>(roleId: K, partyDef: D) {
      const parties = (_def.parties as Record<string, FormParty>) || {}
      parties[roleId] = parseFormParty(resolveBuildable(partyDef))
      _def.parties = parties
      return builder as unknown as FormBuilderInterface<
        TFields,
        AddFormDefinition<
          TParties,
          K,
          D extends { build(): infer T extends FormParty } ? T : D extends FormParty ? D : FormParty,
          FormParty
        >,
        TAnnexes,
        TAllowAdditionalAnnexes
      >
    },

    parties<const P extends Record<string, Buildable<FormParty>>>(partiesObj: P) {
      const parsed: Record<string, FormParty> = {}
      for (const [roleId, partyDef] of Object.entries(partiesObj)) {
        parsed[roleId] = parseFormParty(resolveBuildable(partyDef))
      }
      _def.parties = parsed
      return builder as unknown as FormBuilderInterface<
        TFields,
        {
          [K in keyof P]: P[K] extends Buildable<infer T extends FormParty>
            ? T
            : P[K] extends FormParty
              ? P[K]
              : FormParty
        },
        TAnnexes,
        TAllowAdditionalAnnexes
      >
    },

    build() {
      const cleaned: Record<string, unknown> = { ...(_def as object) }
      const fields = _def.fields as Record<string, Buildable<FormField>> | undefined
      if (fields) {
        cleaned.fields = Object.fromEntries(
          Object.entries(fields).map(([id, fieldDef]) => [id, parseFormField(resolveBuildable(fieldDef))]),
        )
      }
      for (const key of Object.keys(cleaned)) {
        if (cleaned[key] === undefined) {
          delete cleaned[key]
        }
      }
      return parseForm(cleaned) as Omit<Form, 'fields' | 'parties' | 'annexes' | 'allowAdditionalAnnexes'> & {
        kind: 'form'
        fields: TFields
        parties: TParties extends Record<string, never> ? undefined : TParties
        annexes: TAnnexes extends Record<string, never> ? undefined : TAnnexes
        allowAdditionalAnnexes: TAllowAdditionalAnnexes
      }
    },
  }

  return builder
}

// ============================================================================
// Form API
// ============================================================================

type FormAPI = {
  (): FormBuilderInterface
  /**
   * Load a form definition: the only way to get a form instance. Every PDF
   * layer is read once, with its font, into the profile the layer's render
   * check (`renderProblems`) reads, so a render refuses up front what it
   * cannot draw.
   *
   * @throws when the definition is invalid, or a PDF layer cannot be read.
   */
  load<const T extends FormInput>(
    input: T,
    options?: ArtifactInstanceOptions,
  ): Promise<FormInstance<T & { kind: 'form' }>>
  load(input: unknown, options?: ArtifactInstanceOptions): Promise<FormInstance<Form>>
  /** {@link FormAPI.load}, with the failure as a result. */
  safeLoad<const T extends FormInput>(
    input: T,
    options?: ArtifactInstanceOptions,
  ): Promise<{ success: true; data: FormInstance<T & { kind: 'form' }> } | { success: false; error: Error }>
  safeLoad(
    input: unknown,
    options?: ArtifactInstanceOptions,
  ): Promise<{ success: true; data: FormInstance<Form> } | { success: false; error: Error }>
}

export async function loadFormEachLayer(
  input: Form,
  options?: ArtifactInstanceOptions,
  loadPdfModel?: Parameters<typeof loadEachLayerPrint>[2],
): Promise<{ instance: FormInstance<Form>; layers: readonly string[]; failures: ReadonlyMap<string, Error> }> {
  const { definition, origin } = readForm(input, options)
  const { print, failures } = await loadEachLayerPrint(definition, options, loadPdfModel)
  return {
    instance: createFormInstance(definition, options, origin, print),
    layers: [...print.profiles.keys()],
    failures,
  }
}

async function loadForm<const T extends FormInput>(
  input: T,
  options?: ArtifactInstanceOptions,
): Promise<FormInstance<T & { kind: 'form' }>> {
  const withKind =
    typeof input === 'object' && input !== null && !Array.isArray(input) && !('kind' in input)
      ? { ...input, kind: 'form' as const }
      : input
  const { definition, origin } = readForm(withKind, options)
  const print = await loadFormPrint(definition, options)
  return createFormInstance(
    definition as T & { kind: 'form' },
    options,
    origin as DefinitionOrigin<T & { kind: 'form' }> | undefined,
    print,
  )
}

export const form: FormAPI = Object.assign(
  (...args: unknown[]) => {
    if (args.length > 0) {
      throw new TypeError(
        'form() takes no argument: it starts a form builder. To load a definition, call await form.load(definition, { resolver }).',
      )
    }
    return createFormBuilder()
  },
  {
    load: loadForm,
    safeLoad: async <const T extends FormInput>(
      input: T,
      options?: ArtifactInstanceOptions,
    ): Promise<{ success: true; data: FormInstance<T & { kind: 'form' }> } | { success: false; error: Error }> => {
      try {
        return { success: true, data: await loadForm(input, options) }
      } catch (err) {
        return { success: false, error: err as Error }
      }
    },
  },
)
