/**
 * `validateLayers()`: an artifact checked with the files it refers to. It sits
 * above the form runtime, which it uses to render each test of a form, so
 * the validation modules the runtime depends on never import the runtime.
 */

import type { StandardSchemaV1 } from '@standard-schema/spec'
import type { Form, FormField, Resolver } from '@asterdoc/types'
import { PdfBindingKeyError } from '@asterdoc/render'
import { PdfModel } from '@asterdoc/render/pdf'
import { validateFileTemplates } from '@/logic/design-time/validation/validate-templates'
import { hasTemplateLayers, validate, validateArtifactSchema } from '@/validation/artifact'
import { validateFileReferences } from '@/validation/file-references'
import { atPath, withInlineParts, type ArtifactPart } from '@/validation/inline-parts'
import { validatePdfLayers, type LayerValidationIssue, type PdfModelLoader } from '@/validation/pdf-layers'
import { layerBindingPath } from '@/validation/layer-binding-path'
import { validateLayerLocaleWords } from '@/validation/locale-words'
import {
  validateFilePlaceComparisons,
  validatePlaceComparisons,
  validatePlaceFormats,
} from '@/validation/place-definitions'
import { validateValueFormats } from '@/validation/value-formats'
import { validateListPresence } from '@/validation/list-presence'
import type { ValidateOptions, ValidationError } from '@/types'
import { loadFormEachLayer } from './form/form'
import { testDrafts, type FormTestReport } from './form/form-tests'

type LayerLoad = Awaited<ReturnType<typeof loadFormEachLayer>>

function testValueIssues(form: Form, loaded: LayerLoad): LayerValidationIssue[] {
  const tests = form.tests ?? []
  if (tests.length === 0) return []
  const layers = loaded.layers
  const draftOf = testDrafts(loaded.instance)
  const issues: LayerValidationIssue[] = []
  for (const test of tests) {
    const reported = new Set<string>()
    const draft = draftOf(test)
    if (!draft.success || !draft.data.isValid()) continue
    const problems = layers.flatMap((layer) => draft.data.renderProblems(layer))
    for (const error of problems) {
      if (error.layer === undefined) continue
      const once = `${error.layer}\u0000${error.field}`
      if (reported.has(once)) continue
      reported.add(once)
      const layerDef = form.layers?.[error.layer]
      issues.push({
        message: `Layer "${error.layer}", test "${test.name}": a render of the values of this test fails. ${error.message.replace(/^Layer "[^"]*": /, '')}`,
        path: error.pdfField ? layerBindingPath(error.layer, layerDef, error.pdfField) : ['layers', error.layer],
        severity: 'error',
      })
    }
  }
  return issues
}

function fieldDefinitionPath(form: Form, segments: readonly string[]): string[] | undefined {
  if (segments.length === 0) return undefined
  const fieldsMap = form.fields ?? {}
  const first = segments[0]!
  if (!Object.hasOwn(fieldsMap, first)) return undefined
  const path: string[] = ['fields', first]
  let current: FormField = fieldsMap[first]!

  for (let i = 1; i < segments.length; i++) {
    const segment = segments[i]!
    if (current.type === 'fieldset') {
      if (!Object.hasOwn(current.fields, segment)) break
      path.push('fields', segment)
      current = current.fields[segment]!
    } else if (current.type === 'list') {
      if (!/^\d+$/.test(segment)) break
      path.push('item')
      current = current.item
    } else {
      break
    }
  }

  if ('default' in current && current.default !== undefined) {
    path.push('default')
  }
  return path
}

