import { Command } from 'commander'
import kleur from 'kleur'
import {
  FormValidationError,
  formOwnership,
  isForm,
  rulesNotChecked,
  type BoxCapacity,
  type FillBatch,
  type FillBatchTarget,
  type FillBox,
  type Form,
  type FormInstance,
  type RuleNotChecked,
} from '@asterdoc/core'
import { resolveLayerBindings } from '@asterdoc/render'
import { pdfBindingPages } from '@asterdoc/render/pdf'
import { createFsResolver } from '@asterdoc/resolvers/fs'

import { readTextInput, resolveArtifactTarget } from '../../utils/io.js'
import { loadFormFile } from '../../utils/load-form.js'
import { parseDataInput, toFormPayload } from '../../utils/data-input.js'
import { loadValidatedArtifact } from '../../utils/artifact-file.js'
import {
  batchProblems,
  FILL_ROLES_OPTION,
  GIVEN_ROLES_OPTION,
  fillRolesNote,
  formFillRoles,
  fillRolesFlag,
  formatRenderProblems,
  printRuleWarnings,
  printRulesNotChecked,
} from '../../utils/validate-data.js'

interface NextOptions {
  data?: string
  json?: boolean
  layer?: string
  full?: boolean
  as?: string[]
  given?: string[]
}

interface PageSource {
  layer: string
  path: string
  byPath: Map<string, number[]>
}

function pageLayerKey(form: Form, requested: string | undefined): string | undefined {
  const layers = form.layers ?? {}
  const pdfKeys = Object.keys(layers).filter(
    (key) => layers[key]!.kind === 'file' && layers[key]!.mimeType.toLowerCase() === 'application/pdf',
  )
  if (requested !== undefined) {
    if (!pdfKeys.includes(requested))
      throw new Error(
        `Layer "${requested}" is not a PDF layer of this form. PDF layers: ${pdfKeys.join(', ') || '(none)'}.`,
      )
    return requested
  }
  if (pdfKeys.length === 1) return pdfKeys[0]
  return form.defaultLayer !== undefined && pdfKeys.includes(form.defaultLayer) ? form.defaultLayer : undefined
}

