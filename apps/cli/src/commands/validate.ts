import { Command } from 'commander'
import kleur from 'kleur'
import {
  form as formApi,
  LAYER_ISSUE_CODES,
  validate as validateArtifact,
  validateLayers,
  type Artifact,
  type Form,
  type FormTestResult,
  type Layer,
} from '@asterdoc/core'
import { createFsResolver } from '@asterdoc/resolvers/fs'

import { readTextInput, resolveArtifactTarget } from '../utils/io.js'
import { LocalFileSystem } from '../utils/local-fs.js'
import { verifyHashFromFile } from '../utils/hash.js'
import { fileReferencesOf, parseArtifactFile } from '../utils/artifact-file.js'

interface ValidateOptions {
  json?: boolean
  silent?: boolean
  expectKind?: string
  schemaOnly?: boolean
  checksumOnly?: boolean
  quietWarning?: string[]
}

const WARNING_KINDS = ['checksum-missing', 'sensitive-test-input', ...LAYER_ISSUE_CODES, 'other'] as const

type WarningKind = (typeof WARNING_KINDS)[number]

interface ValidationIssue {
  message: string
  path?: string[]
  severity: 'error' | 'warning'
  kind?: WarningKind
}

/** Per-layer check result */
interface LayerCheckResult {
  key: string
  kind: 'file' | 'inline'
  mimeType: string
  path?: string
  fileExists?: boolean
  checksumExpected?: string
  checksumMatch?: boolean
  issues: ValidationIssue[]
}

interface TestCheckResult {
  name: string
  passed: boolean
  issues: ValidationIssue[]
}

/** Per-ContentRef check result */
interface ContentRefCheckResult {
  field: string // "instructions" | "agentInstructions"
  kind: 'file' | 'inline'
  mimeType?: string
  path?: string
  fileExists?: boolean
  checksumExpected?: string
  checksumMatch?: boolean
  issues: ValidationIssue[]
}

const UNVERIFIED_FILE =
  'No checksum set, so render and seal cannot verify the file and the content hash does not cover it. Run `asterdoc fix` to add one.'

export function createValidateCommand(): Command {
  const validate = new Command('validate')

  validate
    .argument('<artifacts...>', 'One or more artifact files (JSON/YAML), or "-" for stdin')
    .description('Validate one or more Asterdoc artifacts against the core schema')
    .option('--json', 'Output machine-readable JSON result')
    .option('--silent', 'Suppress console output (exit code only)')
    .option('--expect-kind <kind>', 'Assert artifact kind (form, document, checklist, bundle)')
    .option('--schema-only', 'Only validate artifact schema (skip layer checks)')
    .option('--checksum-only', 'Validate schema and verify checksums for files that exist')
    .option(
      '--quiet-warning <kind>',
      `Count the warnings of a kind in the summary but do not list them (repeatable): ${WARNING_KINDS.join(', ')}`,
      (kind: string, kinds: string[] = []) => [...kinds, kind],
    )
    .action(async (artifactTargets: string[], options: ValidateOptions) => {
      // Validate flag exclusivity — a global option error, unrelated to any one file
      const scopeFlags = [options.schemaOnly, options.checksumOnly].filter(Boolean)
      if (scopeFlags.length > 1) {
        console.error(kleur.red('Error: --schema-only and --checksum-only are mutually exclusive.'))
        process.exitCode = 1
        return
      }
      const unknownKinds = (options.quietWarning ?? []).filter(
        (kind) => !(WARNING_KINDS as readonly string[]).includes(kind),
      )
      if (unknownKinds.length > 0) {
        console.error(
          kleur.red(
            `Error: unknown warning kind ${unknownKinds.map((kind) => `"${kind}"`).join(', ')} for --quiet-warning. Warning kinds: ${WARNING_KINDS.join(', ')}.`,
          ),
        )
        process.exitCode = 1
        return
      }
      const folded = new Set(options.quietWarning as WarningKind[] | undefined)

      const results: FileResult[] = []
      for (const artifactTarget of artifactTargets) {
        const sourceLabel = artifactTarget === '-' ? 'stdin' : artifactTarget
        try {
          results.push(await validateOneFile(artifactTarget, options))
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          results.push({ ok: false, sourcePath: sourceLabel, error: message })
        }
      }

      const ok = results.every((r) => r.ok)
      const multiple = results.length > 1

      if (options.json) {
        const payloads = results.map((result) => toJsonPayload(result, folded))
        console.log(JSON.stringify(multiple ? payloads : payloads[0], null, 2))
      } else if (!options.silent) {
        results.forEach((result, index) => {
          if (multiple) {
            if (index > 0) console.log('')
            console.log(kleur.bold(`── ${result.sourcePath} ──`))
          }
          if ('error' in result) {
            console.error(kleur.red(`✗ ${result.error}`))
          } else {
            printHumanResult(result, folded)
          }
        })
        if (multiple) {
          const failed = results.filter((r) => !r.ok).length
          console.log('')
          console.log(
            failed === 0
              ? kleur.green(`✓ All ${results.length} artifacts valid`)
              : kleur.red(`✗ ${failed} of ${results.length} artifacts failed`),
          )
        }
      }

      process.exitCode = ok ? 0 : 1
    })

  return validate
}