function definitionPathFor(form: Form, layer: string, error: ValidationError): string[] {
  const segments = error.field.split(/[.[\]]+/).filter((segment) => segment.length > 0)
  const root = segments[0]

  if (root === 'fields') {
    const resolved = fieldDefinitionPath(form, segments.slice(1))
    if (resolved) return resolved
  } else if (root === 'defs' && segments[1] && form.defs && Object.hasOwn(form.defs, segments[1])) {
    return ['defs', segments[1], 'value']
  } else if (root === 'parties' && segments[1] && form.parties && Object.hasOwn(form.parties, segments[1])) {
    return ['parties', segments[1]]
  } else if (root === 'annexes' && segments[1] && form.annexes && Object.hasOwn(form.annexes, segments[1])) {
    return ['annexes', segments[1]]
  }

  const layerDef = form.layers?.[layer]
  return error.pdfField ? layerBindingPath(layer, layerDef, error.pdfField) : ['layers', layer]
}

function noValueIssues(form: Form, loaded: LayerLoad): LayerValidationIssue[] {
  const layers = loaded.layers
  if (layers.length === 0) return []
  const draft = loaded.instance.safeFill({} as never)
  if (!draft.success) {
    return [
      {
        message: `The form with no values given could not be filled: ${draft.error.message}`,
        path: ['fields'],
        severity: 'error',
      },
    ]
  }
  return layers.flatMap((layer) =>
    draft.data.renderProblems(layer).map((error): LayerValidationIssue => ({
      message: `Layer "${layer}", with no values given: ${error.message.replace(/^Layer "[^"]*": /, '')}`,
      path: definitionPathFor(form, layer, error),
      severity: 'error',
    })),
  )
}

type ReportedIssue = { path?: ReadonlyArray<unknown>; severity?: string }

function sameCause(issue: ReportedIssue, layer: string, error: Error): boolean {
  const path = issue.path ?? []
  if ((issue.severity ?? 'error') !== 'error' || path[0] !== 'layers' || path[1] !== layer) return false
  if (path.length === 2) return true
  return error instanceof PdfBindingKeyError && (path[2] === 'bindings' || path[2] === 'bindingsFrom')
}

function unreadLayerIssues(loaded: LayerLoad, reported: readonly ReportedIssue[]): LayerValidationIssue[] {
  return [...loaded.failures].flatMap(([layer, error]): LayerValidationIssue[] => {
    if (reported.some((issue) => sameCause(issue, layer, error))) return []
    return [
      {
        message: `Layer "${layer}" cannot be read for the render check: ${error.message}`,
        path: ['layers', layer],
        severity: 'error',
      },
    ]
  })
}

/** Options for {@link validateLayers}. */
export interface ValidateLayersOptions extends ValidateOptions {
  /** Reads file-backed layers, relative to the artifact. */
  resolver: Resolver
  /** Skip running `validate()` again when the caller has already run definition checks. */
  skipDefinitionChecks?: boolean
  /** When `skipDefinitionChecks` is true, whether static definition checks passed. Defaults to `true`. */
  definitionValid?: boolean
  /** When true, run form tests on the loaded form instance and return `testReport` or `testLoadError`. */
  includeTests?: boolean
}

/**
 * The result of {@link validateLayers}: a Standard Schema result, whose issues
 * are the errors, and the warnings found alongside them. Warnings do not fail
 * validation.
 */
export type ValidateLayersResult<T> = StandardSchemaV1.Result<T> & {
  readonly warnings?: readonly LayerValidationIssue[]
  readonly testReport?: FormTestReport
  readonly testLoadError?: Error
}

function readOnce(resolver: Resolver): Resolver {
  const reads = new Map<string, Promise<Uint8Array>>()
  return {
    read(path) {
      let read = reads.get(path)
      if (!read) {
        read = resolver.read(path)
        reads.set(path, read)
      }
      return read
    },
  }
}

function loadPdfModelOnce(): PdfModelLoader {
  const models = new Map<string, Promise<PdfModel>>()
  return (path, bytes) => {
    let pending = models.get(path)
    if (!pending) {
      pending = PdfModel.load(bytes)
      models.set(path, pending)
    }
    return pending
  }
}

