// ============================================================================
// ARTIFACTS (Design-time + Runtime)
// ============================================================================

export {
  // Form
  FormValidationError,
  FormRuleViolationError,
  SealConfigError,
  buildSlotPlan,
  INITIALS_RULE,
  SIGNATURE_RULE,
  form,
  field,
  textField,
  booleanField,
  numberField,
  coordinateField,
  bboxField,
  moneyField,
  addressField,
  phoneField,
  durationField,
  emailField,
  uuidField,
  uriField,
  enumField,
  dateField,
  datetimeField,
  timeField,
  personField,
  organizationField,
  identificationField,
  countryField,
  regionField,
  multiselectField,
  percentageField,
  ratingField,
  fieldsetField,
  listField,
  annex,
  party,
  // Checklist
  checklist,
  ChecklistValidationError,
  // Document
  document,
  // Bundle
  bundle,
  // Shared
  layer,
  fileLayer,
  inlineLayer,
  // Serialization helpers
  runtimeFormFromJSON,
  runtimeDocumentFromJSON,
  runtimeChecklistFromJSON,
  runtimeBundleFromJSON,
  runtimeContentFromJSON,
  assertBundleInclusionResolved,
  evaluateBundleInclusion,
  // Shared utilities
  renderLayer,
  resolveLayerKey,
  UnboundResolverError,
  LayerReadError,
  RenderRefusedError,
  renderProblemReport,
  // Unified namespace
  a,
} from './artifacts'

export type { RenderProblemReport } from './artifacts'
export type {
  // Form types
  FormInstance,
  RuntimeForm,
  DraftForm,
  SafeFillResult,
  FormValidationResult,
  ExtractOptions,
  FormExtraction,
  FormTestReport,
  FormTestResult,
  SignableForm,
  ExecutedForm,
  FormInput,
  RuntimeFormJSON,
  InferFormPayload,
  ProgressiveFormPayload,
  FormPath,
  ExtractFields,
  FieldKeys,
  PartyRoleKeys,
  CaptureOptions,
  PrepareForSigningOptions,
  SealOptions,
  // Document types
  DocumentInstance,
  RuntimeDocument,
  DraftDocument,
  FinalDocument,
  DocumentInput,
  RuntimeDocumentJSON,
  // Checklist types
  ChecklistInstance,
  RuntimeChecklist,
  DraftChecklist,
  CompletedChecklist,
  ChecklistInput,
  RuntimeChecklistJSON,
  InferChecklistPayload,
  ProgressiveChecklistPayload,
  ChecklistPath,
  ChecklistFillOptions,
  ChecklistValidationResult,
  ChecklistFillTarget,
  ChecklistFillItemState,
  ChecklistFillState,
  ItemStatusToDataType,
  ItemsToDataType,
  // Bundle types
  BundleInstance,
  RuntimeBundle,
  DraftBundle,
  SignableBundle,
  ExecutedBundle,
  BundleInput,
  RuntimeBundleJSON,
  RuntimeInstance,
  RuntimeBundleContents,
  RuntimeBundleRenderOptions,
  RuntimeBundleRenderedOutput,
  RuntimeBundleRendered,
  BundleInclusionDecision,
  BundleInclusionState,
  BundleInclusionStatus,
  // Shared types
  ArtifactMethods,
  ArtifactInstanceOptions,
  ArtifactLayerRenderOptions,
  LayerRenderOptions,
  ResolverBindingSite,
  RuntimeAsOfInput,
  RuntimeContext,
  RuntimeContextOptions,
  RuntimeCreationOptions,
  // Builder types
  FieldAPI,
  TextFieldBuilder,
  BooleanFieldBuilder,
  NumberFieldBuilder,
  CoordinateFieldBuilder,
  BboxFieldBuilder,
  MoneyFieldBuilder,
  AddressFieldBuilder,
  PhoneFieldBuilder,
  DurationFieldBuilder,
  EmailFieldBuilder,
  UuidFieldBuilder,
  UriFieldBuilder,
  EnumFieldBuilder,
  DateFieldBuilder,
  DatetimeFieldBuilder,
  TimeFieldBuilder,
  PersonFieldBuilder,
  OrganizationFieldBuilder,
  IdentificationFieldBuilder,
  CountryFieldBuilder,
  RegionFieldBuilder,
  MultiselectFieldBuilder,
  PercentageFieldBuilder,
  RatingFieldBuilder,
  FieldsetFieldBuilder,
  ListFieldBuilder,
  PartyAPI,
  PartyBuilder,
  LayerAPI,
  FileLayerBuilderType,
  InlineLayerBuilderType,
  LayerBuilderType,
  AnnexAPI,
  AnnexBuilder,
  Asterdoc,
} from './artifacts'

// ============================================================================
// PRIMITIVES
// ============================================================================

export {
  address,
  attachment,
  bbox,
  coordinate,
  date,
  datetime,
  duration,
  identification,
  metadata,
  money,
  organization,
  partyData,
  percentage,
  person,
  phone,
  rating,
  signature,
  time,
} from './primitives'

