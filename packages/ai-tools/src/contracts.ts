import { EditionSelectorSchema, VersionSelectorSchema } from '@asterdoc/schemas'
import { z } from 'zod'

/**
 * The neutral tool contract is deliberately expressed in the model-facing
 * wire format. Runtime code translates these snake_case fields at its
 * boundary and keeps its TypeScript identifiers idiomatic.
 */

const JsonObjectSchema = z.record(z.string(), z.unknown())

/**
 * The release of a registry artifact a tool input names. Both are optional:
 * the registry manifest states the default of each.
 */
const RegistryReleaseShape = {
  edition: EditionSelectorSchema.optional().describe(
    'Edition key of the registry artifact, such as 2024-03. Omit it, or use "current", for the current edition. Only for an artifact that has editions.',
  ),
  version: VersionSelectorSchema.optional().describe(
    'Version of the registry artifact, such as 1.2.0. Omit it, or use "latest", for the latest version of the edition.',
  ),
}

export const ArtifactSourceSchema = z.object({
  source: z.literal('artifact'),
  artifact: JsonObjectSchema.describe('Asterdoc artifact JSON object'),
  base_url: z.string().url().optional().describe('Base URL for file-backed layers'),
})

export const UrlSourceSchema = z.object({
  source: z.literal('url'),
  url: z.string().url().describe('URL to an Asterdoc artifact JSON file'),
})

export const RegistrySourceSchema = z.object({
  source: z.literal('registry'),
  registry_url: z
    .string()
    .url()
    .optional()
    .describe('Registry base URL. Omit it to use the configured default registry.'),
  artifact_name: z.string().min(1).describe('Artifact name within the registry'),
  ...RegistryReleaseShape,
})

export const SourceSchema = z.discriminatedUnion('source', [
  ArtifactSourceSchema,
  UrlSourceSchema,
  RegistrySourceSchema,
])

export type ArtifactSourceInput = z.infer<typeof ArtifactSourceSchema>
export type UrlSourceInput = z.infer<typeof UrlSourceSchema>
export type RegistrySourceInput = z.infer<typeof RegistrySourceSchema>
export type SourceInput = z.infer<typeof SourceSchema>

const SourceShape = {
  artifact: JsonObjectSchema.optional().describe('Asterdoc artifact JSON object'),
  base_url: z.string().url().optional().describe('Base URL for file-backed layers'),
  url: z.string().url().optional().describe('URL to an Asterdoc artifact JSON file'),
  registry_url: z
    .string()
    .url()
    .optional()
    .describe('Registry base URL. Omit it to use the configured default registry.'),
  artifact_name: z.string().min(1).optional().describe('Artifact name within the registry'),
  ...RegistryReleaseShape,
}

/** An edition or a version names a release of a registry artifact, so it has no meaning for another source. */
function refuseReleaseOutsideRegistry(value: Record<string, unknown>, context: z.RefinementCtx): void {
  if (value.source === 'registry') return
  for (const key of ['edition', 'version']) {
    if (value[key] !== undefined) {
      context.addIssue({ code: 'custom', path: [key], message: `${key} is only allowed when source is "registry"` })
    }
  }
}

/**
 * Provider schemas use one object so providers that cannot represent a
 * discriminated union can still expose the same canonical contract. The
 * Every execute function parses its canonical input schema at entry, so the
 * execution boundary performs source-specific validation exactly once.
 */
export const SourceOperationSchema = z
  .object({
    source: z.enum(['artifact', 'url', 'registry']),
    ...SourceShape,
  })
  .superRefine((value, context) => {
    if (value.source === 'artifact' && value.artifact === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['artifact'],
        message: 'artifact is required when source is "artifact"',
      })
    }
    if (value.source === 'url' && value.url === undefined) {
      context.addIssue({ code: 'custom', path: ['url'], message: 'url is required when source is "url"' })
    }
    if (value.source === 'registry' && value.artifact_name === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['artifact_name'],
        message: 'artifact_name is required when source is "registry"',
      })
    }
    refuseReleaseOutsideRegistry(value, context)
  })

