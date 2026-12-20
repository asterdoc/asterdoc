import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { Command } from 'commander'
import kleur from 'kleur'
import {
  applyJsonPatch,
  FormValidationError,
  isForm,
  JsonPatchError,
  parse,
  toYAML,
  type DraftForm,
  type Form,
  type JsonPatchOperation,
  type ValidationError,
} from '@asterdoc/core'

import { readTextInput, resolveArtifactTarget } from '../../utils/io.js'
import { loadFormFile } from '../../utils/load-form.js'
import { parseDataInput, toFormPayload } from '../../utils/data-input.js'
import { loadValidatedArtifact, outputFormatOf, writeFileAtomic } from '../../utils/artifact-file.js'
import { LocalFileSystem } from '../../utils/local-fs.js'
import {
  batchProblems,
  FILL_ROLES_OPTION,
  fillRolesNote,
  formatPayloadErrors,
  formFillRoles,
  GIVEN_ROLES_OPTION,
  printPayloadErrors,
  printRulesNotChecked,
  printRuleWarnings,
  type FilledPayload,
} from '../../utils/validate-data.js'

interface DataPatchOptions {
  data?: string
  patch?: string
  ops?: string
  clear?: string[]
  reset?: string[]
  as?: string[]
  given?: string[]
  out?: string
  dryRun?: boolean
  json?: boolean
  yaml?: boolean
}

const TARGET_ROOTS = { field: 'fields', party: 'parties', annex: 'annexes' } as const

function looksLikeInlineJsonArray(value: string): boolean {
  return value.trim().startsWith('[')
}

async function parseOpsInput(value: string): Promise<JsonPatchOperation[]> {
  let parsed: unknown
  if (value === '-') {
    const { raw } = await readTextInput('-', '--ops')
    parsed = parse(raw)
  } else if (looksLikeInlineJsonArray(value)) {
    try {
      parsed = JSON.parse(value)
    } catch (error) {
      throw new Error(`Invalid inline JSON in --ops: ${error instanceof Error ? error.message : String(error)}`, {
        cause: error,
      })
    }
  } else {
    const { raw } = await readTextInput(value)
    parsed = parse(raw)
  }

  if (!Array.isArray(parsed)) {
    throw new Error('--ops must be a JSON/YAML array of RFC 6902 operations.')
  }
  return parsed as JsonPatchOperation[]
}

function payloadOf(draft: DraftForm<Form>, fields: Record<string, unknown>): FilledPayload {
  return {
    fields,
    ...(Object.keys(draft.parties).length > 0 && { parties: draft.parties }),
    ...(Object.keys(draft.annexes).length > 0 && { annexes: draft.annexes }),
  }
}

function extractErrors(error: Error): ValidationError[] {
  if (error instanceof FormValidationError) return error.errors
  return [{ field: 'root', message: error.message }]
}

function formatDataOutput(data: FilledPayload, format: 'json' | 'yaml'): string {
  const serialized = format === 'json' ? JSON.stringify(data, null, 2) : toYAML(data, { includeSchema: false })
  return serialized.endsWith('\n') ? serialized : `${serialized}\n`
}

