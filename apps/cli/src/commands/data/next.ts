import { createHash } from 'node:crypto'
import { readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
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
  type FillBatchWaitingTarget,
  type FillBox,
  type Form,
  type FormField,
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
  fieldDescriptionText,
  fieldText,
  FILL_ROLES_OPTION,
  FIT_WARNING_GUIDANCE,
  GIVEN_ROLES_OPTION,
  fillRolesNote,
  formFillRoles,
  fillRolesFlag,
  formatRenderProblem,
  printRuleWarnings,
  printRulesNotChecked,
} from '../../utils/validate-data.js'

interface NextOptions {
  data?: string
  json?: boolean
  layer?: string
  full?: boolean
  print?: boolean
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
  return { layer: key, path: layer.path, byPath: await pdfBindingPages({ template, bindings, defs: form.defs }) }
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
          .filter((field) => field.type !== 'fieldset')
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
  const room = `room for about ${count(capacity.charactersReadable, 'character', 'characters')}`
  const smaller =
    capacity.charactersAtMinimum > capacity.charactersReadable
      ? `, at most ${capacity.charactersAtMinimum} in very small type (${points(capacity.minimumSize)} pt)`
      : ''
  const most = capacity.maxLength === undefined ? '' : `, never more than ${capacity.maxLength} (the box's MaxLen)`
  return `${room}${smaller}${most}`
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

type PrintedTexts = Map<string, string>

function optionText(option: NonNullable<FillBatchTarget['options']>[number]): string {
  const value = JSON.stringify(option.value)
  return option.label === undefined || option.label.toLowerCase() === String(option.value).toLowerCase()
    ? value
    : `${value} = ${option.label}`
}

function optionLines(target: FillBatchTarget, printed: PrintedTexts): string[] {
  if (target.options === undefined) return []
  const options = target.options.map(optionText)
  const line = options.join('; ')
  if (line.length > OPTIONS_REPEAT_LIMIT) {
    const first = printed.get(line)
    if (first !== undefined && first !== target.key) return [`      options: the same as ${first}`]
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

function rowLines(target: FillBatchTarget, printed: PrintedTexts, rowPages: RowPages[] | undefined): string[] {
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
        field.type === 'fieldset' ? undefined : boxesText(target.boxes ?? [], target.key, field.key),
      ).map((line) => `${ROW_INDENT}${line}`),
    ),
  ]
}

const REPEATED_DETAILS = new Set(['shape', 'input'])

function onceText(label: string, text: string, key: string, printed: PrintedTexts): string {
  if (!REPEATED_DETAILS.has(label) || text.length <= OPTIONS_REPEAT_LIMIT) return text
  const known = `${label}: ${text}`
  const first = printed.get(known)
  if (first !== undefined && first !== key) return `the same as ${first}`
  printed.set(known, key)
  return text
}

function ownerText(target: FillBatchTarget): string | undefined {
  return target.filledBy?.join(' or ')
}