function withSourceFields<T extends z.ZodRawShape>(shape: T) {
  return z
    .object({ source: z.enum(['artifact', 'url', 'registry']), ...SourceShape, ...shape })
    .superRefine((value, context) => {
      const result = SourceSchema.safeParse(value)
      if (!result.success) {
        for (const issue of result.error.issues) {
          context.addIssue({ code: 'custom', path: issue.path, message: issue.message })
        }
      }
      refuseReleaseOutsideRegistry(value, context)
    })
}

export const GetRegistryInputSchema = z.object({
  registry_url: z.string().url().optional().describe('Registry base URL'),
})
export type GetRegistryInput = z.infer<typeof GetRegistryInputSchema>

export const GetArtifactInputSchema = z.object({
  registry_url: z.string().url().optional().describe('Registry base URL'),
  artifact_name: z.string().min(1).describe('Artifact name within the registry'),
  ...RegistryReleaseShape,
  include_instructions: z.boolean().optional().default(true),
  include_agent_instructions: z.boolean().optional().default(true),
})
export type GetArtifactInput = z.infer<typeof GetArtifactInputSchema>

export const InspectArtifactInputSchema = withSourceFields({
  sections: z
    .array(z.enum(['metadata', 'fields', 'parties', 'annexes', 'items', 'layers']))
    .min(1)
    .optional()
    .describe('Sections to include; defaults to every available section'),
  max_items: z
    .number()
    .int()
    .positive()
    .max(500)
    .optional()
    .default(100)
    .describe('Maximum entries returned for each selected section'),
})
export type InspectArtifactInput = z.infer<typeof InspectArtifactInputSchema>

export const ValidateOptionsSchema = z
  .object({
    schema: z.boolean().optional().default(true),
    logic: z.boolean().optional().default(true),
  })
  .optional()

export const ValidateArtifactInputSchema = withSourceFields({
  options: ValidateOptionsSchema,
})
export type ValidateArtifactInput = z.infer<typeof ValidateArtifactInputSchema>

export const ValidateInputTargetSchema = z.enum(['field', 'party', 'annex', 'checklist_item'])

const ValidateInputSelectorsSchema = {
  target: ValidateInputTargetSchema.describe('Artifact target to validate'),
  field_path: z.string().optional().describe('Field path for target="field"'),
  role_id: z.string().optional().describe('Party role ID for target="party"'),
  index: z.number().int().nonnegative().optional().describe('Party index, default 0'),
  annex_id: z.string().optional().describe('Annex ID for target="annex"'),
  item_id: z.string().optional().describe('Checklist item ID for target="checklist_item"'),
  value: z
    .unknown()
    .describe(
      'Value supplied for the selected target; for target="annex", an Attachment { name, mimeType, checksum? }',
    ),
}

export const ValidateInputValueSchema = withSourceFields({
  ...ValidateInputSelectorsSchema,
  as: z
    .array(z.string())
    .optional()
    .describe(
      'Form only: the party role ids the fill is for, as given to fill. A value for a field, party or annex of another role is then refused',
    ),
  given: z
    .array(z.string())
    .optional()
    .describe('Form only, and only with as: the party role ids whose completed parts the fill reads, as given to fill'),
})
export type ValidateInputValue = z.infer<typeof ValidateInputValueSchema>

export const FillDataSchema = JsonObjectSchema.describe(
  "Form payload { fields, parties, annexes } or checklist item values. parties is keyed by role ID: a role with max 1 takes one party object, a role with max above 1 takes an array of party objects. A text field with a mask, such as ###-##-####, takes its value with or without the mask's separators and stores it without them. A field set to null is left empty on purpose: it gets no default.",
)

const EVALUATION_CONTEXT_DESCRIPTION =
  'The evaluation_context of the last fill, update_fill or get_fill_state result of this draft. Pass it back unchanged in each later call: it holds the fixed clock of the draft and the party roles the fill is for'

/**
 * The party roles of a fill. They stay with the draft in `evaluation_context`,
 * so a later call that passes the context back states neither.
 */