/** A validated file's outcome: either a full result context, or a read/parse error. */
type FileResult = ResultContext | { ok: false; sourcePath: string; error: string }

async function validateOneFile(artifactTarget: string, options: ValidateOptions): Promise<ResultContext> {
  const resolvedTarget = await resolveArtifactTarget(artifactTarget)
  const { raw, baseDir, fromStdin } = await readTextInput(resolvedTarget)
  const { artifact: parsed } = parseArtifactFile(raw)

  const result = validateArtifact(parsed)
  const hasValue = 'value' in result
  const schemaIssues: ValidationIssue[] = []
  const layerChecks: LayerCheckResult[] = []
  let layersSkipped = false
  let layersSkipReason: string | undefined

  // Every scope requires a structurally valid artifact before file checks can run.
  for (const issue of result.issues ?? []) {
    schemaIssues.push({
      message: issue.message,
      path: issue.path?.map((segment) => String(segment)),
      severity: 'error',
    })
  }

  if (hasValue && !schemaIssues.length && options.expectKind) {
    const artifact = result.value as Artifact
    if (artifact.kind !== options.expectKind) {
      schemaIssues.push({
        message: `Expected kind "${options.expectKind}" but received "${artifact.kind}".`,
        path: ['kind'],
        severity: 'error',
      })
    }
  }

  const artifact = hasValue ? (result.value as Artifact) : undefined
  const contentRefChecks: ContentRefCheckResult[] = []

  // Layer validation phase
  const skipLayers = options.schemaOnly || !hasValue
  const hasLayers = artifact && 'layers' in artifact && artifact.layers

  if (skipLayers) {
    if (hasLayers) {
      layersSkipped = true
      layersSkipReason = options.schemaOnly ? '--schema-only' : 'schema validation failed'
    }
  } else if (hasLayers) {
    if (fromStdin) {
      layersSkipped = true
      layersSkipReason = 'reading from stdin (no file context)'
    } else {
      const layers = artifact.layers as Record<string, Layer>
      const storage = new LocalFileSystem(baseDir)

      for (const [layerKey, layer] of Object.entries(layers)) {
        const check: LayerCheckResult = {
          key: layerKey,
          kind: layer.kind,
          mimeType: layer.mimeType,
          issues: [],
        }

        if (layer.kind !== 'file') {
          layerChecks.push(check)
          continue
        }

        check.path = layer.path
        check.checksumExpected = layer.checksum

        const absPath = storage.getAbsolutePath(layer.path)
        const fileExists = await storage.exists(absPath)
        check.fileExists = fileExists

        if (!options.checksumOnly && !fileExists) {
          check.issues.push({
            message: `Layer file not found: ${layer.path}`,
            path: ['layers', layerKey, 'path'],
            severity: 'error',
          })
          layerChecks.push(check)
          continue
        }

        if (fileExists && layer.checksum) {
          const matches = await verifyHashFromFile(absPath, layer.checksum)
          check.checksumMatch = matches
          if (!matches) {
            check.issues.push({
              message: `Checksum mismatch. Run \`asterdoc fix\` to update.`,
              path: ['layers', layerKey, 'checksum'],
              severity: 'error',
            })
          }
        } else if (fileExists && !layer.checksum) {
          check.issues.push({
            message: UNVERIFIED_FILE,
            path: ['layers', layerKey, 'checksum'],
            severity: 'warning',
            kind: 'checksum-missing',
          })
        }

        layerChecks.push(check)
      }
    }
  }

  // ContentRef validation phase (instructions, agentInstructions)
  if (!options.schemaOnly && hasValue && !fromStdin) {
    const contentRefFields = ['instructions', 'agentInstructions'] as const
    const artifactRecord = artifact as unknown as Record<string, unknown>

    for (const field of contentRefFields) {
      const ref = artifactRecord[field] as
        | { kind: string; path?: string; mimeType?: string; checksum?: string }
        | undefined
      if (!ref || ref.kind !== 'file') continue

      const check: ContentRefCheckResult = {
        field,
        kind: 'file',
        mimeType: ref.mimeType,
        path: ref.path,
        checksumExpected: ref.checksum,
        issues: [],
      }

      const storage = new LocalFileSystem(baseDir)
      const absPath = storage.getAbsolutePath(ref.path!)
      const fileExists = await storage.exists(absPath)
      check.fileExists = fileExists

      if (!fileExists && !options.checksumOnly) {
        check.issues.push({
          message: `Content file not found: ${ref.path}`,
          path: [field, 'path'],
          severity: 'error',
        })
        contentRefChecks.push(check)
        continue
      }

      if (ref.checksum) {
        const matches = await verifyHashFromFile(absPath, ref.checksum)
        check.checksumMatch = matches
        if (!matches) {
          check.issues.push({
            message: `Checksum mismatch. Run \`asterdoc fix\` to update.`,
            path: [field, 'checksum'],
            severity: 'error',
          })
        }
      } else {
        check.issues.push({
          message: `No checksum set. Run \`asterdoc fix\` to add one.`,
          path: [field, 'checksum'],
          severity: 'warning',
          kind: 'checksum-missing',
        })
      }

      contentRefChecks.push(check)
    }
  }

  // Fonts and bundle path items are file references too. Layers and content
  // refs above retain their richer presentation; this loop covers the rest.
  if (!options.schemaOnly && artifact && !fromStdin) {
    const alreadyChecked = new Set([
      ...layerChecks.map((check) => `layers.${check.key}`),
      ...contentRefChecks.map((check) => check.field),
    ])
    const storage = new LocalFileSystem(baseDir)
    for (const reference of fileReferencesOf(artifact)) {
      const key = reference.propertyPath.join('.')
      if (alreadyChecked.has(key)) continue
      const exists = await storage.exists(storage.getAbsolutePath(reference.path))
      const check: ContentRefCheckResult = {
        field: key,
        kind: 'file',
        path: reference.path,
        checksumExpected: reference.checksum,
        fileExists: exists,
        issues: [],
      }
      if (!exists && !options.checksumOnly) {
        check.issues.push({
          message: `File not found: ${reference.path}`,
          path: [...reference.propertyPath, 'path'],
          severity: 'error',
        })
      } else if (exists && reference.checksum) {
        const matches = await verifyHashFromFile(storage.getAbsolutePath(reference.path), reference.checksum)
        check.checksumMatch = matches
        if (!matches)
          check.issues.push({
            message: 'Checksum mismatch. Run `asterdoc fix` to update.',
            path: [...reference.propertyPath, 'checksum'],
            severity: 'error',
          })
      } else if (exists && reference.propertyPath[0] !== 'contents') {
        const message =
          reference.propertyPath.at(-1) === 'font' ? UNVERIFIED_FILE : 'No checksum set. Run `asterdoc fix` to add one.'
        check.issues.push({
          message,
          path: [...reference.propertyPath, 'checksum'],
          severity: 'warning',
          kind: 'checksum-missing',
        })
      }
      contentRefChecks.push(check)
    }
  }

  // What the SDK's validateLayers() finds in the files: an unreadable file,
  // template expressions, and PDF binding keys and fit. A file already
  // reported as not found is not reported again.
  const fieldIssues: ValidationIssue[] = []
  if (!options.schemaOnly && !options.checksumOnly && hasValue && !fromStdin) {
    const checked = await validateLayers(parsed, { resolver: createFsResolver({ root: baseDir }) })
    const found = [
      ...(checked.issues ?? []).map((issue) => ({ issue, severity: 'error' as const })),
      ...(checked.warnings ?? []).map((issue) => ({ issue, severity: 'warning' as const })),
    ]
    for (const { issue, severity } of found) {
      const [root, key] = (issue.path ?? []).map((segment) => String(segment))
      const reported: ValidationIssue = {
        message: issue.message,
        path: issue.path?.map((segment) => String(segment)),
        severity,
        ...(severity === 'warning' && { kind: issue.code ?? 'other' }),
      }
      if (root === 'fields') {
        fieldIssues.push(reported)
        continue
      }
      const check =
        root === 'layers'
          ? layerChecks.find((candidate) => candidate.key === key)
          : contentRefChecks.find((candidate) => candidate.field === root)
      if (!check || check.fileExists === false) continue
      check.issues.push(reported)
    }
  }

  const testChecks =
    !options.schemaOnly && !options.checksumOnly && artifact?.kind === 'form' && schemaIssues.length === 0
      ? await runFormTests(artifact as Form, baseDir)
      : []

  // Aggregate
  const allIssues = [
    ...schemaIssues,
    ...layerChecks.flatMap((c) => c.issues),
    ...contentRefChecks.flatMap((c) => c.issues),
    ...fieldIssues,
    ...testChecks.flatMap((c) => c.issues),
  ]
  const hasErrors = allIssues.some((i) => i.severity === 'error')
  const ok = !hasErrors
  const sourceLabel = artifactTarget === '-' ? 'stdin' : artifactTarget

  return {
    ok,
    schemaIssues,
    layerChecks,
    contentRefChecks,
    fieldIssues,
    testChecks,
    layersSkipped,
    layersSkipReason,
    artifact: ok ? artifact : undefined,
    sourcePath: sourceLabel,
  }
}

