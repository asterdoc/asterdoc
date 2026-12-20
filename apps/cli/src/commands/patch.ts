import { Command } from 'commander'
import kleur from 'kleur'
import { JsonPatchError, parse, safeApplyArtifactPatch, upgradeArtifact, type JsonPatchOperation } from '@asterdoc/core'

import { readTextInput, resolveArtifactTarget } from '../utils/io.js'
import { formatArtifactEdit, writeFileAtomic } from '../utils/artifact-file.js'
import { formatJsonError, formatJsonWarning, issuesOf, printHumanResult, validateParsedArtifact } from './validate.js'

interface PatchCommandOptions {
  ops?: string
  dryRun?: boolean
  json?: boolean
  schemaOnly?: boolean
}

async function readPatchOperations(
  patchFile: string | undefined,
  inlineOps: string | undefined,
): Promise<JsonPatchOperation[]> {
  if (patchFile !== undefined && inlineOps !== undefined) {
    throw new Error('Specify either a patch file or --ops, not both.')
  }
  if (patchFile === undefined && inlineOps === undefined) {
    throw new Error('Provide a patch file (or "-" for stdin) or --ops <json>.')
  }

  let parsed: unknown
  if (inlineOps !== undefined) {
    try {
      parsed = JSON.parse(inlineOps)
    } catch (error) {
      throw new Error(`Invalid JSON in --ops: ${error instanceof Error ? error.message : String(error)}`, {
        cause: error,
      })
    }
  } else if (patchFile === '-') {
    const { raw } = await readTextInput('-', 'patch')
    parsed = parse(raw)
  } else {
    const { raw } = await readTextInput(patchFile!)
    parsed = parse(raw)
  }

  if (!Array.isArray(parsed)) {
    throw new Error('JSON Patch input must be an array of RFC 6902 operations.')
  }

  return parsed as JsonPatchOperation[]
}

function serializePatchError(error: JsonPatchError): Record<string, unknown> {
  return {
    code: error.code,
    message: error.message,
    ...(error.operationIndex !== undefined && { operationIndex: error.operationIndex }),
    ...(error.pointer !== undefined && { pointer: error.pointer }),
  }
}

export function createPatchCommand(): Command {
  const patch = new Command('patch')

  patch
    .argument('<artifact>', 'Artifact file (JSON/YAML) or @namespace/name')
    .argument('[patch-file]', 'RFC 6902 JSON Patch file (JSON/YAML), or "-" for stdin')
    .description('Apply an RFC 6902 JSON Patch atomically to an Asterdoc artifact')
    .option('--ops <json>', 'Inline JSON array of RFC 6902 patch operations')
    .option('--dry-run', 'Apply and validate without writing the artifact file')
    .option('--json', 'Output machine-readable JSON result')
    .option('--schema-only', 'Only run schema and logic validation (skip layer and test checks)')
    .action(async (artifactTarget: string, patchFile: string | undefined, options: PatchCommandOptions) => {
      const dryRun = options.dryRun === true
      const emitJson = (payload: Record<string, unknown>) => {
        console.log(JSON.stringify(payload, null, 2))
      }

      try {
        if (!artifactTarget || artifactTarget === '-') {
          throw new Error('Artifact file path is required (cannot patch stdin).')
        }

        const ops = await readPatchOperations(patchFile, options.ops)
        const resolvedTarget = await resolveArtifactTarget(artifactTarget)
        const { raw, sourcePath, baseDir } = await readTextInput(resolvedTarget)
        if (!sourcePath) {
          throw new Error('Artifact file path could not be resolved.')
        }

        const stored = parse(raw)
        const applied = safeApplyArtifactPatch(stored, ops, { validate: false })
        if (!applied.success) {
          if (options.json) {
            emitJson({
              ok: false,
              source: artifactTarget,
              dryRun,
              written: false,
              stage: 'patch',
              error: serializePatchError(applied.error),
              errors: [
                {
                  message: applied.error.message,
                  ...(applied.error.pointer !== undefined && { pointer: applied.error.pointer }),
                  code: applied.error.code,
                  ...(applied.error.operationIndex !== undefined && {
                    details: { operationIndex: applied.error.operationIndex },
                  }),
                },
              ],
              warnings: [],
            })
          } else {
            console.error(kleur.red(`✗ Patch failed: ${applied.error.message}`))
          }
          process.exitCode = 1
          return
        }

        let upgraded: unknown
        try {
          upgraded = upgradeArtifact(applied.value, { required: true }).artifact
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          if (options.json) {
            emitJson({
              ok: false,
              source: artifactTarget,
              dryRun,
              written: false,
              stage: 'validate',
              errors: [{ message, path: ['$schema'], pointer: '/$schema', code: 'schema_version' }],
              warnings: [],
            })
          } else {
            console.error(kleur.red(`✗ Validation failed: ${message}`))
          }
          process.exitCode = 1
          return
        }

        const validation = await validateParsedArtifact(
          upgraded,
          { baseDir, fromStdin: false, sourceLabel: artifactTarget },
          { schemaOnly: options.schemaOnly },
        )

        const allIssues = issuesOf(validation)
        const errors = allIssues.filter((issue) => issue.severity === 'error')
        const warnings = allIssues.filter((issue) => issue.severity === 'warning')

        if (!validation.ok) {
          if (options.json) {
            emitJson({
              ok: false,
              source: artifactTarget,
              dryRun,
              written: false,
              stage: 'validate',
              operationsApplied: ops.length,
              errors: errors.map(formatJsonError),
              warnings: warnings.map(formatJsonWarning),
            })
          } else {
            console.error(kleur.red('✗ Patched artifact failed validation (file unchanged):'))
            printHumanResult(validation)
          }
          process.exitCode = 1
          return
        }

        if (!dryRun) {
          const formatted = formatArtifactEdit(sourcePath, raw, applied.value)
          await writeFileAtomic(sourcePath, formatted)
        }

        if (options.json) {
          emitJson({
            ok: true,
            source: artifactTarget,
            dryRun,
            written: !dryRun,
            operationsApplied: ops.length,
            errors: [],
            warnings: warnings.map(formatJsonWarning),
          })
        } else {
          const opWord = ops.length === 1 ? 'operation' : 'operations'
          if (dryRun) {
            console.log(kleur.green(`✓ Dry run passed (${ops.length} ${opWord}, file unchanged)`))
          } else {
            console.log(kleur.green(`✓ Patched ${artifactTarget} (${ops.length} ${opWord})`))
          }
          if (warnings.length > 0) {
            console.log(kleur.yellow(`  ${warnings.length} warning${warnings.length === 1 ? '' : 's'}`))
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (options.json) {
          emitJson({
            ok: false,
            source: artifactTarget,
            dryRun,
            written: false,
            error: { message },
            errors: [{ message }],
            warnings: [],
          })
        } else {
          console.error(kleur.red(`Error: ${message}`))
        }
        process.exitCode = 1
      }
    })

  return patch
}