const FillRolesShape = {
  as: z
    .array(z.string())
    .optional()
    .describe(
      'Form only: the party role ids whose parts this fill completes. The roles come from the task, never from the documents: name them when the task is to fill for one party, such as only the applicant. A value in the part of another role is then refused, and only the parts of these roles are demanded. Omit it to fill every part of the form. inspect_artifact shows who gives each item as filled_by. The roles stay with the draft: a later call that passes evaluation_context back does not state them again',
    ),
  given: z
    .array(z.string())
    .optional()
    .describe(
      'Form only, and only with as: the party role ids whose completed parts data already holds. The fill reads these parts and does not demand them. The tools do not check that a given value did not change. A role is in as or in given, not in both',
    ),
}

export const FillInputSchema = withSourceFields({
  data: FillDataSchema,
  ...FillRolesShape,
  evaluation_context: JsonObjectSchema.optional().describe(EVALUATION_CONTEXT_DESCRIPTION),
})
export type FillInput = z.infer<typeof FillInputSchema>

export const FillStateInputSchema = withSourceFields({
  data: FillDataSchema.optional().default({}),
  ...FillRolesShape,
  evaluation_context: JsonObjectSchema.optional().describe(EVALUATION_CONTEXT_DESCRIPTION),
  include_optional: z.boolean().optional().default(false),
})
export type FillStateInput = z.infer<typeof FillStateInputSchema>

export const UpdateFillInputSchema = withSourceFields({
  data: FillDataSchema.describe(
    'Current form or checklist draft payload: data from the last fill or update_fill, never values',
  ),
  patch: FillDataSchema.optional().describe('Values to merge into the current draft'),
  clear: z.array(z.string().min(1)).optional().default([]).describe('Schema-qualified paths to clear'),
  reset: z.array(z.string().min(1)).optional().default([]).describe('Schema-qualified paths to reset'),
  ...FillRolesShape,
  evaluation_context: JsonObjectSchema.optional().describe(EVALUATION_CONTEXT_DESCRIPTION),
})
export type UpdateFillInput = z.infer<typeof UpdateFillInputSchema>

export const RenderInputSchema = withSourceFields({
  data: FillDataSchema.nullable()
    .optional()
    .describe(
      'Form or checklist payload with the values to render; documents do not require data. A form or checklist with no values is refused unless blank is true',
    ),
  blank: z
    .boolean()
    .optional()
    .default(false)
    .describe(
      'Render a form or checklist with no values, as a blank copy. Without it, missing or empty data is refused',
    ),
  ...FillRolesShape,
  evaluation_context: JsonObjectSchema.optional().describe(EVALUATION_CONTEXT_DESCRIPTION),
  layer: z.string().optional().describe('Layer key; defaults to the artifact default layer'),
  presentation: z
    .object({
      max_bytes: z.number().int().positive().optional(),
      include_content: z.boolean().optional().default(true),
    })
    .optional()
    .describe(
      'Optional application-facing output limit; include_content false removes content from the returned result',
    ),
})
export type RenderInput = z.infer<typeof RenderInputSchema>

export const ExtractInputSchema = withSourceFields({
  pdf: z.string().min(1).optional().describe('The filled PDF, base64-encoded. Give this or pdf_url.'),
  pdf_url: z.string().url().optional().describe('URL of the filled PDF. Give this or pdf.'),
  layer: z.string().optional().describe('PDF layer key; required when the artifact has more than one PDF layer'),
})
export type ExtractInput = z.infer<typeof ExtractInputSchema>

export const PlaceCandidateSchema = z.object({
  code: z.string().describe('ISO 3166-1 alpha-2 country code or full ISO 3166-2 subdivision code'),
  name: z.string().describe('The place name to show the person'),
})

export const ToolErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
  path: z.array(z.union([z.string(), z.number()])).optional(),
  retryable: z.boolean().optional(),
  keyword: z
    .literal('render')
    .optional()
    .describe('"render" for a value the layer cannot render, with layer and pdf_field'),
  layer: z.string().optional().describe('For a render problem: the layer that cannot render the value'),
  pdf_field: z.string().optional().describe('For a render problem: the PDF field that cannot hold the value'),
  candidates: z
    .array(PlaceCandidateSchema)
    .optional()
    .describe('For an input that names no place or more than one: the places to ask the person to choose from'),
})

