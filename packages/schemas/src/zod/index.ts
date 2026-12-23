// Config
export {
  SCHEMA_VERSIONS,
  SCHEMA_VERSION,
  SCHEMA_BASE,
  MANIFEST_SCHEMA_ID,
  CONFIG_SCHEMA_ID,
  LOCK_SCHEMA_ID,
  REGISTRY_SCHEMA_ID,
  REGISTRY_ITEM_SCHEMA_ID,
  SCHEMA_ROOT_ID,
  SCHEMA_VERSIONED_ID,
  schemaId,
  schemaVersionUrl,
  isSchemaVersion,
  readSchemaAddress,
} from './config'
export type { SchemaVersion, SchemaAddress } from './config'

// Module and Registry
export { AsterdocSchema, AsterdocRegistry } from './module'

// Artifacts
export {
  FormSchema,
  DocumentSchema,
  BundleSchema,
  ChecklistSchema,
  BundleContentItemSchema,
  ChecklistItemSchema,
} from './module'

// Form blocks
export { FormFieldSchema, FormAnnexSchema, FormPartySchema } from './module'

// Field types
export { FieldsetFieldSchema, FORM_FIELD_TYPES, RATING_DEFAULTS } from './artifacts/form/field'
export type { FormFieldType } from './artifacts/form/field'
export { ListFieldSchema } from './artifacts/form/list'
export { FormTestCaseSchema } from './artifacts/form/test-case'
export {
  FieldPatternSchema,
  MAX_PATTERN_INPUT_LENGTH,
  MAX_PATTERN_LENGTH,
  describePatternProblem,
  findPatternProblem,
} from './artifacts/form/pattern'
export type { PatternProblem } from './artifacts/form/pattern'
export { MASK_PATTERN, MaskSchema } from './artifacts/form/mask'

// Shared
export { ArtifactSchema } from './artifacts/shared/base'
export { DATE_PATTERN_REGEX, DATE_PATTERN_RULE } from './artifacts/shared/date-pattern'
export { ArtifactEditionSchema, EDITION_DATE_PATTERN } from './artifacts/shared/edition'
export { ContentRefSchema } from './artifacts/shared/content-ref'
export {
  FormatSchema,
  LayerSchema,
  ValueFormatSchema,
  PdfBindingObjectSchema,
  PdfPathBindingSchema,
  PdfTemplateBindingSchema,
  PDF_BINDING_OBJECT_RULE,
  PDF_BINDING_TEMPLATE_PART_RULE,
  PdfBindingsSchema,
  SignatureSlotSchema,
  SignatureSlotTypeSchema,
} from './artifacts/shared/layer'
export {
  caseInsensitiveAlternative,
  DOCX_MIME_TYPE,
  FORMAT_LAYER_MIME_TYPES,
  isDocxMimeType,
  isFormatLayerMimeType,
  isPdfMimeType,
  LAYER_FORMAT_RULE,
  LAYER_KEY_MIME_TYPES,
  mimeTypesPattern,
  PDF_LAYER_MIME_TYPES,
  isReactLayerMimeType,
  isTextTemplateMimeType,
  TEXT_TEMPLATE_MIME_TYPES,
  LAYER_BINDINGS_RULE,
  REACT_LAYER_MIME_PATTERN,
  REACT_LAYER_MIME_TYPES,
  REACT_LAYER_RULE,
  REACT_LAYER_FORM_ONLY_RULE,
} from './artifacts/shared/layer'