export function createPatchCommand(): Command {
  const patchCmd = new Command('patch')

  patchCmd
    .argument('<file>', 'Form artifact file (JSON/YAML)')
    .description('Patch form data incrementally using merge patches, RFC 6902 ops, clear, or reset')
    .option('--data <pathOrJson>', 'Existing data payload: file path, "-" for stdin, or inline JSON')
    .option('--patch <pathOrJson>', 'Merge patch object: file path, "-" for stdin, or inline JSON')
    .option('--ops <pathOrJson>', 'RFC 6902 JSON Patch array: file path, "-" for stdin, or inline JSON')
    .option(
      '--clear <path>',
      'Clear a field or annex to explicitly empty (repeatable)',
      (item: string, list: string[] = []) => [...list, item],
    )
    .option(
      '--reset <path>',
      'Reset a field or annex back to default/absent (repeatable)',
      (item: string, list: string[] = []) => [...list, item],
    )
    .option(...FILL_ROLES_OPTION)
    .option(...GIVEN_ROLES_OPTION)
    .option('--out <file>', 'Output file path (defaults to updating --data file in-place)')
    .option('--dry-run', 'Validate and preview without writing')
    .option('--json', 'Output machine-readable JSON result')
    .option('--yaml', 'Force YAML output format when writing a file')
    .allowExcessArguments(false)
    .action(async (fileTarget: string, options: DataPatchOptions) => {
      const dryRun = options.dryRun === true
      const emitJson = (payload: Record<string, unknown>) => {
        console.log(JSON.stringify(payload, null, 2))
      }

      try {
        if (!fileTarget || fileTarget === '-') {
          throw new Error('Form file path is required.')
        }

        const hasMutation =
          options.patch !== undefined ||
          options.ops !== undefined ||
          (options.clear?.length ?? 0) > 0 ||
          (options.reset?.length ?? 0) > 0
        if (!hasMutation) {
          throw new Error('Provide at least one of --patch, --ops, --clear, or --reset.')
        }

        const stdinSources = [
          options.data === '-' ? '--data' : undefined,
          options.patch === '-' ? '--patch' : undefined,
          options.ops === '-' ? '--ops' : undefined,
        ].filter((item): item is string => item !== undefined)
        if (stdinSources.length > 1) {
          throw new Error(`Only one option can read from stdin ("-"), got: ${stdinSources.join(', ')}.`)
        }

        const resolvedTarget = await resolveArtifactTarget(fileTarget)
        const { raw, baseDir } = await readTextInput(resolvedTarget)
        const { artifact } = loadValidatedArtifact(raw)

        if (!isForm(artifact)) {
          throw new Error(`Expected form artifact, but received kind "${artifact.kind}".`)
        }

        const form = artifact as Form
        const roles = formFillRoles(form, options.as, options.given)
        const rolesNote = fillRolesNote(form, options.as, options.given)
        if (rolesNote && !options.json) console.error(kleur.yellow(rolesNote))

        const loaded = await loadFormFile(form, baseDir)

        let basePayload: Record<string, unknown> = { fields: {} }
        let dataSourcePath: string | undefined
        if (options.data !== undefined) {
          const parsedData = await parseDataInput(options.data)
          basePayload = toFormPayload(parsedData.data)
          dataSourcePath = parsedData.sourcePath
        }

        if (options.ops !== undefined) {
          const ops = await parseOpsInput(options.ops)
          try {
            const patched = applyJsonPatch(basePayload, ops)
            if (typeof patched !== 'object' || patched === null || Array.isArray(patched)) {
              throw new Error('Patched data payload must be an object.')
            }
            basePayload = toFormPayload(patched as Record<string, unknown>)
          } catch (error) {
            if (error instanceof JsonPatchError) {
              if (options.json) {
                emitJson({
                  ok: false,
                  written: false,
                  dryRun,
                  stage: 'ops',
                  errors: [
                    {
                      field: error.pointer ?? 'root',
                      message: error.message,
                      code: error.code,
                      ...(error.pointer !== undefined && { pointer: error.pointer }),
                    },
                  ],
                })
              } else {
                console.error(kleur.red(`✗ JSON Patch failed: ${error.message}`))
              }
              process.exitCode = 1
              return
            }
            throw error
          }
        }

        const initial = loaded.safeFill(basePayload as never, roles)
        if (!initial.success) {
          const errors = extractErrors(initial.error)
          if (options.json) {
            emitJson({ ok: false, written: false, dryRun, errors })
          } else {
            console.error(kleur.red('Data validation failed:'))
            printPayloadErrors(errors, [])
          }
          process.exitCode = 1
          return
        }

        let draft = initial.data

        if (options.patch !== undefined) {
          const parsedPatch = await parseDataInput(options.patch)
          const updated = draft.safeUpdate(toFormPayload(parsedPatch.data) as never)
          if (!updated.success) {
            const errors = extractErrors(updated.error)
            if (options.json) {
              emitJson({ ok: false, written: false, dryRun, errors })
            } else {
              console.error(kleur.red('Patch validation failed:'))
              printPayloadErrors(errors, [])
            }
            process.exitCode = 1
            return
          }
          draft = updated.data
        }

        const draftWithPathMutators = (current: DraftForm<Form>) =>
          current as unknown as {
            clear: (fieldPath: string) => DraftForm<Form>
            reset: (fieldPath: string) => DraftForm<Form>
          }

        for (const clearPath of options.clear ?? []) {
          draft = draftWithPathMutators(draft).clear(clearPath)
        }
        for (const resetPath of options.reset ?? []) {
          draft = draftWithPathMutators(draft).reset(resetPath)
        }

        const batch = draft.getFillBatch()
        const problems = batchProblems(batch)
        if (problems.length > 0) {
          const errors: ValidationError[] = problems.map((problem) => ({
            field: problem.path || 'root',
            message: problem.message,
          }))
          if (options.json) {
            emitJson({ ok: false, written: false, dryRun, errors })
          } else {
            console.error(kleur.red('Data validation failed:'))
            printPayloadErrors(errors, [])
          }
          process.exitCode = 1
          return
        }

        const validation = draft.validate()
        const openTargets = new Set(
          batch.open.filter((target) => target.required).map((target) => `${TARGET_ROOTS[target.kind]}.${target.key}`),
        )
        const faults = validation.errors.filter((error) => !openTargets.has(error.field))
        if (faults.length > 0) {
          if (options.json) {
            emitJson({ ok: false, written: false, dryRun, errors: faults })
          } else {
            console.error(kleur.red('Data validation failed:'))
            printPayloadErrors(faults, [])
          }
          process.exitCode = 1
          return
        }

        const data = payloadOf(draft, draft.givenFields)
        const values = payloadOf(draft, draft.fields)
        const open = validation.valid ? [] : formatPayloadErrors(validation.errors, validation.rules.errors)
        const warnings = validation.rules.warnings.map((rule) => ({
          ruleId: rule.ruleId,
          message: rule.message ?? 'Rule failed',
        }))
        const notChecked = validation.rules.notChecked ?? []

        const storage = new LocalFileSystem()
        const targetOut = options.out ? storage.getAbsolutePath(options.out) : dataSourcePath
        const format = outputFormatOf({
          yaml: options.yaml,
          filePath: targetOut,
          fallback: 'json',
        })
        const content = formatDataOutput(data, format)

        let written = false
        if (targetOut && !dryRun) {
          await mkdir(path.dirname(targetOut), { recursive: true })
          await writeFileAtomic(targetOut, content)
          written = true
        }

        if (options.json) {
          emitJson({
            ok: true,
            complete: validation.valid,
            dryRun,
            written,
            ...(targetOut && { out: options.out ?? options.data }),
            data,
            values,
            ...(open.length > 0 && { open }),
            ...(warnings.length > 0 && { warnings }),
            ...(notChecked.length > 0 && { notChecked }),
          })
        } else if (!targetOut) {
          process.stdout.write(content)
        } else {
          console.log(
            kleur.green(
              dryRun
                ? `✓ Dry run passed (${options.out ?? options.data} unchanged)`
                : `✓ Form data patched (${options.out ?? options.data})`,
            ),
          )
          if (open.length > 0) {
            console.log(kleur.gray(`  Draft has ${open.length} open item${open.length === 1 ? '' : 's'}.`))
          }
          printRuleWarnings(warnings, (line) => console.log(line))
          printRulesNotChecked(notChecked, (line) => console.log(line))
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (options.json) {
          emitJson({
            ok: false,
            written: false,
            dryRun,
            errors: [{ field: 'root', message }],
          })
        } else {
          console.error(kleur.red(`Error: ${message}`))
        }
        process.exitCode = 1
      }
    })

  return patchCmd
}