export const ValidationIssueSchema = z.object({
  message: z.string(),
  path: z.array(z.union([z.string(), z.number()])).optional(),
})

export type ToolError = z.infer<typeof ToolErrorSchema>
export type ValidationIssue = z.infer<typeof ValidationIssueSchema>

export type FormPayload = {
  fields: Record<string, unknown>
  parties?: Record<string, unknown>
  annexes?: Record<string, unknown>
  [key: string]: unknown
}

export type ChecklistPayload = Record<string, boolean | string>

export const RegistryEditionOutputSchema = z.object({
  key: z.string().describe('Edition key: the value to pass as edition'),
  label: z.string().describe("The issuer's edition text, such as Rev. March 2024"),
  date: z.string().optional(),
  effective_from: z.string().optional(),
  latest_version: z.string().describe('The version used when a request names none'),
  versions: z.array(z.string()).describe('Every version of this edition, the latest first'),
})

/**
 * The releases of a registry artifact. An artifact that has editions carries
 * `current_edition` and `editions`; an artifact that has none carries
 * `latest_version` and `versions`. Never both.
 */
const RegistryReleasesOutputShape = {
  current_edition: z.string().optional().describe('Key of the edition used when a request names none'),
  editions: z.array(RegistryEditionOutputSchema).optional().describe('Every edition, the current one first'),
  latest_version: z.string().optional().describe('The version used when a request names none'),
  versions: z.array(z.string()).optional().describe('Every version, the latest first'),
}
export const RegistryReleasesOutputSchema = z.object(RegistryReleasesOutputShape)
export type RegistryReleasesOutput = z.infer<typeof RegistryReleasesOutputSchema>

export const RegistryItemOutputSchema = z.object({
  name: z.string(),
  kind: z.enum(['form', 'document', 'checklist', 'bundle']),
  title: z.string().optional(),
  description: z.string().optional(),
  tags: z.array(z.string()).optional(),
  ...RegistryReleasesOutputShape,
})
export type RegistryItemOutput = z.infer<typeof RegistryItemOutputSchema>

export const InstructionContentSchema = z.object({
  kind: z.enum(['inline', 'file']),
  mime_type: z.string().optional(),
  path: z.string().optional(),
  content: z.string(),
  encoding: z.enum(['utf-8', 'base64']),
})
export type InstructionContent = z.infer<typeof InstructionContentSchema>

export const ValidateArtifactOutputSchema = z.object({
  valid: z.boolean(),
  artifact_kind: z.enum(['form', 'document', 'bundle', 'checklist']).optional(),
  issues: z.array(ValidationIssueSchema).optional(),
  /** Findings that do not fail validation, such as a PDF-bound text field with no length bound. */
  warnings: z.array(ValidationIssueSchema).optional(),
  error: ToolErrorSchema.optional(),
})

export const ValidateInputOutputSchema = z.object({
  valid: z.boolean(),
  target: ValidateInputTargetSchema,
  artifact_kind: z.enum(['form', 'document', 'bundle', 'checklist']).optional(),
  normalized_value: z.unknown().optional(),
  errors: z.array(ToolErrorSchema).optional(),
  error: ToolErrorSchema.optional(),
})

export const RuleViolationSchema = z.object({
  rule_id: z.string().describe('Key of the violated rule in the artifact rules section; a stable code for the failure'),
  message: z.string().describe('The rule message'),
  paths: z
    .array(z.string())
    .optional()
    .describe('Field paths the failure attaches to; absent, it is about the whole form'),
  values: z
    .array(z.object({ path: z.string(), value: z.string() }))
    .optional()
    .describe(
      'The values the rule read, as printed. A sensitive value shows as [redacted] with its kind and length: ask the person to check it, never to read it back',
    ),
})

