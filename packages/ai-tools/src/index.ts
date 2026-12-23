import {
  ArtifactSourceSchema,
  ExtractInputSchema,
  ExtractOutputSchema,
  FillInputSchema,
  FillStateInputSchema,
  GetArtifactInputSchema,
  GetRegistryInputSchema,
  InspectArtifactInputSchema,
  RenderInputSchema,
  SourceOperationSchema,
  SourceSchema,
  UpdateFillInputSchema,
  ValidateArtifactInputSchema,
  ValidateInputValueSchema,
  ValidateArtifactOutputSchema,
  ValidateInputOutputSchema,
  FillOutputSchema,
  UpdateFillOutputSchema,
  FillStateOutputSchema,
  RenderOutputSchema,
  GetRegistryOutputSchema,
  GetArtifactOutputSchema,
  InspectArtifactOutputSchema,
  operationNames,
  type ExtractInput,
  type ExtractOutput,
  type FillInput,
  type FillStateInput,
  type GetArtifactInput,
  type GetRegistryInput,
  type InspectArtifactInput,
  type RenderInput,
  type UpdateFillInput,
  type ValidateArtifactInput,
  type ValidateInputValue,
  type FillOutput,
  type UpdateFillOutput,
  type FillStateOutput,
  type GetArtifactOutput,
  type GetRegistryOutput,
  type InspectArtifactOutput,
  type OperationName,
  type RenderOutput,
  type ValidateArtifactOutput,
  type ValidateInputOutput,
} from './contracts'
import type { AsterdocToolsConfig } from './config'
import type { output } from 'zod'

export * from './contracts'
export { configForExecution, createToolExecutionContext } from './context'
export {
  attachModelOutputSerialization,
  boundModelValue,
  DEFAULT_MODEL_OUTPUT_MAX_BYTES,
  toModelOutput,
  truncateContent,
} from './model-output'
export type { ToolResultOutput } from './model-output'
export type { ToolExecutionContext, RequestCache } from './context'
export type { AsterdocToolsConfig } from './config'
export { resolveSource } from './resolve-source'
export { artifactFileResolver } from './form-loader'
export type { ResolvedSource } from './resolve-source'
export {
  safeFetch,
  validateFetchUrl,
  fetchRegistryIndex,
  fetchRegistryIndexResponse,
  fetchRegistryArtifact,
  summarizeRegistryReleases,
  RegistryArtifactError,
  resolveRelativeUrl,
  bytesToBase64,
  bytesToText,
  MAX_INDEX_SIZE,
  MAX_ITEM_SIZE,
  MAX_INSTRUCTIONS_SIZE,
  MAX_LAYER_FILE_SIZE,
  FETCH_TIMEOUT_MS,
  DEFAULT_MAX_REDIRECTS,
} from './registry-client'
export type {
  FetchPolicy,
  FetchedRegistryArtifact,
  FetchedRegistryIndex,
  RegistryArtifactErrorCode,
  RegistryArtifactRequest,
} from './registry-client'
export type { RegistryIndex, RegistryItemSummary, RegistryRelease, RegistryReleaseFailure } from '@asterdoc/schemas'

// These wrappers keep the package root free of document-core and renderer
// imports. The implementation module is loaded only when an operation runs.
export async function executeGetRegistry(
  input: GetRegistryInput | Record<string, unknown> = {},
  config?: AsterdocToolsConfig,
): Promise<GetRegistryOutput> {
  return (await import('./tools/get-registry')).executeGetRegistry(input, config)
}

export async function executeGetArtifact(
  input: GetArtifactInput | Record<string, unknown>,
  config?: AsterdocToolsConfig,
): Promise<GetArtifactOutput> {
  return (await import('./tools/get-artifact')).executeGetArtifact(input, config)
}

export async function executeInspectArtifact(
  input: InspectArtifactInput | Record<string, unknown>,
  config?: AsterdocToolsConfig,
): Promise<InspectArtifactOutput> {
  return (await import('./tools/inspect-artifact')).executeInspectArtifact(input, config)
}

export async function executeValidateArtifact(
  input: ValidateArtifactInput | Record<string, unknown>,
  config?: AsterdocToolsConfig,
): Promise<ValidateArtifactOutput> {
  return (await import('./tools/validate')).executeValidateArtifact(input, config)
}

export async function executeValidateInput(
  input: ValidateInputValue | Record<string, unknown>,
  config?: AsterdocToolsConfig,
): Promise<ValidateInputOutput> {
  return (await import('./tools/validate-input')).executeValidateInput(input, config)
}

export async function executeFill(
  input: FillInput | Record<string, unknown>,
  config?: AsterdocToolsConfig,
): Promise<FillOutput> {
  return (await import('./tools/fill')).executeFill(input, config)
}

