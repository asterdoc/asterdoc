import type { FormExtraction, FormField } from '@asterdoc/core'

import type { FilledPayload } from './validate-data.js'

/** One value the PDF holds that is not the value the data gives. */
export interface ReadBackDifference {
  path: string
  given: unknown
  read: unknown
}

/** A filled PDF compared with the data it was rendered from. */
export interface ReadBack {
  /** Values the data gives that the PDF holds, read back equal */
  equal: number
  /** Values the PDF holds that are not what the data gives */
  differ: ReadBackDifference[]
  /** Paths the data gives a value for whose boxes are empty */
  notPrinted: string[]
  /** Paths whose boxes hold text that cannot be read as a value, each with the reason */
  unreadable: Array<{ path: string; reason: string }>
  /** Paths the data gives a value for that print in a form that does not read back as one value, each with the text its boxes hold */
  notCompared: Array<{ path: string; holds: string[] }>
}

function segmentsOf(path: string): string[] {
  return path
    .replace(/\[(\d+)\]/g, '.$1')
    .split('.')
    .filter((segment) => segment !== '')
}

function valueAt(payload: { fields?: unknown; parties?: unknown }, path: string): unknown {
  const segments = segmentsOf(path)
  const inParties = segments[0] === 'parties' && segments.length > 1
  let current: unknown = inParties ? payload.parties : payload.fields
  for (const segment of inParties ? segments.slice(1) : segments) {
    if (current === null || typeof current !== 'object') return undefined
    current = (current as Record<string, unknown>)[segment]
  }
  return current
}

function fieldAt(fields: Record<string, FormField> | undefined, path: string): FormField | undefined {
  const [root, ...rest] = segmentsOf(path)
  let field = root === undefined || root === 'parties' ? undefined : fields?.[root]
  for (const segment of rest) {
    if (field?.type === 'list' && /^\d+$/.test(segment)) field = field.item
    else if (field?.type === 'fieldset') field = field.fields[segment]
    else return undefined
  }
  return field
}

function sameMembers(given: unknown, read: unknown, lossy: boolean): boolean {
  if (!Array.isArray(given) || !Array.isArray(read) || given.length !== read.length) return same(given, read, lossy)
  const left = [...read]
  return given.every((item) => {
    const index = left.findIndex((other) => same(item, other, lossy))
    if (index === -1) return false
    left.splice(index, 1)
    return true
  })
}

function isGiven(value: unknown): boolean {
  if (value === undefined || value === null || value === '' || value === false) return false
  return !(Array.isArray(value) && value.length === 0)
}

function matchesInitial(given: unknown, read: unknown): boolean {
  if (typeof given !== 'string' || typeof read !== 'string' || read.length === 0) return false
  return given.slice(0, read.length).toLocaleLowerCase() === read.toLocaleLowerCase()
}

function same(given: unknown, read: unknown, lossy: boolean): boolean {
  if (typeof given === 'string' && typeof read === 'string')
    return lossy ? given.toLocaleLowerCase() === read.toLocaleLowerCase() : given === read
  if (Array.isArray(given) && Array.isArray(read))
    return given.length === read.length && given.every((item, index) => same(item, read[index], lossy))
  if (given !== null && read !== null && typeof given === 'object' && typeof read === 'object') {
    const left = given as Record<string, unknown>
    const right = read as Record<string, unknown>
    return Object.keys(right).every((key) => same(left[key], right[key], lossy))
  }
  return given === read
}

function printsNationalDigits(given: unknown, entry: FormExtraction['report']['entries'][number]): boolean {
  if (entry.status !== 'from_artifact' || entry.lossy !== true) return false
  const number = given !== null && typeof given === 'object' ? (given as { number?: unknown }).number : undefined
  if (typeof number !== 'string') return false
  return entry.sources.every((source) => {
    const digits = String(source.value ?? '').replace(/\D/g, '')
    return digits !== '' && number.endsWith(digits)
  })
}

/** Options for comparing a read-back extraction against rendered data. */
export interface ReadBackOptions {
  /** True when rendering onto an existing base PDF so pre-existing unparseable boxes not in `data` do not fail `--check`. */
  hasBase?: boolean
}

/**
 * Compare what a filled PDF holds with the data it was rendered from, one
 * binding target at a time. A value the form computes or defaults is not in
 * the data, so it is not compared. A value extraction completes from the
 * artifact is compared when a box holds part of it, such as a phone's
 * national number, and passed over when no box prints it, such as a party id. A
 * phone number of another plan than the layer's `phone.region` is not compared
 * when the box holds its national digits. A `false` the data gives prints as an empty
 * box, so an empty box for it is not a fault. A multiselect value is compared as a
 * set of choices, in any order; a list and any other array keep their order.
 */