// ============================================================================
// RENDERING
// ============================================================================

export { assembleBundle, isAssemblyBytesEntry, producedMimeType, sealBundle } from './rendering'

export { BundleSealError } from './rendering'

// Reading filled PDF forms back into data
export { PdfEncryptedError, PdfExtractionError } from '@asterdoc/render/pdf'
export type {
  PdfExtractedData,
  PdfExtractionEntry,
  PdfExtractionErrorCode,
  PdfExtractionReport,
  PdfExtractionSource,
  PdfExtractionStatus,
  PdfUnboundField,
} from '@asterdoc/render/pdf'

export {
  InlineReactLayerError,
  isReactLayerMimeType,
  reactLayersOf,
  REACT_LAYER_MIME_TYPES,
  REACT_LAYER_RULE,
  UnregisteredLayerRendererError,
} from './rendering'

export type {
  ReactLayerEntry,
  RendererRegistry,
  AssemblyBytesEntry,
  AssemblyContentEntry,
  BundleAssemblyEntry,
  BundleAssemblyOptions,
  AssembledBundleOutput,
  AssembledBundle,
  BundleSealOptions,
  PacketPart,
  PacketPartKind,
  PacketSigner,
  PacketSigningField,
  SealedBundle,
} from './rendering'

// ============================================================================
// VALIDATION
// ============================================================================

export {
  // Type guards
  isForm,
  isDocument,
  isBundle,
  isChecklist,
  isFormField,
  isFormAnnex,
  isFormParty,
  isLayer,
  isParty,
  isSignature,
  isAttachment,
  isAddress,
  isBbox,
  isCoordinate,
  isDuration,
  isIdentification,
  isMetadata,
  isMoney,
  isOrganization,
  isPerson,
  isPhone,
  // Validators
  validateForm,
  canonicalizeFieldValue,
  completePhoneNumber,
  placeDisplayNames,
  fieldInputGuidance,
  validateFieldInput,
  validateFieldsPatch,
  validatePartyInput,
  validatePartiesPatch,
  validateAnnexInput,
  validateAnnexesPatch,
  validateChecklistItemInput,
  validateChecklistItemsPatch,
  validateDocument,
  validateBundle,
  validateChecklist,
  validateFormField,
  validateFormAnnex,
  validateFormParty,
  validateLayer,
  validateChecklistItem,
  validateBundleContentItem,
  validateSignature,
  validateAttachment,
  validateAddress,
  validateBbox,
  validateCoordinate,
  validateDuration,
  validateIdentification,
  validateMetadata,
  validateMoney,
  validateOrganization,
  validatePerson,
  validatePhone,
  // Party validation
  validatePartyForRole,
  isPartyTypeAllowed,
  inferPartyType,
  expectsArrayFormat,
  validatePartyId,
  validatePartiesForRole,
  // Artifact validation
  validateArtifact,
  validateArtifactSchema,
  parseArtifact,
  defReads,
  fieldChildren,
  formOwnership,
  rulesNotChecked,
} from './validation'
export type { DefReads, FieldChild, FormOwnership, RuleNotChecked } from './validation'

export type {
  OwnershipCause,
  ValidationError,
  ValidationSuccess,
  ValidationFailure,
  ValidationResult,
  ValidateOptions,
  PartyValidationResult,
  ExtendedValidationResult,
  ProgressiveValidationResult,
  FieldInputValidationInput,
  FieldsPatchValidationOptions,
  CanonicalizationIssue,
  CanonicalizationMode,
  CanonicalizeOptions,
  CanonicalizeResult,
  PartyInputValidationInput,
  AnnexInputValidationInput,
  ChecklistItemInputValidationInput,
  NormalizedPartyInput,
} from './validation'

// ============================================================================
// INFERENCE (Type utilities)
// ============================================================================

export type {
  JsonSchema,
  FieldToDataType,
  FieldsToDataType,
  InferFormData,
  DeepPartial,
  CompositePropertySpec,
  CompositeShape,
  CompositeValueType,
  // InferFormPayload is already exported from ./artifacts
} from './inference'

export { compile, CANONICAL_SHAPES, isCompositeType, describeCompositeShape } from './inference'

// ============================================================================
// SERIALIZATION
// ============================================================================

export * from './serialization'

// ============================================================================
// CONSTANTS
// ============================================================================

export {
  ASTERDOC_SCHEMA_URL,
  SCHEMA_VERSION,
  SCHEMA_VERSIONS,
  schemaVersionUrl,
  isSchemaVersion,
  readSchemaAddress,
} from '@asterdoc/schemas'
export type { SchemaVersion, SchemaAddress } from '@asterdoc/schemas'

// ============================================================================
// SCHEMA MIGRATION
// ============================================================================

export * from './migration'

// ============================================================================
// FILL STATE (Progressive Filling)
// ============================================================================