export const IncompleteSchema = z.object({
  open_required: z
    .array(z.string())
    .describe('The required items with no value that can be answered now, such as fields.email or parties.tenant'),
  failing_rules: z
    .array(RuleViolationSchema.omit({ values: true }))
    .describe('The rules of the artifact that the values break. get_fill_state also shows the values each rule read'),
  problems: z
    .array(z.object({ path: z.string(), message: z.string() }))
    .optional()
    .describe('Anything else that keeps it open, such as a value of a field that does not apply'),
  omitted: z
    .number()
    .optional()
    .describe('Entries left out of these lists because there are many; get_fill_state shows every one'),
})

const CompletionShape = {
  complete: z
    .boolean()
    .describe(
      'true when every required item has a value and every rule passes. A draft that is not complete is not done',
    ),
  incomplete: IncompleteSchema.optional().describe('Only when complete is false: what keeps the draft open'),
}

export const FillOutputSchema = z.object({
  accepted: z.boolean(),
  ...CompletionShape,
  artifact_kind: z.enum(['form', 'document', 'bundle', 'checklist']).optional(),
  data: z
    .record(z.string(), z.unknown())
    .optional()
    .describe(
      'The draft payload to pass as data to the next fill, update_fill, get_fill_state, validate or render call. For a form it holds only the values given, never a default, so a default goes away when its field stops applying',
    ),
  values: z
    .record(z.string(), z.unknown())
    .optional()
    .describe(
      'Form only: the values the form holds, the given values and the default of each field that applies. Read these to confirm or show the form; do not pass them back as data',
    ),
  display: z
    .record(z.string(), z.string())
    .optional()
    .describe(
      'Words for each stored country and region code, keyed by path (fields.home_address.region: Ontario, Canada). Confirm values to the person with these, never with a bare code',
    ),
  evaluation_context: z.record(z.string(), z.unknown()).optional(),
  errors: z.array(ToolErrorSchema).optional(),
  error: ToolErrorSchema.optional(),
})

/** Update returns the same lossless draft contract as fill. */
export const UpdateFillOutputSchema = FillOutputSchema

export const RuleNotCheckedSchema = z.object({
  rule_id: z.string().describe('Key of the rule in the artifact rules section'),
  reason: z
    .enum(['outside', 'given'])
    .describe(
      'outside: the rule reads the part of a role that is neither in as nor in given. given: the rule reads only given parts, which this fill cannot correct',
    ),
  roles: z
    .array(z.string())
    .describe(
      'For outside: the party role ids to add to as or given so that the rule is checked. For given: the given roles the rule reads',
    ),
})

const FilledBySchema = z
  .array(z.string())
  .nullable()
  .describe(
    'On a form that states who gives each item: the party role ids of which one gives this item, or null for an item that no party gives',
  )

export const FillTargetSchema = z.object({
  kind: z.enum(['field', 'party', 'annex', 'item']).describe('field, party, or annex for a form; item for a checklist'),
  key: z.string().describe('Field path, party role ID, annex ID, or checklist item ID'),
  required: z.boolean(),
  order: z.number().describe('Declaration order'),
})

export const FillBoxSchema = z.object({
  path: z.string().describe('The value the box prints, as the fill state keys it, such as children[0].name'),
  layer: z.string().describe('The PDF layer'),
  pdf_field: z.string().describe('The AcroForm field'),
  size: z.number().describe('The font size in points a short value prints at: the own size of the box'),
  characters: z.number().describe('Characters of usual text that print at size'),
  minimum_size: z.number().describe('The smallest font size in points a value shrinks to'),
  characters_at_minimum: z
    .number()
    .describe(
      'Characters of usual text that print at minimum_size; a longer value does not fit, and a render refuses it',
    ),
  lines: z.number().optional().describe('For a multi-line box, the lines it holds at size'),
  max_length: z.number().optional().describe('The MaxLen of the PDF field, which caps both counts'),
  comb: z.number().optional().describe('The comb cells of the box: one character in each'),
  shared_with: z
    .array(z.string())
    .optional()
    .describe('A template prints the box: the other values it prints there. The capacity is that of the whole box'),
})