export function readBack(
  extraction: FormExtraction,
  data: FilledPayload,
  fields: Record<string, FormField> | undefined,
  options?: ReadBackOptions,
): ReadBack {
  const result: ReadBack = { equal: 0, differ: [], notPrinted: [], unreadable: [], notCompared: [] }
  for (const entry of extraction.report.entries) {
    const given = valueAt(data, entry.path)
    const holds = entry.sources.flatMap((source) => (source.value === undefined ? [] : [source.value]))
    if (entry.status === 'from_artifact' && holds.length === 0) continue
    if (entry.status === 'unparseable') {
      if (options?.hasBase && !isGiven(given)) continue
      result.unreadable.push({
        path: entry.path,
        reason: entry.reason ?? 'The box holds text that is not a value of this field.',
      })
    } else if (entry.status === 'recovered' || entry.status === 'from_artifact') {
      if (given === undefined || given === null) continue
      const read = valueAt(extraction.data, entry.path)
      const matched =
        entry.projection === 'initial'
          ? matchesInitial(given, read)
          : (fieldAt(fields, entry.path)?.type === 'multiselect' ? sameMembers : same)(
              given,
              read,
              entry.lossy === true,
            )
      if (matched) result.equal += 1
      else if (fieldAt(fields, entry.path)?.type === 'phone' && printsNationalDigits(given, entry))
        result.notCompared.push({ path: entry.path, holds })
      else result.differ.push({ path: entry.path, given, read })
    } else if (isGiven(given)) {
      if (entry.status === 'empty') result.notPrinted.push(entry.path)
      else result.notCompared.push({ path: entry.path, holds })
    }
  }
  return result
}

function count(total: number, one: string, many: string): string {
  return `${total} ${total === 1 ? one : many}`
}

/** True when the PDF holds every value the data gives that can be compared. */
export function readBackPasses(result: ReadBack): boolean {
  return result.differ.length === 0 && result.notPrinted.length === 0 && result.unreadable.length === 0
}

/** The lines a filler reads: the verdict first, then each fault, then what was not compared. */
export function readBackLines(file: string, result: ReadBack): string[] {
  const faults = [
    ...(result.differ.length > 0 ? [count(result.differ.length, 'differs', 'differ')] : []),
    ...(result.notPrinted.length > 0 ? [count(result.notPrinted.length, 'did not print', 'did not print')] : []),
    ...(result.unreadable.length > 0 ? [count(result.unreadable.length, 'cannot be read', 'cannot be read')] : []),
  ]
  const lines = [
    `Read back from ${file}: ${count(result.equal, 'value equals', 'values equal')} the data${faults.length > 0 ? `, ${faults.join(', ')}` : ''}.`,
  ]
  if (result.differ.length > 0) {
    lines.push('  Differ (the data has one value, the PDF holds another):')
    for (const item of result.differ)
      lines.push(`    - ${item.path}: data ${JSON.stringify(item.given)}, PDF ${JSON.stringify(item.read)}`)
  }
  if (result.notPrinted.length > 0) {
    lines.push('  Did not print (the data has a value, the box is empty):')
    for (const path of result.notPrinted) lines.push(`    - ${path}`)
  }
  if (result.unreadable.length > 0) {
    lines.push('  Cannot be read (the box holds text that is not a value of the field):')
    for (const item of result.unreadable) lines.push(`    - ${item.path}: ${item.reason}`)
  }
  if (result.notCompared.length > 0) {
    lines.push(
      `  Not compared (${result.notCompared.length}): ${result.notCompared.length === 1 ? 'it prints' : 'each one prints'} in a form that does not read back as one value. This is not a fault.`,
    )
    for (const item of result.notCompared)
      lines.push(
        `    - ${item.path}: ${item.holds.length === 0 ? 'the box is empty' : `the PDF holds ${item.holds.map((text) => JSON.stringify(text)).join(' and ')}`}`,
      )
  }
  if (readBackPasses(result) && result.equal > 0) {
    lines.push(
      `${result.equal === 1 ? 'The value' : `All ${result.equal} values`}${result.notCompared.length === 0 ? '' : ' that can be compared'} ${result.equal === 1 ? 'matches' : 'match'} the data: the PDF needs no second check${result.notCompared.length === 0 ? '' : ' of what was compared. Read what each box under "Not compared" holds, in the lines above'}. This does not check that the answers are right.`,
    )
  }
  return lines
}