function listed(ids: readonly string[]): string {
  return ids.length === 0 ? 'none' : ids.join(', ')
}

function testFailure(result: FormTestResult): string {
  const problems: string[] = []
  if (result.valid !== result.expected.valid) {
    const failed =
      result.expected.failures === undefined && result.failures.length > 0
        ? ` (failed rules: ${listed(result.failures)})`
        : ''
    problems.push(`expected valid ${result.expected.valid}, got ${result.valid}${failed}`)
  }
  if (result.expected.failures !== undefined) {
    const expected = [...result.expected.failures].sort()
    if (expected.join() !== result.failures.join())
      problems.push(`expected failures ${listed(expected)}, got ${listed(result.failures)}`)
  }
  const errors = result.errors.map((error) => `${error.field}: ${error.message}`)
  return `Test "${result.name}" failed: ${problems.join('; ')}${errors.length > 0 ? ` (${errors.join('; ')})` : ''}`
}

async function runFormTests(form: Form, baseDir: string): Promise<TestCheckResult[]> {
  const count = form.tests?.length ?? 0
  if (count === 0) return []
  const loaded = await formApi.safeLoad(form, { resolver: createFsResolver({ root: baseDir }) })
  if (!loaded.success) {
    const tests = count === 1 ? 'test' : `${count} tests`
    return [
      {
        name: 'tests',
        passed: false,
        issues: [
          {
            message: `The form's ${tests} did not run: the form did not load. ${loaded.error.message}`,
            path: ['tests'],
            severity: 'error',
          },
        ],
      },
    ]
  }
  const report = loaded.data.runTests()
  return report.results.map((result, index) => ({
    name: result.name,
    passed: result.passed,
    issues: [
      ...(result.passed
        ? []
        : [{ message: testFailure(result), path: ['tests', String(index)], severity: 'error' as const }]),
      ...result.sensitiveInputs.map((path) => ({
        message: `Test "${result.name}" sets the sensitive field ${path}. Tests ship inside the artifact: use synthetic values only.`,
        path: ['tests', String(index), 'input', path],
        severity: 'warning' as const,
        kind: 'sensitive-test-input' as const,
      })),
    ],
  }))
}