async function pageSource(form: Form, baseDir: string, requested: string | undefined): Promise<PageSource | undefined> {
  const key = pageLayerKey(form, requested)
  if (key === undefined) return undefined
  const layers = form.layers ?? {}
  const layer = layers[key]!
  const bindings = resolveLayerBindings(layers, layer)
  if (layer.kind !== 'file' || !bindings) return undefined
  let template: Uint8Array
  try {
    template = await createFsResolver({ root: baseDir }).read(layer.path)
  } catch (error) {
    if (requested === undefined) return undefined
    throw new Error(
      `Layer "${key}" could not be read from "${layer.path}": ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    )
  }
  return { layer: key, path: layer.path, byPath: await pdfBindingPages({ template, bindings }) }
}

function targetPages(target: FillBatchTarget, source: PageSource | undefined): number[] | undefined {
  if (!source) return undefined
  const root =
    target.kind === 'party' ? `parties.${target.key}` : target.kind === 'annex' ? `annexes.${target.key}` : target.key
  const pages = pagesUnder(source.byPath, root)
  return pages.length === 0 ? undefined : pages
}

function pageList(pages: number[]): string {
  return pages.length === 1 ? `page ${pages[0]}` : `pages ${pages.join(', ')}`
}

function pageText(pages: number[] | undefined): string {
  return pages ? `, ${pageList(pages)}` : ''
}

interface RowPages {
  path: string
  pages: number[]
  fields?: Record<string, number[]>
}

function samePages(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((page, index) => page === b[index])
}

function pagesUnder(byPath: Map<string, number[]>, root: string): number[] {
  const pages = new Set<number>()
  for (const [path, found] of byPath) {
    if (path === root || path.startsWith(`${root}.`) || path.startsWith(`${root}[`))
      for (const page of found) pages.add(page)
  }
  return [...pages].sort((a, b) => a - b)
}

function listRowPages(target: FillBatchTarget, source: PageSource | undefined): RowPages[] | undefined {
  if (!source || target.kind !== 'field' || target.item === undefined) return undefined
  const prefix = `${target.key}[`
  const indexes = new Set<number>()
  for (const path of source.byPath.keys()) {
    if (!path.startsWith(prefix)) continue
    const index = Number.parseInt(path.slice(prefix.length), 10)
    if (Number.isInteger(index) && path.startsWith(`${prefix}${index}]`)) indexes.add(index)
  }
  if (indexes.size === 0) return undefined
  return [...indexes]
    .sort((a, b) => a - b)
    .map((index) => {
      const path = `${target.key}[${index}]`
      const pages = pagesUnder(source.byPath, path)
      const fields = Object.fromEntries(
        (target.rows ?? [])
          .map((field) => [field.key, pagesUnder(source.byPath, `${path}.${field.key}`)] as const)
          .filter(([, found]) => found.length > 0),
      )
      const bound = Object.values(fields)
      const shared = bound.every((found) => samePages(found, pages))
      return shared ? { path, pages } : { path, pages, fields }
    })
}

interface Problem {
  path: string
  message: string
}

type Batch = { problems: Problem[]; rules: Problem[]; batch: FillBatch | null }
type NextResult = Batch & { notChecked: RuleNotChecked[] }

function nextBatch(
  instance: FormInstance<Form>,
  payload: Record<string, unknown>,
  layer?: string,
  roles?: ReturnType<typeof formFillRoles>,
): Batch {
  const filled = instance.safeFill(payload as never, roles)
  if (!filled.success) {
    const problems =
      filled.error instanceof FormValidationError
        ? filled.error.errors.map((error) => ({ path: error.field || 'root', message: error.message }))
        : [{ path: 'root', message: filled.error.message }]
    return { problems, rules: [], batch: null }
  }
  const batch = filled.data.getFillBatch(layer === undefined ? undefined : { layer })
  const problems = batchProblems(batch).map((issue) => ({ path: issue.path || 'root', message: issue.message }))
  const rules = batch.rules.errors.map((rule) => ({ path: `rules.${rule.ruleId}`, message: rule.message }))
  return { problems, rules, batch }
}

const points = (size: number) => String(Number(size.toFixed(1)))

function capacityText(capacity: BoxCapacity): string {
  if (capacity.comb !== undefined) return `${capacity.comb} comb cells, one character in each`
  if (capacity.maxLength !== undefined && capacity.characters >= capacity.maxLength)
    return `at most ${capacity.maxLength} characters (the box's MaxLen)`
  const lines = capacity.lines === undefined ? '' : `${count(capacity.lines, 'line', 'lines')}, `
  const smaller =
    capacity.charactersAtMinimum > capacity.characters
      ? `, ${capacity.charactersAtMinimum} at ${points(capacity.minimumSize)} pt`
      : ''
  const most = capacity.maxLength === undefined ? '' : `, at most ${capacity.maxLength} (the box's MaxLen)`
  return `${lines}about ${capacity.characters} characters at ${points(capacity.size)} pt${smaller}${most}`
}

function boxText(box: FillBox): string {
  const shared =
    box.sharedWith === undefined
      ? ''
      : box.sharedWith.length > 0
        ? ` (the box also prints ${box.sharedWith.join(', ')})`
        : ' (the box also prints the text of its template)'
  return `${capacityText(box.capacity)}${shared}`
}

function inside(path: string, root: string): boolean {
  return path === root || path.startsWith(`${root}.`) || path.startsWith(`${root}[`)
}

function labelRun(labels: string[]): string {
  const indexes = labels.map((label) => /^\[(\d+)\]$/.exec(label)?.[1])
  if (labels.length < 3 || indexes.some((index) => index === undefined)) return labels.join(', ')
  const numbers = indexes.map(Number)
  const consecutive = numbers.every((number, position) => position === 0 || number === numbers[position - 1]! + 1)
  return consecutive ? `${labels[0]} to ${labels.at(-1)}` : labels.join(', ')
}

function boxesText(boxes: readonly FillBox[], root: string, member = ''): string | undefined {
  const entries = boxes.flatMap((box) => {
    if (member === '') return inside(box.path, root) ? [{ label: box.path.slice(root.length), box }] : []
    const row = /^\[(\d+)\]\.(.*)$/.exec(box.path.slice(root.length))
    if (!box.path.startsWith(`${root}[`) || !row || !inside(row[2]!, member)) return []
    return [{ label: `[${row[1]}]${row[2]!.slice(member.length)}`, box }]
  })
  if (entries.length === 0) return undefined
  const groups = new Map<string, string[]>()
  for (const { label, box } of entries) {
    const text = boxText(box)
    groups.set(text, [...(groups.get(text) ?? []), label.replace(/^\./, '')])
  }
  if (entries.length === 1 && entries[0]!.label === '') return [...groups.keys()][0]
  if (groups.size === 1 && entries.every(({ label }) => /^\[\d+\]$/.test(label)))
    return `each row: ${[...groups.keys()][0]}`
  return [...groups].map(([text, labels]) => `${labelRun(labels)}: ${text}`).join('; ')
}

function targetRoot(target: FillBatchTarget): string {
  return target.kind === 'party' ? `parties.${target.key}` : target.key
}

const OPTIONS_LINE_LIMIT = 400
const OPTIONS_REPEAT_LIMIT = 100

type OptionSets = Map<string, string>

function optionText(option: NonNullable<FillBatchTarget['options']>[number]): string {
  const value = JSON.stringify(option.value)
  return option.label === undefined || option.label.toLowerCase() === String(option.value).toLowerCase()
    ? value
    : `${value} = ${option.label}`
}

function optionLines(target: FillBatchTarget, printed: OptionSets): string[] {
  if (target.options === undefined) return []
  const options = target.options.map(optionText)
  const line = options.join('; ')
  if (line.length > OPTIONS_REPEAT_LIMIT) {
    const first = printed.get(line)
    if (first !== undefined) return [`      options: the same as ${first}`]
    printed.set(line, target.key)
  }
  return line.length <= OPTIONS_LINE_LIMIT
    ? [`      options: ${line}`]
    : ['      options:', ...options.map((option) => `        ${option}`)]
}

function constraintText(target: FillBatchTarget): string | undefined {
  if (target.constraints === undefined) return undefined
  return Object.entries(target.constraints)
    .map(([key, value]) => `${key} ${typeof value === 'string' ? JSON.stringify(value) : String(value)}`)
    .join(', ')
}

function headLine(
  target: FillBatchTarget,
  pages: number[] | undefined,
  about: string[],
  pageNote = pageText(pages),
): string {
  const kind =
    target.kind === 'field' ? (target.type ?? 'field') : `${target.kind}${target.type ? `, ${target.type}` : ''}`
  const head = `  ${target.required ? '[required] ' : ''}${target.key} (${kind}${pageNote})`
  const text = about.filter((part) => part !== '').join(' — ')
  return text === '' ? head : `${head}: ${text}`
}

const ROW_INDENT = '      '

function rowFieldPageNote(field: FillBatchTarget, rowPages: RowPages[] | undefined): string {
  const notes = (rowPages ?? []).flatMap((row) => {
    const found = row.fields?.[field.key]
    return found === undefined ? [] : [`${row.path} ${pageList(found)}`]
  })
  return notes.length === 0 ? '' : `, ${notes.join(', ')}`
}

function rowIndex(path: string): number {
  return Number(/\[(\d+)\]$/.exec(path)![1])
}

function sharedRowText(rowPages: RowPages[] | undefined): string | undefined {
  const rows = rowPages ?? []
  const pages = [...new Set(rows.flatMap((row) => row.pages))].sort((a, b) => a - b)
  if (rows.every((row) => row.fields === undefined && samePages(row.pages, pages))) return undefined
  const runs: RowPages[][] = []
  for (const row of rows.filter((candidate) => candidate.fields === undefined)) {
    const run = runs.at(-1)
    const last = run?.at(-1)
    if (run && last && rowIndex(row.path) === rowIndex(last.path) + 1 && samePages(row.pages, last.pages)) run.push(row)
    else runs.push([row])
  }
  if (runs.length === 0) return undefined
  return runs
    .map(
      (run) =>
        `${run.length === 1 ? run[0]!.path : `${run[0]!.path} to [${rowIndex(run.at(-1)!.path)}]`} ${pageList(run[0]!.pages)}`,
    )
    .join(', ')
}

function rowLines(target: FillBatchTarget, printed: OptionSets, rowPages: RowPages[] | undefined): string[] {
  if (target.kind === 'party' || target.item === undefined) return []
  const shared = sharedRowText(rowPages)
  if (target.rows === undefined) return [`      rows: ${target.item}${shared === undefined ? '' : ` (${shared})`}`]
  return [
    '      rows: one object for each row, with these fields:',
    ...(shared === undefined ? [] : [`      every field of the row prints on: ${shared}`]),
    ...target.rows.flatMap((field) =>
      targetLines(
        field,
        undefined,
        printed,
        rowFieldPageNote(field, rowPages),
        undefined,
        boxesText(target.boxes ?? [], target.key, field.key),
      ).map((line) => `${ROW_INDENT}${line}`),
    ),
  ]
}

function targetLines(
  target: FillBatchTarget,
  pages: number[] | undefined,
  printed: OptionSets,
  pageNote?: string,
  rowPages?: RowPages[],
  box = target.rows === undefined ? boxesText(target.boxes ?? [], targetRoot(target)) : undefined,
): string[] {
  const details: Array<[string, string | undefined]> = [
    ['shape', target.shape],
    [
      'prints',
      target.prints === undefined
        ? undefined
        : `${target.prints.join(', ')} (the form prints these: give each one${target.type === 'any' ? ' that the kind of the party has' : ''})`,
    ],
    ['format', target.format],
    ['limits', constraintText(target)],
    ['box', box],
    [
      'list',
      target.kind === 'party' && target.item !== undefined
        ? `this role takes a list: write an array with one ${target.item} object for each party`
        : undefined,
    ],
    ['input', target.input],
    ['filled by', target.filledBy?.join(' or ')],
  ]
  return [
    headLine(target, pages, [target.label ?? '', target.description ?? ''], pageNote),
    ...optionLines(target, printed),
    ...details.flatMap(([label, text]) => (text === undefined ? [] : [`      ${label}: ${text}`])),
    ...rowLines(target, printed, rowPages),
  ]
}

function count(total: number, one: string, many: string): string {
  return `${total} ${total === 1 ? one : many}`
}

function statusLine(result: NextResult, batch: FillBatch): string {
  if (batch.complete) {
    if (batch.open.length === 0) return kleur.green('Complete: no target is open and every rule passes.')
    return `Ready to render, with ${count(batch.open.length, 'optional target', 'optional targets')} still open: fill each one you have a fact for first.`
  }
  const reasons = [
    ...(batch.summary.requiredRemaining > 0
      ? [count(batch.summary.requiredRemaining, 'required target is open', 'required targets are open')]
      : []),
    ...(result.rules.length > 0 ? [count(result.rules.length, 'rule is not met', 'rules are not met')] : []),
    ...(result.problems.length > 0
      ? [count(result.problems.length, 'problem is in the data', 'problems are in the data')]
      : []),
    ...(batch.fitWarnings.length > 0
      ? [count(batch.fitWarnings.length, 'value does not fit its box', 'values do not fit their boxes')]
      : []),
  ]
  return `Not ready to render: ${reasons.join(', ')}.`
}

function waitingLine(batch: FillBatch): string {
  const keysOf = (party: boolean) =>
    batch.waiting.on.filter((key) =>
      batch.open.some((target) => target.key === key && (target.kind === 'party') === party),
    )
  const answers = keysOf(false)
  const parties = keysOf(true)
  const causes = [
    ...(answers.length > 0 ? [`can open after answers to: ${answers.join(', ')}`] : []),
    ...(parties.length > 0
      ? [
          `${answers.length > 0 ? 'or ' : ''}${parties.length === 1 ? 'belong to a party that is' : 'belong to parties that are'} not in the data: ${parties.join(', ')}`,
        ]
      : []),
  ]
  const advice = parties.length === 0 ? '' : ` Add ${parties.length === 1 ? 'the party' : 'a party'} to open its items.`
  return `Waiting: ${batch.waiting.count} more ${causes.join(', ')}.${advice}`
}

function ownerOf(form: Form, target: FillBatchTarget): { filledBy?: null } {
  const ownership = formOwnership(form)
  const owners =
    target.kind === 'party'
      ? ownership?.partyOwners(target.key)
      : target.kind === 'annex'
        ? ownership?.annexOwners(target.key)
        : ownership?.fieldOwners(target.key)
  return owners === null ? { filledBy: null } : {}
}

interface PrintInput {
  formName: string
  formTarget: string
  dataTarget: string | undefined
  full: boolean
  result: NextResult
  source: PageSource | undefined
  roles: string
}

function printText({ formName, formTarget, dataTarget, full, result, source, roles }: PrintInput): void {
  const dataArg = dataTarget ?? '<data.json>'
  if (result.problems.length > 0) {
    console.log(kleur.red(`Problems in the data (fix these first):`))
    for (const problem of result.problems) console.log(`  - ${problem.path}: ${problem.message}`)
    console.log('')
  }
  const batch = result.batch
  if (batch === null) {
    console.log(`Fix the data, then run: asterdoc data next ${formTarget}${roles} --data ${dataArg}`)
    return
  }
  const { requiredDone, requiredTotal } = batch.summary
  console.log(`Form ${formName}: ${requiredDone} of ${requiredTotal} required targets done.`)
  console.log(statusLine(result, batch))
  if (batch.open.length > 0) {
    const seen =
      dataTarget === undefined || full
        ? []
        : batch.open.filter((target) => !target.required && target.conditional !== true)
    const detailed = batch.open.filter((target) => !seen.includes(target))
    console.log('')
    console.log(`Open now (${batch.open.length}): fill every one you have a fact for, in one batch.`)
    console.log('A target marked [required] must have a value. Every other target is optional.')
    if (source) console.log(`A page is where the value prints in ${source.path}.`)
    const printed: OptionSets = new Map()
    for (const target of detailed)
      for (const line of targetLines(
        target,
        targetPages(target, source),
        printed,
        undefined,
        listRowPages(target, source),
      ))
        console.log(line)
    if (seen.length > 0) {
      console.log(
        `In short form (${seen.length}): the optional targets that no answer opened. The listing without --data has each one in full, and so does --full.`,
      )
      for (const target of seen) console.log(headLine(target, targetPages(target, source), [target.label ?? '']))
    }
  }
  if (batch.fitWarnings.length > 0) {
    console.log('')
    console.log(
      kleur.yellow(
        'Fit warnings (the data is valid, but render refuses each value: it is too long for its box even at the minimum size; put what fits in the box, and the rest where the field description says):',
      ),
    )
    for (const line of formatRenderProblems(
      batch.fitWarnings.map((warning) => ({ field: warning.path, message: warning.message })),
    ))
      console.log(`  - ${line}`)
  }
  if (result.rules.length > 0) {
    console.log('')
    console.log('Rules not met yet (they say what else the form needs):')
    for (const rule of result.rules) console.log(`  - ${rule.path}: ${rule.message}`)
  }
  if (batch.rules.warnings.length > 0) {
    console.log('')
    printRuleWarnings(
      batch.rules.warnings.map((rule) => ({ ruleId: rule.ruleId, message: rule.message ?? 'Rule failed' })),
      (line) => console.log(line),
    )
  }
  if (batch.waiting.on.length > 0) {
    console.log('')
    console.log(waitingLine(batch))
  }
  console.log('')
  const renderCommand = `asterdoc render ${formTarget}${roles} --data ${dataArg} --out filled.pdf`
  if (batch.complete) {
    if (result.notChecked.length > 0) {
      printRulesNotChecked(result.notChecked, (line) => console.log(line))
      console.log('')
    }
    if (batch.rules.warnings.length > 0)
      console.log('Correct each value under Warnings, or keep it and name it in your report.')
    console.log(`Render: ${renderCommand}`)
    return
  }
  console.log(`Next: add the values to ${dataArg} and run: asterdoc data next ${formTarget}${roles} --data ${dataArg}`)
  if (dataTarget !== undefined && result.problems.length === 0 && batch.fitWarnings.length === 0) {
    console.log(
      `With no fact for what is still open, render a draft and name each open item in your report: ${renderCommand} --draft`,
    )
  }
}

/**
 * Create the 'next' command: the targets a form has open now, described for a
 * filler that supplies them in one batch.
 */
export function createNextCommand(): Command {
  const next = new Command('next')

  next
    .argument('<form-file>', 'Form artifact file (JSON/YAML)')
    .description('Show the fields open now, with how to fill each, for a batch fill')
    .option('--data <data>', 'Data filled so far: file path, "-" for stdin, or inline JSON')
    .option('--json', 'Output machine-readable JSON')
    .option(...FILL_ROLES_OPTION)
    .option(...GIVEN_ROLES_OPTION)
    .allowExcessArguments(false)
    .option(
      '--layer <key>',
      "PDF layer whose page numbers, box sizes and fit to show (defaults to the form's only PDF layer, or its default layer)",
    )
    .option('--full', 'With --data: describe every open target in full, not the optional ones in short form')
    .action(async (formTarget: string, options: NextOptions) => {
      try {
        if (!formTarget || formTarget === '-') throw new Error('Form file path required. Use stdin only for --data.')
        const resolvedFormTarget = await resolveArtifactTarget(formTarget)
        const { raw, baseDir } = await readTextInput(resolvedFormTarget)
        const { artifact } = loadValidatedArtifact(raw)
        if (!isForm(artifact)) throw new Error(`Expected form artifact, but received kind "${artifact.kind}".`)
        const form = artifact as Form
        const fillFor = formFillRoles(form, options.as, options.given)
        const rolesNote = fillRolesNote(form, options.as, options.given)
        if (rolesNote) console.error(kleur.yellow(rolesNote))
        const payload = options.data === undefined ? {} : toFormPayload((await parseDataInput(options.data)).data)
        const source = await pageSource(form, baseDir, options.layer)
        const result = {
          ...nextBatch(await loadFormFile(form, baseDir), payload, source?.layer ?? options.layer, fillFor),
          notChecked: rulesNotChecked(form, fillFor?.context.as, fillFor?.context.given),
        }

        if (options.json) {
          const output = {
            form: form.name,
            complete: result.batch?.complete ?? false,
            problems: result.problems,
            rules: result.rules,
            ...(result.batch && {
              summary: result.batch.summary,
              open: result.batch.open.map((target) => {
                const pages = targetPages(target, source)
                const rowPages = listRowPages(target, source)
                return { ...target, ...ownerOf(form, target), ...(pages && { pages }), ...(rowPages && { rowPages }) }
              }),
              waiting: result.batch.waiting,
              warnings: result.batch.rules.warnings,
              fitWarnings: result.batch.fitWarnings,
            }),
            ...(result.notChecked.length > 0 && { rulesNotChecked: result.notChecked }),
            ...(source && { pagesFrom: { layer: source.layer, path: source.path } }),
          }
          console.log(JSON.stringify(output, null, 2))
        } else {
          printText({
            formName: form.name,
            formTarget,
            dataTarget: options.data,
            full: options.full === true,
            result,
            source,
            roles: fillRolesFlag(options.as, options.given),
          })
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        console.error(kleur.red(`Error: ${message}`))
        process.exitCode = 1
      }
    })

  return next
}