function targetLines(
  target: FillBatchTarget,
  pages: number[] | undefined,
  printed: PrintedTexts,
  pageNote?: string,
  rowPages?: RowPages[],
  box = target.rows === undefined ? boxesText(target.boxes ?? [], targetRoot(target)) : undefined,
  commonOwner?: string,
): string[] {
  const owner = ownerText(target)
  const details: Array<[string, string | undefined]> = [
    ['shape', target.shape],
    [
      'prints',
      target.prints === undefined
        ? undefined
        : `${target.prints.join(', ')} (the form prints these: give the ones the facts have${target.type === 'any' ? ' and this kind of party uses' : ''})`,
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
    [
      'filled by',
      owner === commonOwner ? undefined : (owner ?? (commonOwner === undefined ? undefined : 'no one role')),
    ],
  ]
  return [
    headLine(target, pages, [target.label ?? '', target.description ?? ''], pageNote),
    ...optionLines(target, printed),
    ...details.flatMap(([label, text]) =>
      text === undefined ? [] : [`      ${label}: ${onceText(label, text, target.key, printed)}`],
    ),
    ...rowLines(target, printed, rowPages),
  ]
}

function count(total: number, one: string, many: string): string {
  return `${total} ${total === 1 ? one : many}`
}

function toCheck(batch: FillBatch): string {
  return [
    ...(batch.rules.warnings.length > 0 ? [count(batch.rules.warnings.length, 'warning', 'warnings')] : []),
    ...(batch.underNo.length > 0 ? [count(batch.underNo.length, 'value under a "no"', 'values under a "no"')] : []),
  ].join(' and ')
}

function statusLine(result: NextResult, batch: FillBatch, roles: readonly string[]): string {
  const check = toCheck(batch)
  if (batch.complete) {
    if (batch.open.length === 0) {
      if (check !== '') return kleur.yellow(`Complete: no target is open, but first check ${check}.`)
      const skipped = result.notChecked.length
      return kleur.green(
        skipped === 0
          ? 'Complete: no target is open and every rule passes.'
          : `Complete: no target is open and every rule checked passes. ${count(skipped, 'rule was', 'rules were')} not checked.`,
      )
    }
    const ready = check === '' ? 'Ready to render' : `Ready to render, but first check ${check}`
    const open = `${ready}, with ${count(batch.open.length, 'optional target', 'optional targets')} still open`
    return roles.length > 0
      ? `${open}: first fill each one that belongs to a person you fill for and that you have a fact for.`
      : `${open}: fill each one you have a fact for first.`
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
  return `Not ready to render: ${reasons.join(', ')}.${check === '' ? '' : ` Also check ${check}.`}`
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

const LISTING_LIMIT = 28_000

function bytes(lines: readonly string[]): number {
  return lines.reduce((total, line) => total + Buffer.byteLength(line) + 1, 0)
}

function formRoles(form: Form): string[] {
  const ownership = formOwnership(form)
  if (ownership === undefined) return []
  const roles = new Set<string>()
  const add = (owners: readonly string[] | null | undefined): void => owners?.forEach((role) => roles.add(role))
  const visit = (field: FormField, key: string): void => {
    add(ownership.fieldOwners(key))
    if (field.type === 'fieldset')
      for (const [name, child] of Object.entries(field.fields)) visit(child, `${key}.${name}`)
  }
  for (const key of Object.keys(form.parties ?? {})) add(ownership.partyOwners(key))
  for (const key of Object.keys(form.annexes ?? {})) add(ownership.annexOwners(key))
  for (const [key, field] of Object.entries(form.fields ?? {})) visit(field, key)
  return Object.keys(form.parties ?? {}).filter((role) => roles.has(role))
}

function ownerHeld(targets: readonly FillBatchTarget[]): string | undefined {
  const totals = new Map<string, number>()
  for (const target of targets) {
    const owner = ownerText(target)
    if (owner !== undefined) totals.set(owner, (totals.get(owner) ?? 0) + 1)
  }
  const [owner, total] = [...totals].sort((left, right) => right[1] - left[1])[0] ?? []
  return total !== undefined && total > 2 ? owner : undefined
}

function opensText(opens: FillBatchWaitingTarget['opens']): string {
  const parties = opens.parties ?? []
  const causes = [
    ...(parties.length > 0
      ? [`the data has ${parties.length === 1 ? 'the party' : 'a party of'} ${parties.join(' or ')}`]
      : []),
    ...(opens.when ?? []),
  ]
  const defs = Object.entries(opens.defs ?? {}).map(([name, expression]) => `${name} is ${expression}`)
  const outside = opens.outside ?? []
  const elsewhere =
    outside.length === 0
      ? ''
      : `. ${outside.join(', ')} ${outside.length === 1 ? 'is an answer' : 'are answers'} of another person's part, which this fill does not complete: ${outside.length === 1 ? 'it does' : 'they do'} not hold these back`
  return `Opens when ${causes.join(', and ') || 'the answers above it are given'}${defs.length > 0 ? ` (${defs.join('; ')})` : ''}${elsewhere}:`
}

interface PrintInput {
  form: Form
  formTarget: string
  dataTarget: string | undefined
  full: boolean
  result: NextResult
  source: PageSource | undefined
  roles: string
}

interface ListedTarget {
  heading?: string
  lines: string[]
}

interface Listing {
  title: string[]
  targets: ListedTarget[]
}

function openListing({ dataTarget, full, source }: PrintInput, batch: FillBatch, ownerInTitle: boolean): Listing {
  const first = dataTarget === undefined || full
  const seen = first ? [] : batch.open.filter((target) => !target.required && target.conditional !== true)
  const detailed = batch.open.filter((target) => !seen.includes(target))
  const waiting = first ? batch.waiting.targets : []
  const owner = ownerInTitle ? ownerHeld([...detailed, ...waiting]) : undefined
  const printed: PrintedTexts = new Map()
  const described = (target: FillBatchTarget): string[] =>
    targetLines(target, targetPages(target, source), printed, undefined, listRowPages(target, source), undefined, owner)
  const groups = new Map<string, FillBatchWaitingTarget[]>()
  for (const target of waiting) {
    const opens = opensText(target.opens)
    groups.set(opens, [...(groups.get(opens) ?? []), target])
  }
  const targets: ListedTarget[] = detailed.map((target) => ({ lines: described(target) }))
  if (groups.size > 0)
    targets.push({
      lines: [
        '',
        `Not open yet (${waiting.length}): each group says what opens it. When the values of your batch open a group, give its values in the same batch. Give none of them when your values do not open it.`,
      ],
    })
  for (const [opens, members] of groups)
    targets.push(...members.map((target) => ({ heading: opens, lines: described(target) })))
  if (seen.length > 0) {
    const lines = seen.map((target) => {
      const holder = ownerText(target)
      const other = owner === undefined || holder === owner ? '' : ` (filled by: ${holder ?? 'no one role'})`
      return `${headLine(target, targetPages(target, source), [target.label ?? ''])}${other}`
    })
    const heading = `In short form (${seen.length}): the optional targets that no answer opened. The listing without --data has each one in full, and so does --full.`
    targets.push(...lines.map((line) => ({ heading, lines: [line] })))
  }
  return {
    title: [
      'A target marked [required] must have a value. Every other target is optional.',
      ...(source ? [`A page is where the value prints in ${source.path}.`] : []),
      ...(owner === undefined ? [] : [`A target with no "filled by:" line is filled by ${owner}.`]),
    ],
    targets,
  }
}

const LISTING_HEADER = 'A part of the listing of asterdoc data next.'

function listedLines(targets: readonly ListedTarget[]): string[] {
  return targets.flatMap(({ heading, lines }, index) =>
    heading === undefined || heading === targets[index - 1]?.heading ? lines : [heading, ...lines],
  )
}

function filesOf({ title, targets }: Listing): string[][] {
  const files: ListedTarget[][] = []
  for (const target of targets) {
    const last = files.at(-1)
    const fits = last && bytes([LISTING_HEADER, ...title, ...listedLines([...last, target])]) <= LISTING_LIMIT
    if (fits) last.push(target)
    else files.push([target])
  }
  return files.map((group) => [LISTING_HEADER, ...title, ...listedLines(group)])
}

function listingName({ form, dataTarget, roles }: PrintInput): string {
  if (dataTarget === undefined && roles === '') return form.name
  const inline = dataTarget === '-' || dataTarget?.trimStart().startsWith('{') === true
  const data = dataTarget === undefined ? [] : [inline ? 'data' : path.parse(dataTarget).name]
  const target = dataTarget === undefined || inline ? (dataTarget === undefined ? '' : '-') : path.resolve(dataTarget)
  const parts = [...roles.split(/[^\w]+/).filter((part) => part !== '' && part !== 'as' && part !== 'given'), ...data]
  const id = createHash('sha256').update(`${roles}\n${target}`).digest('hex').slice(0, 8)
  return [form.name, ...parts.map((part) => part.replace(/[^\w-]+/g, '-').slice(0, 40)), id].join('.')
}

async function writtenListings(name: string): Promise<string[]> {
  const names = (await readdir('.')).filter(
    (entry) => entry.startsWith(`${name}.fields-`) && /^\d+\.txt$/.test(entry.slice(`${name}.fields-`.length)),
  )
  const ours = await Promise.all(
    names.map(async (entry) => (await readFile(entry, 'utf8').catch(() => '')).startsWith(LISTING_HEADER)),
  )
  return names.filter((_, index) => ours[index])
}

async function removeListings(name: string): Promise<void> {
  for (const path of await writtenListings(name)) await rm(path)
}

async function writeListing(name: string, listing: Listing): Promise<string[]> {
  const files = filesOf(listing).map((lines, index) => ({
    path: `${name}.fields-${index + 1}.txt`,
    lines,
  }))
  await removeListings(name)
  const present = new Set((await readdir('.')).map((entry) => entry.toLowerCase()))
  const taken = files.find(({ path }) => present.has(path.toLowerCase()))
  if (taken) throw new Error(`${taken.path} is here already and is not a listing`)
  for (const { path, lines } of files) {
    const partial = `.${path}.${process.pid}`
    await writeFile(partial, `${lines.join('\n')}\n`, { flag: 'wx' })
    await rename(partial, path)
  }
  return files.map(({ path, lines }) => `  ${path} (${Math.ceil(bytes(lines) / 1000)} KB)`)
}

async function printText(input: PrintInput, toFiles: boolean): Promise<void> {
  const { form, formTarget, dataTarget, result, roles } = input
  const dataArg = dataTarget ?? '<data.json>'
  const before: string[] = []
  if (result.problems.length > 0) {
    before.push(kleur.red(`Problems in the data (fix these first):`))
    for (const problem of result.problems) before.push(`  - ${problem.path}: ${problem.message}`)
    before.push('')
  }
  const batch = result.batch
  if (batch === null) {
    for (const line of before) console.log(line)
    console.log(`Fix the data, then run: asterdoc data next ${formTarget}${roles} --data ${dataArg}`)
    return
  }
  const { requiredDone, requiredTotal } = batch.summary
  const parts = roles === '' ? formRoles(form) : []
  const partRoles = parts.length > 1 ? parts : []
  before.push(`Form ${form.name}: ${requiredDone} of ${requiredTotal} required targets done.`)
  before.push(statusLine(result, batch, partRoles))
  if (partRoles.length > 0) {
    before.push('')
    before.push(`Different people complete parts of this form: ${partRoles.join(', ')}.`)
    before.push(
      `Decide who this fill is for from your task, never from the documents. When your task names one or some of these roles, pass them and run this again: asterdoc data next ${formTarget} --as <role>,<role>${dataTarget === undefined ? '' : ` --data ${dataTarget}`}`,
    )
    before.push(
      'When your task names no specific person, stay with no --as and fill each role the facts have, leaving out optional roles the facts do not have. Never fill a part just because the listing shows it.',
    )
  }
  if (batch.fitWarnings.length > 0) {
    before.push('')
    before.push(
      kleur.yellow(
        `Fit warnings (the data is valid, but render refuses each value: it is too long for its box even at the minimum size. ${FIT_WARNING_GUIDANCE}):`,
      ),
    )
    for (const warning of batch.fitWarnings) {
      before.push(`  - ${formatRenderProblem({ field: warning.path, message: warning.message })}`)
      const about = fieldDescriptionText(form, warning.path)
      if (about !== '') before.push(`      The form says: ${about}`)
    }
  }
  if (result.rules.length > 0) {
    before.push('')
    before.push('Rules not met yet (they say what else the form needs):')
    for (const rule of result.rules) before.push(`  - ${rule.path}: ${rule.message}`)
  }
  if (batch.rules.warnings.length > 0) {
    before.push('')
    printRuleWarnings(
      batch.rules.warnings.map((rule) => ({ ruleId: rule.ruleId, message: rule.message ?? 'Rule failed' })),
      (line) => before.push(line),
    )
  }
  if (batch.underNo.length > 0) {
    before.push('')
    before.push(
      kleur.yellow(
        'Values under a "no" (check each one: the form always asks for it after another answer, and may also take it after a "no". Keep it when its description takes it or does not say; take it out when the description is only for the other answer):',
      ),
    )
    for (const problem of batch.underNo) {
      before.push(`  - ${problem.path}: ${problem.message}`)
      const about = fieldText(form, problem.path)
      if (about !== '') before.push(`      The form says: ${about}`)
    }
  }
  if (batch.underNoNotChecked) {
    before.push('')
    before.push(
      kleur.yellow(
        'Not checked for a "no" that leaves them out, because the check takes too much work (compare each value with the answers its question depends on):',
      ),
    )
    for (const path of batch.underNoNotChecked) before.push(`  - ${path}`)
  }
  const listing = batch.open.length > 0 ? openListing(input, batch, partRoles.length === 0) : undefined
  if (listing) {
    before.push('')
    before.push(
      partRoles.length > 0
        ? `Open now (${batch.open.length}): fill each one that belongs to a person you fill for and that you have a fact for, in one batch.`
        : `Open now (${batch.open.length}): fill every one you have a fact for, in one batch.`,
    )
  }
  const after: string[] = []
  if (batch.waiting.on.length > 0) {
    after.push('')
    after.push(waitingLine(batch))
  }
  after.push('')
  const renderCommand = `asterdoc render ${formTarget}${roles} --data ${dataArg} --out filled.pdf`
  if (batch.complete) {
    if (result.notChecked.length > 0) {
      printRulesNotChecked(result.notChecked, (line) => after.push(line))
      after.push('')
    }
    if (batch.rules.warnings.length > 0)
      after.push('Correct each value under Warnings, or keep it and name it in your report.')
    if (batch.underNo.length > 0)
      after.push('Check each value under a "no" against its description, and name each one you keep in your report.')
    after.push(`Render: ${renderCommand}`)
  } else {
    after.push(`Next: add the values to ${dataArg} and run: asterdoc data next ${formTarget}${roles} --data ${dataArg}`)
    if (dataTarget !== undefined && result.problems.length === 0 && batch.fitWarnings.length === 0) {
      if (batch.rules.warnings.length > 0)
        after.push(
          'Check every item under Warnings before rendering a draft: a warning often points to an incomplete or wrong entry.',
        )
      after.push(
        `With no fact for what is still open, render a draft and name each open item in your report: ${renderCommand} --draft`,
      )
    }
  }
  const inline = listing ? [...listing.title, ...listedLines(listing.targets)] : []
  const lines = [...before, ...inline, ...after]
  const written =
    listing && toFiles && bytes(lines) > LISTING_LIMIT
      ? await writeListing(listingName(input), listing).catch((error: unknown) => {
          console.error(
            kleur.yellow(
              `The listing could not be written to a file here (${error instanceof Error ? error.message : String(error)}), so it is printed.`,
            ),
          )
          return undefined
        })
      : undefined
  if (written === undefined && toFiles) await removeListings(listingName(input)).catch(() => undefined)
  const listed =
    written === undefined
      ? inline
      : [
          `The listing is long, so it is in ${count(written.length, 'file', 'files')} in this folder. Read each one whole, with one call for each file, before you write a value:`,
          ...written,
        ]
  for (const line of [...before, ...listed, ...after]) console.log(line)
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
    .option(
      '--print',
      'Print a long listing. Without it, a listing over 28 KB that does not go to a terminal is written to files in the current folder',
    )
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
              underNo: result.batch.underNo,
              ...(result.batch.underNoNotChecked && { underNoNotChecked: result.batch.underNoNotChecked }),
              fitWarnings: result.batch.fitWarnings,
            }),
            ...(result.notChecked.length > 0 && { rulesNotChecked: result.notChecked }),
            ...(source && { pagesFrom: { layer: source.layer, path: source.path } }),
          }
          console.log(JSON.stringify(output, null, 2))
        } else {
          await printText(
            {
              form,
              formTarget,
              dataTarget: options.data,
              full: options.full === true,
              result,
              source,
              roles: fillRolesFlag(options.as, options.given),
            },
            options.print !== true && process.stdout.isTTY !== true,
          )
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        console.error(kleur.red(`Error: ${message}`))
        process.exitCode = 1
      }
    })

  return next
}