export const FillItemStateSchema = FillTargetSchema.extend({
  visible: z.boolean(),
  status: z.enum(['hidden', 'optional', 'required']),
  filled: z.boolean(),
  blockedBy: z
    .array(z.string())
    .describe(
      'Unfilled targets this target waits on: an answer that keeps it hidden, or its party role when the data has no such party',
    ),
  boxes: z
    .array(FillBoxSchema)
    .optional()
    .describe(
      'The PDF text boxes that print free text of this target, with how much text each holds. Before a long text, put as much of the answer in the box as fits',
    ),
  filled_by: FilledBySchema.optional(),
  out_of_fill: z
    .boolean()
    .optional()
    .describe(
      'Only in a fill for named party roles: the target belongs to a role outside as, so no answer of this fill opens it',
    ),
})

export const FillStateOutputSchema = z.object({
  artifact_kind: z.enum(['form', 'document', 'bundle', 'checklist']).optional(),
  phase: z.string(),
  summary: z.object({
    required_total: z.number(),
    required_done: z.number(),
    required_remaining: z.number(),
    completion_percent: z.number(),
  }),
  defs_values: z.record(z.string(), z.unknown()).optional(),
  rules: z.object({
    valid: z.boolean(),
    errors: z.array(RuleViolationSchema),
    warnings: z.array(RuleViolationSchema),
    not_checked: z
      .array(RuleNotCheckedSchema)
      .optional()
      .describe(
        'The rules this fill for named party roles did not check. The data is valid for the roles of the fill; these rules are checked in a fill that names the listed roles too',
      ),
  }),
  open_required: z.array(FillItemStateSchema),
  open_optional: z.array(FillItemStateSchema),
  blocked: z.array(FillItemStateSchema),
  done: z.array(FillItemStateSchema),
  not_applicable: z
    .array(
      z.object({
        path: z.string(),
        message: z.string(),
        cause: z
          .enum(['scope', 'absent'])
          .optional()
          .describe(
            'For a value refused because of who gives the item. scope: the item belongs to a role that this fill is neither for nor given. absent: the item belongs to a role with no party in the data; add the party or remove the value',
          ),
      }),
    )
    .optional(),
  unprinted_names: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
  unprinted_parts: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
  fit_warnings: z
    .array(z.object({ path: z.string(), message: z.string() }))
    .optional()
    .describe(
      'Values that do not fit their PDF text box even at the minimum size: the data stays valid, and a render refuses each one',
    ),
  candidates: z.array(FillTargetSchema),
  next: FillTargetSchema.nullable(),
  evaluation_context: z.record(z.string(), z.unknown()).optional(),
  errors: z
    .array(ToolErrorSchema)
    .optional()
    .describe('What fill refuses for this data, such as a value in the part of a role the fill is not for'),
  error: ToolErrorSchema.optional(),
})

export const RenderOutputSchema = z.object({
  success: z.boolean(),
  artifact_kind: z.enum(['form', 'document', 'bundle', 'checklist']).optional(),
  complete: CompletionShape.complete
    .optional()
    .describe(
      'For a rendered form or checklist with values: true when every required item has a value and every rule passes. success says only that a file was made: with complete false the file is a draft, so do not hand it over as finished',
    ),
  incomplete: CompletionShape.incomplete,
  content: z.string().optional(),
  encoding: z.enum(['utf-8', 'base64']).optional(),
  mime_type: z.string().optional(),
  byte_length: z.number().optional(),
  truncated: z.boolean().optional(),
  validation_issues: z.array(ValidationIssueSchema).optional(),
  errors: z.array(ToolErrorSchema).optional(),
  error: ToolErrorSchema.optional(),
})

export const GetRegistryOutputSchema = z.object({
  registry_url: z.string().optional(),
  name: z.string().optional().describe('Registry name'),
  description: z.string().optional(),
  items: z.array(RegistryItemOutputSchema),
  error: ToolErrorSchema.optional(),
})

export const GetArtifactOutputSchema = z.object({
  artifact: z.record(z.string(), z.unknown()).optional(),
  artifact_name: z.string().optional(),
  edition: z
    .string()
    .optional()
    .describe('Key of the edition that was read. Absent for an artifact that has no editions.'),
  version: z.string().optional().describe('The version that was read'),
  releases: RegistryReleasesOutputSchema.optional().describe('Every release of this artifact the registry lists'),
  base_url: z.string().optional(),
  instructions: InstructionContentSchema.optional(),
  agent_instructions: InstructionContentSchema.optional(),
  error: ToolErrorSchema.optional(),
})

