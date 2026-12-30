/**
 * Names a PDF layer prints from members a party or a field value does not give.
 *
 * A person carries `name`, and optionally `firstName`, `middleName` and
 * `lastName`. An organization carries `name`, and optionally `legalName`. A
 * PDF layer that binds its boxes to some of these members prints no name for
 * a party, or a `person` or `organization` field value, that gives none of
 * the bound ones. This module finds those parties and values.
 */

import type { Form } from '@asterdoc/types'
import {
  fieldDefinition,
  parseBindings,
  printedDefPaths,
  resolveLayerBindings,
  type LayerBindingsSpec,
} from '@asterdoc/render'
import type { FillBatchProblem, FillState, UnprintedFieldName, UnprintedPartyName } from './types'

const NAME_MEMBERS = new Set(['name', 'firstName', 'middleName', 'lastName', 'legalName'])

interface PrintedMember {
  layer: string
  role: string
  index: number | undefined
  member: string
  computed: boolean
}

const printedByForm = new WeakMap<Form, PrintedMember[]>()

function printedMemberOf(layer: string, path: string, computed: boolean): PrintedMember | undefined {
  const segments = path.replace(/\[(\d+)\]/g, '.$1').split('.')
  if (segments[0] !== 'parties' || segments[1] === undefined) return undefined
  const indexed = segments[2] !== undefined && /^\d+$/.test(segments[2])
  const member = indexed ? segments[3] : segments[2]
  if (member === undefined) return undefined
  return { layer, role: segments[1], index: indexed ? Number(segments[2]) : undefined, member, computed }
}

function layerMembers(form: Form, layers: Record<string, LayerBindingsSpec>, key: string): PrintedMember[] {
  try {
    const bindings = resolveLayerBindings(layers, layers[key]!)
    if (!bindings) return []
    return parseBindings(bindings).flatMap(({ parts }) =>
      parts.flatMap(({ path }) => {
        const computed = path.startsWith('defs.')
        const paths = computed ? printedDefPaths(form.defs, path.slice('defs.'.length)) : [path]
        return paths.flatMap((printed) => printedMemberOf(key, printed, computed) ?? [])
      }),
    )
  } catch {
    return []
  }
}

/**
 * Every party member a PDF layer of the form prints, one entry per layer, role
 * and member, and one more when a computed value prints it too.
 */
function printedMembers(form: Form): PrintedMember[] {
  const known = printedByForm.get(form)
  if (known) return known
  const layers = (form.layers ?? {}) as Record<string, LayerBindingsSpec>
  const seen = new Set<string>()
  const found = Object.keys(layers)
    .flatMap((key) => layerMembers(form, layers, key))
    .filter((entry) => {
      const id = `${entry.layer}\u0000${entry.role}\u0000${entry.index ?? ''}\u0000${entry.member}\u0000${entry.computed}`
      if (seen.has(id)) return false
      seen.add(id)
      return true
    })
  printedByForm.set(form, found)
  return found
}

/**
 * The members of a party role that a PDF layer of the form prints, directly or
 * through a computed value, in the order the layers bind them. Empty when no
 * PDF layer prints the role.
 */
export function printedPartyMembers(form: Form, role: string): string[] {
  return [
    ...new Set(
      printedMembers(form)
        .filter((entry) => entry.role === role)
        .map((entry) => entry.member),
    ),
  ]
}

function given(party: unknown, member: string): boolean {
  if (party === null || typeof party !== 'object') return false
  const value = (party as Record<string, unknown>)[member]
  return typeof value === 'string' ? value.trim() !== '' : value !== null && value !== undefined
}

/**
 * The parties whose name does not print on a PDF layer: the layer prints the
 * name from members of the party, and the party gives none of those members. A
 * member that prints only through a computed value does not count.
 */
export function unprintedPartyNames(form: Form, parties: Record<string, unknown>): UnprintedPartyName[] {
  const printed = printedMembers(form).filter((entry) => !entry.computed && NAME_MEMBERS.has(entry.member))
  if (printed.length === 0) return []
  const found: UnprintedPartyName[] = []
  for (const [role, value] of Object.entries(parties)) {
    if (value === null || value === undefined) continue
    const list: unknown[] = Array.isArray(value) ? value : [value]
    const ofRole = printed.filter((entry) => entry.role === role)
    for (const layer of new Set(ofRole.map((entry) => entry.layer))) {
      list.forEach((party, index) => {
        const members = ofRole
          .filter(
            (entry) => entry.layer === layer && (entry.index === undefined ? list.length === 1 : entry.index === index),
          )
          .map((entry) => entry.member)
        if (members.length === 0 || members.some((member) => given(party, member))) return
        found.push({ role, index, listed: Array.isArray(value), layer, members })
      })
    }
  }
  return found
}