// Primitives
export {
  AddressSchema,
  AttachmentSchema,
  BboxSchema,
  ChecksumSchema,
  CoordinateSchema,
  DurationSchema,
  ISO_8601_DURATION_PATTERN,
  ISO_8601_DURATION_REGEX,
  IdentificationSchema,
  CurrencyCodeSchema,
  MoneySchema,
  MetadataSchema,
  OrganizationSchema,
  PersonSchema,
  PhoneSchema,
  RuntimeOrganizationSchema,
  RuntimePersonSchema,
  SignatureSchema,
  ARTIFACT_NAME_PATTERN,
  IDENTIFIER_PATTERN,
  ARTIFACT_REFERENCE_PATTERN,
  ARTIFACT_VERSION_PATTERN,
  REGISTRY_VERSION_PATTERN,
  compareArtifactVersions,
  REGISTRY_NAMESPACE_PATTERN,
  ARTIFACT_ADDRESS_PATTERN,
  ARTIFACT_COORDINATE_PATTERN,
  COORDINATE_SEGMENT_PATTERN,
  EDITION_KEY_PATTERN,
  CURRENT_EDITION,
  EDITION_KEY_MAX_LENGTH,
  EDITION_KEY_SCHEMA_PATTERN,
  LATEST_VERSION,
  RESERVED_EDITION_KEYS,
  isReservedEditionKey,
  isEditionSelector,
  isVersionSelector,
  ArtifactCoordinateSchema,
  EditionKeySchema,
  EditionSelectorSchema,
  VersionSelectorSchema,
  formatArtifactCoordinate,
  parseArtifactCoordinate,
  type ArtifactCoordinate,
  REGISTRY_ITEM_NAME_MAX_LENGTH,
  REGISTRY_REFERENCE_PATTERN,
  formatRegistryReference,
  parseRegistryReference,
  type RegistryReference,
} from './primitives'

// Expressions
export {
  CondExprSchema,
  DefsSectionSchema,
  ExpressionSchema,
  SCALAR_EXPRESSION_TYPES,
  OBJECT_EXPRESSION_TYPES,
  ALL_EXPRESSION_TYPES,
} from './artifacts/expressions'

// Rules (form-level validation)
export { ValidationRuleSchema, RuleSeveritySchema, RulesSectionSchema } from './artifacts/rules'

// Registry schemas
export {
  GlobalConfigSchema,
  GlobalDefaultsSchema,
  ArtifactOutputFormatSchema,
  RegistryCacheConfigSchema,
  RegistryEntrySchema,
  RegistryEntryObjectSchema,
  LockFileSchema,
  LockedArtifactSchema,
  LockedLayerSchema,
  RegistryIndexSchema,
  RegistryItemSummarySchema,
  RegistryItemNameSchema,
  RegistryVersionKeySchema,
  RegistryVersionEntrySchema,
  RegistryVersionsSchema,
  RegistryEditionEntrySchema,
  RegistryEditionsSchema,
  REGISTRY_ARTIFACT_PATH_MAX_LENGTH,
  REGISTRY_ARTIFACT_PATH_PATTERN,
  REGISTRY_VERSIONS_EMPTY_RULE,
  REGISTRY_EDITIONS_EMPTY_RULE,
  REGISTRY_ITEM_RELEASES_RULE,
  REGISTRY_ITEM_EDITIONS_ONLY_RULE,
  resolveRegistryRelease,
  describeRegistryReleaseFailure,
  listRegistryReleases,
  RegistryItemSchema,
  RegistryLayerSchema,
  RegistryInlineLayerSchema,
  RegistryFileLayerSchema,
} from './registry'

export type {
  GlobalConfig,
  CacheConfig,
  GlobalDefaults,
  ArtifactOutputFormat,
  RegistryCacheConfig,
  RegistryEntry,
  RegistryEntryObject,
  LockFile,
  LockedArtifact,
  LockedLayer,
  RegistryIndex,
  RegistryItemSummary,
  RegistryItemWithEditions,
  RegistryItemWithVersions,
  RegistryVersionEntry,
  RegistryVersions,
  RegistryEditionEntry,
  RegistryEditions,
  RegistryRelease,
  RegistryReleaseEdition,
  RegistryReleaseRequest,
  RegistryReleaseFailure,
  RegistryReleaseResolution,
  RegistryReleaseGroup,
  RegistryListedVersion,
  RegistryItem,
  RegistryLayer,
  RegistryInlineLayer,
  RegistryFileLayer,
} from './registry'

// Manifest
export { ManifestSchema } from './manifest'
export type { Manifest, ManifestArtifactConfig } from './manifest'
