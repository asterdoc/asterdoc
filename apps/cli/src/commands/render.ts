import { Command } from 'commander'
import kleur from 'kleur'
import {
  renderLayer,
  resolveLayerKey,
  isForm,
  RenderRefusedError,
  type Artifact,
  type Layer,
  type Form,
  type RuleNotChecked,
} from '@asterdoc/core'
import { LocalFileSystem } from '../utils/local-fs.js'
import { createFsResolver } from '@asterdoc/resolvers/fs'

import { readTextInput, resolveArtifactTarget } from '../utils/io.js'
import { parseDataInput, toFormPayload } from '../utils/data-input.js'
import { loadValidatedArtifact } from '../utils/artifact-file.js'
import { createLayerRenderer } from '@asterdoc/render'
import {
  fieldDescriptionText,
  FIT_WARNING_GUIDANCE,
  formatPayloadErrors,
  formatRenderProblem,
  validateDraftPayload,
  validateFormPayload,
  type FilledPayload,
  FILL_ROLES_OPTION,
  GIVEN_ROLES_OPTION,
  fillRolesNote,
  formFillRoles,
  hasGivenRoleData,
  printRulesNotChecked,
  refuseRolesOffForm,
} from '../utils/validate-data.js'
import { loadFormFile } from '../utils/load-form.js'
import { readBack, readBackLines, readBackPasses, type ReadBack } from '../utils/read-back.js'

type OutputFormat = 'json' | 'pretty'

interface RenderOptions {
  data?: string
  out?: string
  base?: string
  format?: OutputFormat
  dryRun?: boolean
  layer?: string
  draft?: boolean
  check?: boolean
  as?: string[]
  given?: string[]
}

const CHECK_NEEDS = '--check reads a filled PDF back: it needs a form artifact, a PDF layer, --data and --out.'

const BASE_NEEDS = '--base renders onto an existing filled PDF: it needs a form artifact and a PDF layer.'

const DRAFT_HINT = 'To render the data as it is, with each of these left empty, add --draft.'