interface ResultContext {
  ok: boolean
  schemaIssues: ValidationIssue[]
  layerChecks: LayerCheckResult[]
  contentRefChecks: ContentRefCheckResult[]
  fieldIssues: ValidationIssue[]
  testChecks: TestCheckResult[]
  layersSkipped: boolean
  layersSkipReason?: string
  artifact?: Artifact
  sourcePath?: string
}

/** Builds the JSON-serializable payload for one file's result (a full context, or a read/parse error). */
function toJsonPayload(result: FileResult, folded: ReadonlySet<WarningKind>): Record<string, unknown> {
  if ('error' in result) {
    return { ok: false, source: result.sourcePath, error: result.error }
  }
  return buildJsonPayload(result, folded)
}

function issuesOf(context: ResultContext): ValidationIssue[] {
  return [
    ...context.schemaIssues,
    ...context.layerChecks.flatMap((c) => c.issues),
    ...context.contentRefChecks.flatMap((c) => c.issues),
    ...context.fieldIssues,
    ...context.testChecks.flatMap((c) => c.issues),
  ]
}

function kindOf(issue: ValidationIssue): WarningKind {
  return issue.kind ?? 'other'
}

function shown(issues: readonly ValidationIssue[], folded: ReadonlySet<WarningKind>): ValidationIssue[] {
  return issues.filter((issue) => issue.severity === 'error' || !folded.has(kindOf(issue)))
}