interface PrintedFieldMember {
  layer: string
  segments: string[]
  member: string
}

const printedFieldsByForm = new WeakMap<Form, PrintedFieldMember[]>()

function dataSegments(path: string): string[] {
  return path.replace(/\[(\d+)\]/g, '.$1').split('.')
}

function printedFieldMembers(form: Form): PrintedFieldMember[] {
  const known = printedFieldsByForm.get(form)
  if (known) return known
  const layers = (form.layers ?? {}) as Record<string, LayerBindingsSpec>
  const found: PrintedFieldMember[] = []
  for (const layer of Object.keys(layers)) {
    let bindings
    try {
      bindings = resolveLayerBindings(layers, layers[layer]!)
      if (!bindings) continue
      for (const { parts } of parseBindings(bindings)) {
        for (const part of parts) {
          const segments = dataSegments(part.path)
          const member = segments.pop()
          if (
            member === undefined ||
            !NAME_MEMBERS.has(member) ||
            segments.length === 0 ||
            ['parties', 'annexes', 'defs'].includes(segments[0]!)
          )
            continue
          const type = fieldDefinition(form, segments.join('.'))?.type
          if (type === 'person' || type === 'organization') found.push({ layer, segments, member })
        }
      }
    } catch {
      continue
    }
  }
  printedFieldsByForm.set(form, found)
  return found
}

function valueAt(values: Record<string, unknown>, segments: readonly string[]): unknown {
  let value: unknown = values
  for (const segment of segments) {
    if (value === null || typeof value !== 'object') return undefined
    value = (value as Record<string, unknown>)[segment]
  }
  return value
}

function shownPath(segments: readonly string[]): string {
  return segments
    .map((segment, index) => (/^\d+$/.test(segment) ? `[${segment}]` : index === 0 ? segment : `.${segment}`))
    .join('')
}

export function unprintedFieldNames(form: Form, fields: Record<string, unknown>): UnprintedFieldName[] {
  const groups = new Map<string, { layer: string; segments: string[]; members: string[] }>()
  for (const entry of printedFieldMembers(form)) {
    const key = `${entry.layer}\u0000${entry.segments.join('.')}`
    const group = groups.get(key) ?? { layer: entry.layer, segments: entry.segments, members: [] }
    if (!group.members.includes(entry.member)) group.members.push(entry.member)
    groups.set(key, group)
  }
  const found: UnprintedFieldName[] = []
  for (const { layer, segments, members } of groups.values()) {
    const value = valueAt(fields, segments)
    if (value === null || value === undefined || members.some((member) => given(value, member))) continue
    found.push({ path: shownPath(segments), layer, members })
  }
  return found
}

function membersText(members: readonly string[]): string {
  return members.length === 1 ? members[0]! : `${members.slice(0, -1).join(', ')} and ${members[members.length - 1]!}`
}

/**
 * The parties and field values a fill state lists as not printed by name, as
 * problems at the path of each party or value, with the members the layer
 * prints.
 */
export function unprintedNameProblems(
  state: Pick<FillState, 'unprintedNames' | 'unprintedFieldNames'>,
): FillBatchProblem[] {
  return [
    ...state.unprintedNames.map((entry) => ({
      path: entry.listed ? `parties.${entry.role}[${entry.index}]` : `parties.${entry.role}`,
      message: `The "${entry.layer}" layer prints this party's name from ${membersText(entry.members)}, and the party gives ${entry.members.length === 1 ? 'no value for it' : 'none of them'}. Its name would not print. Give ${entry.members.length === 1 ? 'it' : 'them'} next to name.`,
    })),
    ...state.unprintedFieldNames.map((entry) => ({
      path: `fields.${entry.path}`,
      message: `The "${entry.layer}" layer prints this name from ${membersText(entry.members)}, and the value gives ${entry.members.length === 1 ? 'no value for it' : 'none of them'}. The name would not print. Give ${entry.members.length === 1 ? 'it' : 'them'} next to name.`,
    })),
  ]
}