export async function executeGetFillState(
  input: FillStateInput | Record<string, unknown>,
  config?: AsterdocToolsConfig,
): Promise<FillStateOutput> {
  return (await import('./tools/get-fill-state')).executeGetFillState(input, config)
}

export async function executeUpdateFill(
  input: UpdateFillInput | Record<string, unknown>,
  config?: AsterdocToolsConfig,
): Promise<UpdateFillOutput> {
  return (await import('./tools/update-fill')).executeUpdateFill(input, config)
}

export async function executeRender(
  input: RenderInput | Record<string, unknown>,
  config?: AsterdocToolsConfig,
): Promise<RenderOutput> {
  return (await import('./tools/render')).executeRender(input, config)
}

export async function executeExtract(
  input: ExtractInput | Record<string, unknown>,
  config?: AsterdocToolsConfig,
): Promise<ExtractOutput> {
  return (await import('./tools/extract')).executeExtract(input, config)
}

export const toolDefinitions = {
  get_registry: {
    name: 'get_registry',
    description: 'Discover the artifacts available in an Asterdoc registry, with the editions and versions of each.',
    input_schema: GetRegistryInputSchema,
    output_schema: GetRegistryOutputSchema,
    execute: executeGetRegistry,
  },
  get_artifact: {
    name: 'get_artifact',
    description:
      'Retrieve one artifact and optionally its instructions from an Asterdoc registry. Names the current edition and latest version unless edition or version is given.',
    input_schema: GetArtifactInputSchema,
    output_schema: GetArtifactOutputSchema,
    execute: executeGetArtifact,
  },
  inspect_artifact: {
    name: 'inspect_artifact',
    description:
      'Return a bounded, selectable description of an artifact schema, targets, and layers. On a form that states who gives each item, each field, party role and annex carries filled_by: the party role ids of which one gives it.',
    input_schema: InspectArtifactInputSchema,
    output_schema: InspectArtifactOutputSchema,
    execute: executeInspectArtifact,
  },
  validate_artifact: {
    name: 'validate_artifact',
    description: 'Validate an artifact definition against the Asterdoc schema and logic rules.',
    input_schema: ValidateArtifactInputSchema,
    output_schema: ValidateArtifactOutputSchema,
    execute: executeValidateArtifact,
  },
  validate_input: {
    name: 'validate_input',
    description:
      'Validate and normalize one field, party, annex, or checklist item value using the owning artifact API. It has no fill data, so it cannot check that the party of a role is in the data.',
    input_schema: ValidateInputValueSchema,
    output_schema: ValidateInputOutputSchema,
    execute: executeValidateInput,
  },
  fill: {
    name: 'fill',
    description:
      'Apply a seed payload to a form or checklist, reporting supplied-value acceptance separately from completeness. While complete is false, incomplete lists the open required items and the failing rules. To fill a form for one party only, name its roles in as: a value in the part of another role is then refused.',
    input_schema: FillInputSchema,
    output_schema: FillOutputSchema,
    execute: executeFill,
  },
  get_fill_state: {
    name: 'get_fill_state',
    description:
      'Inspect truthful draft progress, missing targets, rules, blocking, and the recommended next target. In a fill for named party roles, only their parts are open, and rules.not_checked lists the rules the fill did not check.',
    input_schema: FillStateInputSchema,
    output_schema: FillStateOutputSchema,
    execute: executeGetFillState,
  },
  update_fill: {
    name: 'update_fill',
    description:
      'Merge, clear, or reset an existing form or checklist draft while preserving untouched data and evaluation context. While complete is false, incomplete lists the open required items and the failing rules.',
    input_schema: UpdateFillInputSchema,
    output_schema: UpdateFillOutputSchema,
    execute: executeUpdateFill,
  },
  render: {
    name: 'render',
    description:
      'Render a form, document, or checklist using its selected layer and configured renderer. A draft renders too: complete says whether the form is finished, and incomplete what is still open or fails a rule.',
    input_schema: RenderInputSchema,
    output_schema: RenderOutputSchema,
    execute: executeRender,
  },
  extract: {
    name: 'extract',
    description:
      "Read a filled PDF form back into form data through the artifact's PDF layer bindings, with a per-field report. Reads AcroForm fields only; flattened or scanned PDFs need the hosted extraction service.",
    input_schema: ExtractInputSchema,
    output_schema: ExtractOutputSchema,
    execute: executeExtract,
  },
} as const

export type ToolDefinitions = typeof toolDefinitions
export type OperationInput<Name extends OperationName> = output<ToolDefinitions[Name]['input_schema']>
export type OperationOutput<Name extends OperationName> = output<ToolDefinitions[Name]['output_schema']>
export { operationNames }
export { SourceSchema, SourceOperationSchema, ArtifactSourceSchema }