interface WarningCount {
  kind: WarningKind
  count: number
  folded?: true
}

function warningSummary(issues: readonly ValidationIssue[], folded: ReadonlySet<WarningKind>): WarningCount[] {
  const counts = new Map<WarningKind, number>()
  for (const issue of issues) {
    if (issue.severity === 'warning') counts.set(kindOf(issue), (counts.get(kindOf(issue)) ?? 0) + 1)
  }
  return [...counts]
    .sort(([leftKind, left], [rightKind, right]) => right - left || leftKind.localeCompare(rightKind))
    .map(([kind, count]) => ({ kind, count, ...(folded.has(kind) && { folded: true as const }) }))
}

function buildJsonPayload(context: ResultContext, folded: ReadonlySet<WarningKind>): Record<string, unknown> {
  const allIssues = issuesOf(context)
  const summary = warningSummary(allIssues, folded)

  const payload = {
    ok: context.ok,
    source: context.sourcePath ?? 'stdin',
    artifact: context.artifact
      ? {
          name: context.artifact.name,
          kind: context.artifact.kind,
          version: context.artifact.version,
        }
      : undefined,
    errors: allIssues.filter((i) => i.severity === 'error').map((e) => ({ message: e.message, path: e.path })),
    warnings: shown(allIssues, folded)
      .filter((i) => i.severity === 'warning')
      .map((w) => ({ kind: kindOf(w), message: w.message, path: w.path })),
    ...(summary.length > 0 && { warningSummary: summary }),
    layers:
      context.layerChecks.length > 0
        ? context.layerChecks.map((c) => ({
            key: c.key,
            kind: c.kind,
            mimeType: c.mimeType,
            ...(c.path !== undefined && { path: c.path }),
            ...(c.fileExists !== undefined && { fileExists: c.fileExists }),
            ...(c.checksumExpected !== undefined && { checksumExpected: c.checksumExpected }),
            ...(c.checksumMatch !== undefined && { checksumMatch: c.checksumMatch }),
            ok: c.issues.every((i) => i.severity !== 'error'),
          }))
        : undefined,
    contentRefs:
      context.contentRefChecks.length > 0
        ? context.contentRefChecks.map((c) => ({
            field: c.field,
            kind: c.kind,
            ...(c.mimeType !== undefined && { mimeType: c.mimeType }),
            ...(c.path !== undefined && { path: c.path }),
            ...(c.fileExists !== undefined && { fileExists: c.fileExists }),
            ...(c.checksumExpected !== undefined && { checksumExpected: c.checksumExpected }),
            ...(c.checksumMatch !== undefined && { checksumMatch: c.checksumMatch }),
            ok: c.issues.every((i) => i.severity !== 'error'),
          }))
        : undefined,
    tests: context.testChecks.length > 0 ? context.testChecks.map((c) => ({ name: c.name, ok: c.passed })) : undefined,
    ...(context.layersSkipped && { layersSkipped: true, layersSkipReason: context.layersSkipReason }),
  }

  return payload
}