export function createRenderCommand(): Command {
  const render = new Command('render')

  render
    .argument('<artifact>', 'Artifact file (JSON/YAML) or "-" for stdin')
    .description('Render an artifact layer')
    .option('--data <pathOrJson>', 'Data payload: file path, "-" for stdin, or inline JSON (for field substitution)')
    .option('--out <file>', 'Write output to file (defaults to stdout)')
    .option('--base <pdf>', 'Render onto an existing filled PDF of this form instead of the blank layer PDF')
    .option(...FILL_ROLES_OPTION)
    .option(...GIVEN_ROLES_OPTION)
    .allowExcessArguments(false)
    .option('--format <style>', 'Summary format: pretty|json', 'pretty')
    .option('--layer <key>', 'Layer key to use (defaults to defaultLayer, else the first declared layer)')
    .option('--dry-run', 'Validate and resolve layer without rendering')
    .option(
      '--draft',
      'Render data that is not complete: a required field with no value prints empty, and the command lists each one',
    )
    .option(
      '--check',
      'After a PDF render with --data and --out: read the PDF back and compare each value with the data',
    )
    .action(async (artifactTarget: string, options: RenderOptions) => {
      let formArtifact: Form | undefined
      try {
        const format = normalizeFormatOption(options.format ?? 'pretty')
        const resolvedTarget = await resolveArtifactTarget(artifactTarget)
        const { raw, sourcePath, baseDir } = await readTextInput(resolvedTarget, '<artifact>')
        const { artifact } = loadValidatedArtifact(raw)
        if (isForm(artifact)) formArtifact = artifact as Form

        if (!('layers' in artifact) || !artifact.layers || Object.keys(artifact.layers).length === 0) {
          throw new Error('Artifact has no layers defined.')
        }

        const layers = artifact.layers as Record<string, Layer>
        const defaultLayer = 'defaultLayer' in artifact ? (artifact.defaultLayer as string | undefined) : undefined

        const layerKey = resolveLayerKey(layers, undefined, defaultLayer, { layer: options.layer })
        const layer = layers[layerKey]!

        if (
          options.check &&
          !(isForm(artifact) && options.data && options.out && layer.mimeType.toLowerCase() === 'application/pdf')
        ) {
          throw new Error(CHECK_NEEDS)
        }

        const storage = new LocalFileSystem()
        let basePdfPath: string | undefined
        if (options.base !== undefined) {
          if (!(isForm(artifact) && layer.mimeType.toLowerCase() === 'application/pdf')) {
            throw new Error(BASE_NEEDS)
          }
          const resolvedBase = storage.getAbsolutePath(options.base)
          if (!(await storage.exists(resolvedBase))) {
            throw new Error(`Base PDF not found: ${options.base}`)
          }
          if ((await storage.stat(resolvedBase)).isDirectory) {
            throw new Error(`Base PDF is a directory: ${options.base}`)
          }
          basePdfPath = resolvedBase
        }

        if (!isForm(artifact)) refuseRolesOffForm(options.as, options.given)
        const roles = isForm(artifact) ? formFillRoles(artifact as Form, options.as, options.given) : undefined

        if (options.dryRun) {
          printDryRunSummary({
            artifact,
            layerKey,
            layer,
            sourcePath,
            format,
          })
          return
        }

        const resolver = createFsResolver({ root: baseDir })

        let content: string | Uint8Array
        let draftOpen: string[] = []
        let checked: ReadBack | undefined
        let notChecked: readonly RuleNotChecked[] = []

        if ((options.data || basePdfPath) && isForm(artifact)) {
          const parsedData = options.data ? await parseDataInput(options.data) : undefined
          const formInstance = await loadFormFile(artifact as Form, baseDir)
          const rolesNote = fillRolesNote(artifact as Form, options.as, options.given)
          if (rolesNote) console.error(kleur.yellow(rolesNote))
          let normalizedData: FilledPayload | undefined
          if (parsedData) {
            const payload = toFormPayload(parsedData.data)
            if (options.draft) {
              const draft = validateDraftPayload(formInstance, payload, roles)
              if (!draft.success) throw new Error(formatPayloadErrors(draft.errors, draft.ruleErrors).join('\n'))
              normalizedData = draft.values
              draftOpen = draft.open
              notChecked = draft.notChecked
            } else {
              const validationResult = validateFormPayload(formInstance, payload, roles)
              if (!validationResult.success) {
                const lines = formatPayloadErrors(validationResult.errors, validationResult.ruleErrors)
                const draftRenders = validateDraftPayload(formInstance, payload, roles).success
                throw new Error([...lines, ...(draftRenders ? [DRAFT_HINT] : [])].join('\n'))
              }
              normalizedData = validationResult.values
              notChecked = validationResult.notChecked
            }
          }

          const basePdf = basePdfPath ? new Uint8Array(await storage.readFile(basePdfPath, 'binary')) : undefined
          const preserveRoles = basePdf && roles?.context.given?.length ? roles.context.given : undefined
          if (
            basePdf &&
            preserveRoles &&
            normalizedData &&
            !hasGivenRoleData(artifact as Form, normalizedData, preserveRoles)
          ) {
            console.error(
              kleur.yellow(
                `Warning: --base and --given (${preserveRoles.join(', ')}) were passed, but --data contains no values for ${preserveRoles.join(', ')}. Include the extracted data in --data so empty boxes repeating given-party details populate.`,
              ),
            )
          }

          content = await formInstance.render({
            ...(layer.mimeType !== 'text/tsx' && layer.mimeType !== 'text/jsx'
              ? { renderer: createLayerRenderer() }
              : {}),
            ...(normalizedData && { data: normalizedData }),
            ...(basePdf && { basePdf }),
            ...(preserveRoles && { preserveRoles }),
            layer: layerKey,
          })

          if (options.check && normalizedData && typeof content !== 'string') {
            checked = readBack(
              await formInstance.extract(content, {
                layer: layerKey,
                ...(basePdf && { allowMissingFields: true }),
              }),
              normalizedData,
              formInstance.fields,
              basePdf ? { hasBase: true } : undefined,
            )
          }

          if (options.data && parsedData && !options.out && format === 'pretty') {
            const sourceDesc =
              parsedData.source === 'stdin' ? 'stdin' : parsedData.source === 'inline' ? 'inline JSON' : options.data
            console.error(kleur.gray(`Data from: ${sourceDesc}`))
          }
        } else if (options.data && !isForm(artifact)) {
          console.error(kleur.yellow(`Warning: --data option is only supported for form artifacts. Ignoring data.`))
          content = await renderLayer(layers, layerKey, { resolver })
        } else {
          content = await renderLayer(layers, layerKey, { resolver })
        }

        const outputStorage = storage

        if (options.out) {
          if (typeof content === 'string') {
            await outputStorage.writeFile(options.out, content)
          } else {
            await outputStorage.writeFile(options.out, Buffer.from(content))
          }

          if (format === 'pretty') {
            console.log(kleur.green(`✓ Layer rendered to ${options.out}`))
            console.log(`  Artifact: ${artifact.name}`)
            console.log(`  Layer: ${layerKey}`)
            console.log(`  Type: ${layer.mimeType}`)
          } else {
            console.log(
              JSON.stringify(
                {
                  success: true,
                  output: options.out,
                  artifact: artifact.name,
                  layer: layerKey,
                  mimeType: layer.mimeType,
                  ...(options.draft && { draft: { open: draftOpen } }),
                  ...(notChecked.length > 0 && { rulesNotChecked: notChecked }),
                  ...(checked && { check: { passed: readBackPasses(checked), ...checked } }),
                },
                null,
                2,
              ),
            )
          }
          if (checked && format === 'pretty') for (const line of readBackLines(options.out, checked)) console.log(line)
        } else {
          // Output to stdout
          if (typeof content === 'string') {
            process.stdout.write(content)
          } else {
            process.stdout.write(Buffer.from(content))
          }
        }
        if (draftOpen.length > 0 && !(options.out && format === 'json')) {
          console.error(
            kleur.yellow(
              `Draft: the data is not complete. ${draftOpen.length === 1 ? 'This is' : 'These are'} still open:`,
            ),
          )
          for (const line of draftOpen) console.error(`  - ${line}`)
        }
        if (!(options.out && format === 'json')) printRulesNotChecked(notChecked, (line) => console.error(line))
        if (checked && !readBackPasses(checked)) process.exitCode = 1
      } catch (error) {
        process.exitCode = 1
        if (error instanceof RenderRefusedError) {
          if (options.format === 'json') {
            console.log(JSON.stringify({ success: false, layer: error.layer, renderProblems: error.problems }, null, 2))
          } else {
            console.error(kleur.red(`Error: the data is valid, but layer "${error.layer}" cannot render it:`))
            for (const problem of error.problems) {
              console.error(`  - ${formatRenderProblem(problem)}`)
              const about = formArtifact ? fieldDescriptionText(formArtifact, problem.field) : ''
              if (about !== '') console.error(`      The form says: ${about}`)
            }
            if (formArtifact) console.error(kleur.yellow(FIT_WARNING_GUIDANCE))
          }
          return
        }
        const message = error instanceof Error ? error.message : String(error)
        console.error(kleur.red(`Error: ${message}`))
      }
    })

  return render
}

