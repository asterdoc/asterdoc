import { Command } from 'commander'
import kleur from 'kleur'
import { defReads, isForm, type Form, type FormInstance, type FormExtraction } from '@asterdoc/core'
import { LocalFileSystem } from '../../utils/local-fs.js'
import { readTextInput, resolveArtifactTarget } from '../../utils/io.js'
import { loadFormFile } from '../../utils/load-form.js'
import { loadValidatedArtifact } from '../../utils/artifact-file.js'

interface ExtractOptions {
  layer?: string
  out?: string
  dataOnly?: boolean
}

type FileResult = ({ file: string } & FormExtraction) | { file: string; error: { code: string; message: string } }

function errorOf(error: unknown): { code: string; message: string } {
  const message = error instanceof Error ? error.message : String(error)
  const code =
    error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
      ? error.code
      : 'extract_error'
  return { code, message }
}

async function loadForm(target: string): Promise<{ form: Form; instance: FormInstance<Form> }> {
  const { raw, baseDir } = await readTextInput(await resolveArtifactTarget(target))
  const { artifact } = loadValidatedArtifact(raw)
  if (!isForm(artifact)) {
    const kind = artifact.kind
    throw new Error(`Expected form artifact, but received kind "${kind}".`)
  }
  const form = artifact as Form
  return { form, instance: await loadFormFile(form, baseDir) }
}

function normalizedEntryPath(path: string): string {
  return path.startsWith('parties.') || path.startsWith('defs.') || path.startsWith('fields.') ? path : `fields.${path}`
}

function formatUnrecoveredEntry(
  form: Form,
  entry: FormExtraction['report']['entries'][number],
  recoveredByPath: ReadonlyMap<string, FormExtraction['report']['entries'][number]>,
): string {
  const details: string[] = []
  const filledSources = entry.sources.filter((source) => source.value !== undefined)
  if (filledSources.length > 0) {
    details.push(filledSources.map((source) => `"${source.field}" = ${JSON.stringify(source.value)}`).join(', '))
  }
  if (entry.path.startsWith('defs.')) {
    const sourcePaths = defReads(form, entry.path.slice(5)).paths
    if (sourcePaths.length > 0) {
      const matched = sourcePaths.map((path) => recoveredByPath.get(path))
      if (matched.every((item) => item !== undefined)) {
        const label = matched.every((item) => item?.projection === 'initial')
          ? 'initial recovered into'
          : 'recovered into'
        details.push(`${label} ${sourcePaths.join(', ')}`)
      } else {
        details.push(`derived from ${sourcePaths.join(', ')}`)
      }
    }
  }
  return details.length > 0 ? `${entry.path} (${details.join('; ')})` : entry.path
}

/**
 * Create the 'extract' command: read filled PDF forms back into form data.
 */
export function createExtractCommand(): Command {
  const extract = new Command('extract')

  extract
    .argument('<form-file>', 'Form artifact file (JSON/YAML)')
    .argument('<pdf>', 'Filled PDF file, or a directory of filled PDFs')
    .description('Extract form data from filled PDF forms (AcroForm fields) as JSON')
    .option('--layer <key>', 'PDF layer to read against (required when the form has several)')
    .option('--out <file>', 'Write the JSON result to a file instead of stdout')
    .option('--data-only', 'Output only the extracted form payload ({ fields, parties }) for use with --data')
    .action(async (formTarget: string, pdfTarget: string, options: ExtractOptions) => {
      try {
        if (!formTarget || formTarget === '-') throw new Error('Form file path required.')
        const storage = new LocalFileSystem()
        const { form, instance } = await loadForm(formTarget)

        const pdfPath = storage.getAbsolutePath(pdfTarget)
        if (!(await storage.exists(pdfPath))) throw new Error(`File not found: ${pdfTarget}`)
        const isDirectory = (await storage.stat(pdfPath)).isDirectory
        if (options.dataOnly && isDirectory) {
          throw new Error('--data-only requires a single PDF file, not a directory.')
        }

        const extractFile = async (file: string, label: string): Promise<FileResult> => {
          try {
            const pdf = new Uint8Array(await storage.readFile(file, 'binary'))
            return {
              file: label,
              ...(await instance.extract(pdf, { layer: options.layer, allowMissingFields: true })),
            }
          } catch (error) {
            return { file: label, error: errorOf(error) }
          }
        }

        let output: unknown
        let failed: boolean
        if (isDirectory) {
          const names = (await storage.listFiles(pdfPath)).filter((name) => name.toLowerCase().endsWith('.pdf')).sort()
          if (names.length === 0) throw new Error(`No PDF files found in ${pdfTarget}`)
          const results: FileResult[] = []
          for (const name of names) results.push(await extractFile(storage.joinPath(pdfPath, name), name))
          output = { results }
          failed = results.some((result) => 'error' in result)
        } else {
          const result = await extractFile(pdfPath, pdfTarget)
          if ('error' in result) throw Object.assign(new Error(result.error.message), { code: result.error.code })
          const missing = result.report.missingFields ?? []
          if (missing.length > 0) {
            console.error(
              kleur.yellow(
                `Note: ${pdfTarget} is missing ${missing.length} bound PDF ${missing.length === 1 ? 'field' : 'fields'} (${missing.join(', ')}); extracted the remaining fields.`,
              ),
            )
          }
          if (options.dataOnly) {
            output = result.data
            const recoveredEntries = result.report.entries.filter(
              (entry) => entry.status === 'recovered' || entry.status === 'from_artifact',
            )
            const recoveredByPath = new Map(
              recoveredEntries.map((entry) => [normalizedEntryPath(entry.path), entry] as const),
            )
            const recoveredCount = recoveredEntries.length
            const unrecovered = result.report.entries.filter(
              (entry) => entry.status === 'not_recoverable' || entry.status === 'unparseable',
            )
            console.error(
              kleur.gray(`Recovered ${recoveredCount} ${recoveredCount === 1 ? 'path' : 'paths'} from ${pdfTarget}.`),
            )
            if (unrecovered.length > 0) {
              console.error(kleur.yellow(`Not recovered (${unrecovered.length}):`))
              for (const entry of unrecovered) {
                console.error(kleur.yellow(`  - ${formatUnrecoveredEntry(form, entry, recoveredByPath)}`))
              }
              console.error(
                kleur.yellow(
                  `Pass --base ${pdfTarget} to asterdoc render to preserve those boxes. If another section repeats an unrecovered derived value, set its source path in your data.`,
                ),
              )
            }
          } else {
            output = result
          }
          failed = false
        }

        const json = `${JSON.stringify(output, null, 2)}\n`
        if (options.out) {
          await storage.writeFile(options.out, json)
          console.error(kleur.green(`✓ Extraction written to ${options.out}`))
        } else {
          process.stdout.write(json)
        }
        process.exitCode = failed ? 1 : 0
      } catch (error) {
        const { code, message } = errorOf(error)
        console.error(kleur.red(`Error${code === 'extract_error' ? '' : ` (${code})`}: ${message}`))
        process.exitCode = 1
      }
    })

  return extract
}