function printHumanResult(context: ResultContext, folded: ReadonlySet<WarningKind>): void {
  // Schema section
  if (context.schemaIssues.length > 0) {
    const hasSchemaErrors = context.schemaIssues.some((i) => i.severity === 'error')
    if (hasSchemaErrors) {
      console.error(kleur.red('✗ Schema validation failed:'))
    }
    for (const issue of context.schemaIssues) {
      const location = issue.path?.length ? issue.path.join('.') : 'root'
      if (issue.severity === 'error') {
        console.error(kleur.red(`  ✗ ${location}: ${issue.message}`))
      } else {
        console.log(kleur.yellow(`  ⚠ ${location}: ${issue.message}`))
      }
    }
  } else if (context.artifact) {
    console.log(kleur.green('✓ Schema'))
    console.log(`  Kind:    ${context.artifact.kind}`)
    console.log(`  Name:    ${context.artifact.name}`)
    console.log(`  Version: ${context.artifact.version ?? 'N/A'}`)
    console.log(`  Source:  ${context.sourcePath ?? 'stdin'}`)
  }

  // Layers section
  if (context.layersSkipped) {
    console.log('')
    console.log(kleur.dim(`- Layers: skipped (${context.layersSkipReason})`))
  } else if (context.layerChecks.length > 0) {
    console.log('')
    console.log(kleur.bold('Layers:'))

    for (const check of context.layerChecks) {
      if (check.kind === 'inline') {
        console.log(kleur.green(`  ✓ ${check.key}`) + kleur.dim(` [inline, ${check.mimeType}]`))
        continue
      }

      // File layer
      const issues = shown(check.issues, folded)
      const hasError = issues.some((i) => i.severity === 'error')
      const hasWarning = issues.some((i) => i.severity === 'warning')

      const icon = hasError ? kleur.red('✗') : hasWarning ? kleur.yellow('⚠') : kleur.green('✓')
      const label = hasError ? kleur.red(check.key) : hasWarning ? kleur.yellow(check.key) : kleur.green(check.key)

      console.log(`  ${icon} ${label}` + kleur.dim(` [file, ${check.mimeType}]`))
      console.log(kleur.dim(`      path: ${check.path}`))

      // File existence
      if (check.fileExists === true) {
        console.log(`      file:     ${kleur.green('found')}`)
      } else if (check.fileExists === false) {
        console.log(`      file:     ${kleur.red('not found')}`)
      }

      // Checksum
      if (check.checksumMatch === true) {
        console.log(`      checksum: ${kleur.green('verified')}`)
      } else if (check.checksumMatch === false) {
        console.log(`      checksum: ${kleur.red('mismatch')}`)
      } else if (check.fileExists === true && !check.checksumExpected) {
        console.log(`      checksum: ${kleur.yellow('not set')}`)
      } else if (check.fileExists === false) {
        console.log(`      checksum: ${kleur.dim('skipped (file not found)')}`)
      }

      // Template and PDF binding issues; file and checksum issues have their own lines above
      for (const issue of issues) {
        const subject = issue.path?.[2]
        if (subject === 'path' || subject === 'checksum') continue
        const line = `      ${issue.severity === 'error' ? '✗' : '⚠'} ${issue.message}`
        console.log(issue.severity === 'error' ? kleur.red(line) : kleur.yellow(line))
      }
    }
  }

  // Content References section
  if (context.contentRefChecks.length > 0) {
    console.log('')
    console.log(kleur.bold('Content References:'))

    for (const check of context.contentRefChecks) {
      const issues = shown(check.issues, folded)
      const hasError = issues.some((i) => i.severity === 'error')
      const hasWarning = issues.some((i) => i.severity === 'warning')

      const icon = hasError ? kleur.red('✗') : hasWarning ? kleur.yellow('⚠') : kleur.green('✓')
      const label = hasError
        ? kleur.red(check.field)
        : hasWarning
          ? kleur.yellow(check.field)
          : kleur.green(check.field)

      console.log(`  ${icon} ${label}` + kleur.dim(` [file, ${check.mimeType ?? 'unknown'}]`))
      console.log(kleur.dim(`      path: ${check.path}`))

      // File existence
      if (check.fileExists === true) {
        console.log(`      file:     ${kleur.green('found')}`)
      } else if (check.fileExists === false) {
        console.log(`      file:     ${kleur.red('not found')}`)
      }

      // Checksum
      if (check.checksumMatch === true) {
        console.log(`      checksum: ${kleur.green('verified')}`)
      } else if (check.checksumMatch === false) {
        console.log(`      checksum: ${kleur.red('mismatch')}`)
      } else if (check.fileExists === true && !check.checksumExpected) {
        console.log(`      checksum: ${kleur.yellow('not set')}`)
      } else if (check.fileExists === false) {
        console.log(`      checksum: ${kleur.dim('skipped (file not found)')}`)
      }

      // Read failures; file and checksum issues have their own lines above
      for (const issue of issues) {
        const subject = issue.path?.[1]
        if (subject === 'path' || subject === 'checksum') continue
        const line = `      ${issue.severity === 'error' ? '✗' : '⚠'} ${issue.message}`
        console.log(issue.severity === 'error' ? kleur.red(line) : kleur.yellow(line))
      }
    }
  }

  const fieldIssues = shown(context.fieldIssues, folded)
  if (fieldIssues.length > 0) {
    console.log('')
    console.log(kleur.bold('Fields:'))
    for (const issue of fieldIssues) {
      const line = `  ${issue.severity === 'error' ? '✗' : '⚠'} ${issue.message}`
      console.log(issue.severity === 'error' ? kleur.red(line) : kleur.yellow(line))
    }
  }

  if (context.testChecks.length > 0) {
    console.log('')
    console.log(kleur.bold('Tests:'))
    for (const check of context.testChecks) {
      const issues = shown(check.issues, folded)
      const hasWarning = issues.some((i) => i.severity === 'warning')
      const icon = !check.passed ? kleur.red('✗') : hasWarning ? kleur.yellow('⚠') : kleur.green('✓')
      const label = !check.passed
        ? kleur.red(check.name)
        : hasWarning
          ? kleur.yellow(check.name)
          : kleur.green(check.name)
      console.log(`  ${icon} ${label}`)
      for (const issue of issues) {
        const line = `      ${issue.severity === 'error' ? '✗' : '⚠'} ${issue.message}`
        console.log(issue.severity === 'error' ? kleur.red(line) : kleur.yellow(line))
      }
    }
  }

  const summary = warningSummary(issuesOf(context), folded)
  if (summary.length > 0) {
    const width = Math.max(...summary.map((entry) => entry.kind.length))
    console.log('')
    console.log(kleur.bold('Warnings by kind:'))
    for (const entry of summary) {
      console.log(
        kleur.yellow(`  ${entry.kind.padEnd(width)}  ${String(entry.count).padStart(5)}`) +
          (entry.folded ? kleur.dim('  (folded)') : ''),
      )
    }
  }

  // Final verdict
  console.log('')
  if (context.ok) {
    const warningCount = summary.reduce((total, entry) => total + entry.count, 0)

    if (warningCount > 0) {
      console.log(kleur.green('✓ Valid') + kleur.yellow(` (${warningCount} warning${warningCount > 1 ? 's' : ''})`))
    } else {
      console.log(kleur.green('✓ Valid'))
    }
  } else {
    console.log(kleur.red('✗ Validation failed'))
  }
}