function isWithin(issue: { path?: ReadonlyArray<unknown> }, path: ArtifactPart['path']): boolean {
  return path.every((segment, index) => issue.path?.[index] === segment)
}

function withoutUnusableBorrowing(
  form: Form,
  partPath: ArtifactPart['path'],
  issues: readonly ReportedIssue[],
): { form: Form; stripped: Set<string> } {
  const reported = new Set(
    issues
      .filter(
        (issue) => isWithin(issue, [...partPath, 'layers']) && issue.path?.[partPath.length + 2] === 'bindingsFrom',
      )
      .map((issue) => issue.path?.[partPath.length + 1])
      .filter((key): key is string => typeof key === 'string'),
  )
  if (reported.size === 0) return { form, stripped: reported }
  const layers = Object.entries(form.layers ?? {}).map(([key, layer]) =>
    reported.has(key) ? [key, { ...layer, bindingsFrom: undefined }] : [key, layer],
  )
  return { form: { ...form, layers: Object.fromEntries(layers) }, stripped: reported }
}

interface PartFindings {
  errors: StandardSchemaV1.Issue[]
  warnings: LayerValidationIssue[]
  loaded?: LayerLoad
}

async function checkPart(
  { artifact, path }: ArtifactPart,
  context: {
    resolver: Resolver
    loadPdfModel: PdfModelLoader
    logic: boolean
    definitionPassed: boolean
    staticIssues: readonly StandardSchemaV1.Issue[]
  },
): Promise<PartFindings> {
  const { resolver, loadPdfModel, staticIssues } = context
  const fileIssues = await validateFileReferences(artifact, resolver)
  if (!hasTemplateLayers(artifact)) return { errors: fileIssues, warnings: [] }
  const templateIssues = context.logic ? await validateFileTemplates(artifact, resolver) : []
  if (artifact.kind !== 'form') return { errors: [...fileIssues, ...templateIssues], warnings: [] }

  const form = artifact as unknown as Form
  const { form: checkForm, stripped } = withoutUnusableBorrowing(form, path, staticIssues)
  const { issues: pdfIssues } = await validatePdfLayers(checkForm, resolver, loadPdfModel, stripped)
  const loaded = context.definitionPassed ? await loadFormEachLayer(form, { resolver }, loadPdfModel) : undefined
  const printed = loaded
    ? [
        ...unreadLayerIssues(loaded, [...fileIssues, ...pdfIssues]),
        ...testValueIssues(form, loaded),
        ...noValueIssues(form, loaded),
      ]
    : []
  const pdf = [...pdfIssues, ...printed]
  const placeComparisonWarnings = context.logic
    ? [...validatePlaceComparisons(form), ...(await validateFilePlaceComparisons(form, resolver))]
    : []
  return {
    errors: [...fileIssues, ...templateIssues, ...pdf.filter((issue) => issue.severity === 'error')],
    warnings: [
      ...pdf.filter((issue) => issue.severity === 'warning'),
      ...validatePlaceFormats(form),
      ...placeComparisonWarnings,
      ...validateValueFormats(form),
      ...validateListPresence(form),
      ...validateLayerLocaleWords(form).map((issue) => ({
        ...issue,
        severity: 'warning' as const,
        code: 'locale-words' as const,
      })),
    ],
    ...(loaded && { loaded }),
  }
}