function normalizeFormatOption(value: string): OutputFormat {
  const normalized = value.toLowerCase() as OutputFormat
  if (normalized !== 'json' && normalized !== 'pretty') {
    throw new Error(`Unknown format "${value}". Use "pretty" or "json".`)
  }
  return normalized
}

interface DryRunSummaryInput {
  artifact: Artifact
  layerKey: string
  layer: Layer
  sourcePath?: string
  format: OutputFormat
}

function printDryRunSummary(input: DryRunSummaryInput): void {
  const summary = {
    mode: 'dry-run',
    artifact: {
      name: input.artifact.name,
      kind: input.artifact.kind,
      version: input.artifact.version,
    },
    layer: {
      key: input.layerKey,
      kind: input.layer.kind,
      mimeType: input.layer.mimeType,
    },
    source: input.sourcePath ?? 'stdin',
  }

  if (input.format === 'json') {
    console.log(JSON.stringify(summary, null, 2))
  } else {
    console.log(kleur.cyan('Dry run summary:'))
    console.log(`  Artifact:   ${summary.artifact.name} (${summary.artifact.kind})`)
    console.log(`  Version:    ${summary.artifact.version ?? 'N/A'}`)
    console.log(`  Layer:      ${summary.layer.key}`)
    console.log(`  Layer kind: ${summary.layer.kind}`)
    console.log(`  MIME type:  ${summary.layer.mimeType}`)
    console.log(`  Source:     ${summary.source}`)
  }
}