export type {
  FillOptions,
  FillTargetOptions,
  FillTargetKind,
  FillTarget,
  FillItemState,
  FillState,
  InapplicableFillItem,
  UnprintedFieldName,
  UnprintedPartyName,
  UnprintedValuePart,
  FillBatch,
  FillBatchOption,
  FillBatchProblem,
  FillBatchRule,
  FillBatchTarget,
  FillBatchWaitingTarget,
  FillBatchRoles,
  ConditionedFillItem,
  BoxCapacity,
  FillBox,
  FitWarning,
} from './fill-state'
export {
  fillBatch,
  fitWarningProblems,
  notApplicableProblems,
  printedPartyMembers,
  unprintedNameProblems,
  unprintedPartProblems,
} from './fill-state'

// ============================================================================
// LOGIC
// ============================================================================

export * from './logic'

// The expression engine (parser, evaluator, type checker, exact decimal) is
// surfaced under the `expr` namespace. Namespaced rather than flat-re-exported
// because @asterdoc/expr and core's own logic surface share names (e.g.
// EvaluationContext); a flat `export *` would silently drop the collisions.
export * as expr from '@asterdoc/expr'

// ============================================================================
// SCHEMAS (Type re-exports from @asterdoc/types)
// ============================================================================

// Artifact types
export type {
  ArtifactBase,
  Form,
  Document,
  Checklist,
  ChecklistItem,
  StatusSpec,
  EnumStatusOption,
  Bundle,
  BundleContentItem,
  Layer,
  InlineLayer,
  FileLayer,
  // Validation rules
  ValidationRule,
  RulesSection,
  RuleSeverity,
} from '@asterdoc/types'

// Block types (fields, fieldsets, annexes, parties)
export type {
  FormField,
  FieldsetField,
  ListField,
  TextField,
  NumberField,
  BooleanField,
  EnumField,
  EmailField,
  UriField,
  UuidField,
  AddressField,
  PhoneField,
  CoordinateField,
  BboxField,
  MoneyField,
  DurationField,
  FormAnnex,
  Party,
  Bindings,
} from '@asterdoc/types'

// Primitive types
export type {
  Coordinate,
  Address,
  Phone,
  Money,
  Duration,
  Person,
  Organization,
  Identification,
  Bbox,
  Metadata,
} from '@asterdoc/types'

// Artifact union type and kind
export type { Artifact, StandardPdfFont } from '@asterdoc/types'
export type ArtifactKind = 'form' | 'document' | 'checklist' | 'bundle'

// ============================================================================
// LOAD
// ============================================================================

export {
  load,
  safeLoad,
  BundleResolverError,
  LoadError,
  // Type guards for artifact discrimination
  isFormInstance,
  isDocumentInstance,
  isBundleInstance,
  isChecklistInstance,
} from './serialization'

export type { AnyArtifactInstance } from './serialization'

// ============================================================================
// TYPES
// ============================================================================

export type {
  SerializationFormat,
  SerializationOptions,
  RenderOptions,
  RuntimeFormRenderOptions,
  RuntimeChecklistRenderOptions,
  InstanceTemplate,
} from './types'

// Re-export from @asterdoc/types
export type { ChecklistData } from '@asterdoc/types'

// Re-export sealing types from @asterdoc/types
export type {
  SigningFieldType,
  SigningField,
  SealingRequest,
  SealingResult,
  SealAdapterDocument,
  SealAdapterRequest,
  SealAdapterResult,
  SealAdapter,
  AnchorLocateQuery,
  LocateHit,
  SealLocator,
  DefinitionIntegrity,
  SealIntegrity,
  UncoveredContent,
} from '@asterdoc/types'

// Content hash and template integrity
export {
  canonicalJson,
  contentHashOf,
  LayerChecksumError,
  SealMismatchError,
  verifyLayerChecksum,
  verifySeal,
  type ChecksumTarget,
  type SealMismatch,
  type SealVerification,
  type VerifySealOptions,
} from './integrity'
export { DefinitionNotJsonError } from './artifacts/shared/definition-origin'

// ============================================================================
// UTILITIES
// ============================================================================

export { validateArtifact as validate } from './validation'
export type { LayerIssueCode, LayerValidationIssue } from './validation'
export { LAYER_ISSUE_CODES } from './validation'
export { validateLayers } from './artifacts/validate-layers'
export type { ValidateLayersOptions, ValidateLayersResult } from './artifacts/validate-layers'
export { buildTemplateTypeEnvironment } from './logic/design-time/validation/validate-templates'
export { isSensitiveField, redactDefsValues, redactedValue } from './logic/shared/sensitive-values'
export { parse } from './serialization'

// ============================================================================
// SECURITY
// ============================================================================

export { assertSafePattern, isSafePattern, createSafeRegex, UnsafePatternError } from './utils/safe-pattern'

// ============================================================================
// CODEGEN
// ============================================================================

export { jsonToDts, jsonToTsModule, jsonToLiteralType } from './codegen'
export type { JsonToTsModuleOptions } from './codegen'

export * from './patch'