/**
 * Validate an artifact and the files it refers to. `validate()` checks inline
 * layers; this also reads each file through the resolver, and a file that
 * cannot be read is an error:
 * - every file-backed layer except a React layer, whose path names a module;
 * - the `instructions` and `agentInstructions` files;
 * - the template expressions of each text and DOCX layer, and that each text
 *   template places its 'flow' signature slots;
 * - for a form, that every key of a PDF layer's bindings is an AcroForm field
 *   of its template, and that every value a binding accepts can fill its PDF
 *   text field: it fits the box at the minimum font size, and has no more
 *   characters than a comb field has boxes. A bound text field with nothing
 *   bounding its length is a warning;
 * - for a form, that each PDF layer prints the values of each test in `tests`
 *   whose data is valid, as the render check of the test's draft reports
 *   them: no overflow, comb, mask or font problem. A test whose data is not
 *   valid shows an unhappy path and is not rendered;
 * - for a form, the render check of each PDF layer on the form with no values
 *   given, holding every default that applies then, and every constant text
 *   a layer prints. A layer that cannot be read for it is an error;
 * - for a form, that a stored value a layer prints with a country or region
 *   format normalizes; a default that does not is a warning.
 * - for a form, a warning for each expression that compares `.country` or
 *   `.region` of an uncoded `address` field against a non-empty string literal;
 * - for a form, a warning for each layer or PDF binding that prints person
 *   names family-first, since a person given only a name cannot be reordered.
 * - for a form, a warning for each list with `minItems` of 1 or more, and
 *   each multiselect with `min` of 1 or more, that is not `required`: an
 *   absent value passes, because the least count applies to a given value;
 * - for a form, a warning for each layer whose locale has no built-in words for
 *   a value it prints, such as yes and no.
 *
 * An inline part of a bundle, at any depth, gets these checks too, with its
 * files read through the same resolver, and its issues carry its path in the
 * bundle. A path or registry part is not read. `includeTests` runs the tests
 * of a form given on its own, not of the forms in a bundle.
 *
 * @example
 * ```typescript
 * const result = await validateLayers(form, { resolver: createFsResolver({ root: '.' }) })
 * for (const warning of result.warnings ?? []) console.warn(warning.message)
 * ```
 */
export async function validateLayers<T = unknown>(
  input: unknown,
  options: ValidateLayersOptions,
): Promise<ValidateLayersResult<T>> {
  const {
    resolver,
    skipDefinitionChecks = false,
    definitionValid = true,
    includeTests = false,
    ...validateOptions
  } = options

  const schemaResult = validateArtifactSchema<T>(input, validateOptions)
  if (schemaResult.issues) return schemaResult

  const artifact: unknown = schemaResult.value
  let staticIssues: readonly StandardSchemaV1.Issue[] = []
  if (!skipDefinitionChecks) {
    const definitionResult = validate<T>(artifact, validateOptions)
    if (definitionResult.issues) {
      if (validateOptions.collectAllErrors === false) return definitionResult
      staticIssues = definitionResult.issues
    }
  }

  const reader = readOnce(resolver)
  const loadPdfModel = loadPdfModelOnce()
  const errors: StandardSchemaV1.Issue[] = [...staticIssues]
  const warnings: LayerValidationIssue[] = []
  let loaded: LayerLoad | undefined
  for (const part of withInlineParts(artifact)) {
    const found = await checkPart(part, {
      resolver: reader,
      loadPdfModel,
      logic: validateOptions.logic !== false,
      definitionPassed: skipDefinitionChecks
        ? definitionValid
        : !staticIssues.some((issue) => isWithin(issue, part.path)),
      staticIssues,
    })
    errors.push(...atPath(found.errors, part.path))
    warnings.push(...atPath(found.warnings, part.path))
    if (part.artifact === artifact) loaded = found.loaded
  }

  let testReport: FormTestReport | undefined
  let testLoadError: Error | undefined
  if (includeTests && loaded) {
    const testCount = (artifact as unknown as Form).tests?.length ?? 0
    if (testCount > 0) {
      if (loaded.failures.size > 0) {
        testLoadError = loaded.failures.values().next().value
      } else {
        testReport = loaded.instance.runTests()
      }
    }
  }

  const outcome: StandardSchemaV1.Result<T> = errors.length > 0 ? { issues: errors } : { value: artifact as T }
  return {
    ...outcome,
    ...(warnings.length > 0 && { warnings }),
    ...(testReport !== undefined && { testReport }),
    ...(testLoadError !== undefined && { testLoadError }),
  }
}