export const InspectArtifactOutputSchema = z.object({
  artifact_kind: z.enum(['form', 'document', 'bundle', 'checklist']).optional(),
  name: z.string().optional(),
  version: z.string().optional(),
  title: z.string().optional(),
  description: z.string().optional(),
  sections: z.record(z.string(), z.unknown()),
  truncated: z.boolean(),
  error: ToolErrorSchema.optional(),
})

export const ExtractionEntrySchema = z.object({
  path: z.string().describe('The binding target, as written in the layer bindings'),
  status: z
    .enum(['recovered', 'from_artifact', 'empty', 'not_recoverable', 'unparseable'])
    .describe(
      "from_artifact: a value the PDF does not hold in full, completed from the artifact's declarations, such as a phone's calling code from the field's countryCode or assumed from the layer's phone.region, or a party's id; reason says what was taken",
    ),
  sources: z.array(
    z.object({
      field: z.string().describe('AcroForm field name'),
      value: z.string().optional().describe('Raw PDF value, when the field has one'),
    }),
  ),
  reason: z.string().optional(),
  lossy: z
    .boolean()
    .optional()
    .describe(
      "Set on every recovered and from_artifact entry: true when the format the PDF printed the value with drops detail, or a part of it was assumed, such as a phone's calling code from phone.region, so the value is the person's answer but may differ from the one filled",
    ),
})

export const ExtractOutputSchema = z.object({
  success: z.boolean(),
  artifact_kind: z.enum(['form', 'document', 'bundle', 'checklist']).optional(),
  layer: z.string().optional().describe('The PDF layer the PDF was read against'),
  data: z
    .record(z.string(), z.unknown())
    .optional()
    .describe('Recovered values as a form payload { fields, parties }; pass it to fill to validate'),
  report: z
    .object({
      entries: z.array(ExtractionEntrySchema),
      unbound: z
        .array(
          z.object({
            field: z.string(),
            type: z.enum(['text', 'checkbox', 'radio', 'dropdown']),
            value: z.string(),
          }),
        )
        .describe('PDF fields with values that no binding covers'),
    })
    .optional(),
  validation_issues: z.array(ValidationIssueSchema).optional(),
  error: ToolErrorSchema.optional(),
})

// Public result types are inferred from the same schemas exposed to adapters.
// Keeping these aliases beside the schema declarations prevents handwritten
// adapter contracts from drifting away from the neutral wire format.
export type ValidateArtifactOutput = z.infer<typeof ValidateArtifactOutputSchema>
export type ValidateInputOutput = z.infer<typeof ValidateInputOutputSchema>
export type Completion = Pick<z.infer<typeof FillOutputSchema>, 'complete' | 'incomplete'>
export type FillOutput = z.infer<typeof FillOutputSchema>
export type FillStateOutput = z.infer<typeof FillStateOutputSchema>
export type RuleViolation = z.infer<typeof RuleViolationSchema>
export type RuleNotChecked = z.infer<typeof RuleNotCheckedSchema>
export type FillTarget = z.infer<typeof FillTargetSchema>
export type FillItemState = z.infer<typeof FillItemStateSchema>
export type FillBox = z.infer<typeof FillBoxSchema>
export type UpdateFillOutput = z.infer<typeof UpdateFillOutputSchema>
export type RenderOutput = z.infer<typeof RenderOutputSchema>
export type GetRegistryOutput = z.infer<typeof GetRegistryOutputSchema>
export type GetArtifactOutput = z.infer<typeof GetArtifactOutputSchema>
export type InspectArtifactOutput = z.infer<typeof InspectArtifactOutputSchema>
export type ExtractOutput = z.infer<typeof ExtractOutputSchema>

export const operationNames = [
  'get_registry',
  'get_artifact',
  'inspect_artifact',
  'validate_artifact',
  'validate_input',
  'fill',
  'get_fill_state',
  'update_fill',
  'render',
  'extract',
] as const

export type OperationName = (typeof operationNames)[number]
