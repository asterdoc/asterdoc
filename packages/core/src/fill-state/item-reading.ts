import { extractReferences, parse, staticPath, type Expr } from '@asterdoc/expr'
import type { Form, FormField, Party, WitnessParty } from '@asterdoc/types'
import type { RuntimeContext } from '@/artifacts/shared/runtime-context'
import { evaluateFormDefs } from '@/logic/runtime/evaluation/form-evaluator'
import type { FieldRuntimeState } from '@/logic/runtime/evaluation/types'
import { definitionExpressionLeaves } from '@/logic/shared/defs-dependencies'
import { cachedForDefinition, derivedDefinition } from '@/utils/definition-cache'
import { keyTokens, valueAtKey } from './item-keys'

export interface ItemData {
  fields: Record<string, unknown>
  parties: Record<string, unknown>
  witnesses: readonly WitnessParty[]
  context: RuntimeContext | undefined
}

export type Answers = ReadonlyArray<readonly [string, unknown]>

type Fields = Record<string, FormField> | undefined
type Condition = boolean | string | undefined

export interface EvaluationWork {
  left: number
}

interface ItemReads {
  readonly fields: ReadonlySet<string>
  readonly required: ReadonlySet<string>
  readonly defs: ReadonlySet<string>
  readonly wholeLists: ReadonlySet<string>
  readonly inOtherRows: ReadonlySet<string>
}

interface Reference {
  readonly path: string
  readonly sizeOnly: boolean
}

const SIZE_FUNCTIONS: ReadonlySet<string> = new Set(['count', 'length', 'isEmpty', 'isNotEmpty'])

function withoutSizeReads(node: Expr, sizes: Set<string>): Expr {
  const rewrite = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(rewrite)
    if (value === null || typeof value !== 'object') return value
    const { kind, callee, args } = value as { kind?: string; callee?: string; args?: readonly Expr[] }
    const [first, ...rest] = args ?? []
    const counted = kind === 'Call' && first && SIZE_FUNCTIONS.has(callee ?? '') ? staticPath(first) : null
    if (counted !== null) {
      sizes.add(counted)
      return { ...value, args: rest.map(rewrite) }
    }
    return Object.fromEntries(Object.entries(value).map(([name, member]) => [name, rewrite(member)]))
  }
  return rewrite(node) as Expr
}

function referencesOf(expression: string): Reference[] {
  const { ast } = parse(expression)
  if (!ast) return []
  const sizes = new Set<string>()
  const values = extractReferences(withoutSizeReads(ast, sizes)).paths
  return [
    ...values.map((path) => ({ path, sizeOnly: false })),
    ...[...sizes].filter((path) => !values.includes(path)).map((path) => ({ path, sizeOnly: true })),
  ].map((reference) => ({ ...reference, path: reference.path.replace(/^fields\./, '') }))
}

const childOf = (path: string, name: string): string => (path === '' ? name : `${path}.${name}`)

const EVERY_ROW = '[]'

const isRow = (token: string): boolean => /^\d+$/.test(token)

function definitionPath(key: string): string {
  return keyTokens(key).reduce((path, token) => (isRow(token) ? `${path}[]` : childOf(path, token)), '')
}

const tokensOfPath = (path: string): string[] => path.match(/\[\]|[^.[\]]+/g) ?? []

const ITEMS_AT_THE_LIMIT = 4

function readsOfItem(form: Form, itemPath: string): ItemReads {
  const fields = new Set<string>()
  const required = new Set<string>()
  const defs = new Set<string>()
  const wholeLists = new Set<string>()
  const inOtherRows = new Set<string>()
  const followed = new Set<string>()

  const readValue = (path: string, other: boolean): void => {
    fields.add(path)
    if (other) inOtherRows.add(path)
  }

  const follow = (condition: Condition, rows: readonly string[], other: boolean): void => {
    if (typeof condition !== 'string') return
    const id = JSON.stringify([condition, rows, other])
    if (followed.has(id)) return
    followed.add(id)
    for (const { path: ref, sizeOnly } of referencesOf(condition)) {
      const [root, ...rest] = ref.split('.')
      const row = root === 'item' ? rows.at(-1) : root === 'parent' ? rows.at(-2) : undefined
      if (row !== undefined) {
        read([...row.split('.'), ...rest], other, sizeOnly)
        continue
      }
      const name = ref.replace(/^defs\./, '')
      const def = form.defs !== undefined && Object.hasOwn(form.defs, name) ? form.defs[name] : undefined
      if (def && !defs.has(name)) {
        defs.add(name)
        for (const { expression } of definitionExpressionLeaves(def.value)) follow(expression, [], false)
      }
      read(ref.split('.'), other, sizeOnly)
    }
  }

  const readAll = (
    field: FormField,
    path: string,
    rows: readonly string[],
    other: boolean,
    sizeOnly: boolean,
  ): void => {
    if (field.type === 'list') {
      const itemRows = [...rows, `${path}[]`]
      wholeLists.add(path)
      follow(field.item.visible, itemRows, true)
      follow(field.item.required, itemRows, !sizeOnly)
      required.add(`${path}[]`)
      if (!sizeOnly) inOtherRows.add(`${path}[]`)
      readAll(field.item, `${path}[]`, itemRows, !sizeOnly, sizeOnly)
    } else if (field.type === 'fieldset') {
      for (const [name, child] of Object.entries(field.fields)) {
        const childPath = childOf(path, name)
        readValue(childPath, other)
        required.add(childPath)
        follow(child.visible, rows, other)
        follow(child.required, rows, other)
        readAll(child, childPath, rows, other, sizeOnly)
      }
    }
  }

  const read = (segments: readonly string[], fromOther: boolean, sizeOnly: boolean): void => {
    let scope: Fields = form.fields
    let path = ''
    let rows: string[] = []
    let other = fromOther
    let last: FormField | undefined
    for (const [index, segment] of segments.entries()) {
      const name = segment.replace(/(\[\])+$/, '')
      const field: FormField | undefined = scope && Object.hasOwn(scope, name) ? scope[name] : undefined
      if (!field) break
      path = childOf(path, name)
      const value = other && !(sizeOnly && index === segments.length - 1 && field.type !== 'list')
      readValue(path, value)
      follow(field.visible, rows, value)
      last = field
      let ownRows = (segment.length - name.length) / 2
      while (last.type === 'list' && (ownRows > 0 || index < segments.length - 1)) {
        if (ownRows === 0) {
          wholeLists.add(path)
          other = true
        } else ownRows -= 1
        path = `${path}[]`
        rows = [...rows, path]
        last = last.item
        follow(last.visible, rows, other)
      }
      scope = last.type === 'fieldset' ? last.fields : undefined
    }
    if (!last) return
    required.add(path)
    follow(last.required, rows, other)
    readAll(last, path, rows, other, sizeOnly)
  }

  read(itemPath.split('.'), false, false)
  return { fields, required, defs, wholeLists, inOtherRows }
}

function narrowedField(field: FormField, path: string, reads: ItemReads): FormField {
  const own = { ...field, ...(!reads.required.has(path) && { required: undefined }) } as FormField
  if (own.type === 'fieldset') return { ...own, fields: narrowedFields(own.fields, path, reads) }
  if (own.type === 'list') return { ...own, item: narrowedField(own.item, `${path}[]`, reads) } as FormField
  return own
}

function narrowedFields(
  fields: Record<string, FormField>,
  parent: string,
  reads: ItemReads,
): Record<string, FormField> {
  return Object.fromEntries(
    Object.entries(fields).flatMap(([name, field]) => {
      const path = childOf(parent, name)
      return reads.fields.has(path) ? [[name, narrowedField(field, path, reads)]] : []
    }),
  )
}

function narrowedForm(form: Form, reads: ItemReads): Form {
  const defs = Object.entries(form.defs ?? {}).filter(([name]) => reads.defs.has(name))
  return {
    kind: 'form',
    name: form.name,
    ...(form.parties && { parties: form.parties }),
    fields: narrowedFields(form.fields ?? {}, '', reads),
    defs: Object.fromEntries(defs),
  } as Form
}

function withValueAt(
  values: Record<string, unknown>,
  tokens: readonly string[],
  value: unknown,
): Record<string, unknown> {
  const replaced = (scope: unknown, [token, ...rest]: readonly string[]): unknown => {
    if (token === undefined) return value
    if (scope === null || typeof scope !== 'object') return scope
    if (token === EVERY_ROW) return Array.isArray(scope) ? scope.map((row) => replaced(row, rest)) : scope
    const copy = (Array.isArray(scope) ? [...scope] : { ...scope }) as Record<string, unknown>
    copy[token] = replaced(copy[token], rest)
    return copy
  }
  return replaced(values, tokens) as Record<string, unknown>
}

function onlyItsRows(
  fields: Record<string, unknown>,
  key: string,
  wholeLists: ReadonlySet<string>,
): { fields: Record<string, unknown>; local: (key: string) => string } {
  let kept = fields
  let from = ''
  let to = ''
  const moved: Array<readonly [string, string]> = []
  for (const token of keyTokens(key)) {
    if (!isRow(token)) {
      from = childOf(from, token)
      to = childOf(to, token)
      continue
    }
    const rows = valueAtKey(kept, to)
    const alone = Array.isArray(rows) && !wholeLists.has(definitionPath(from))
    if (alone) kept = withValueAt(kept, keyTokens(to), [rows[Number(token)]])
    from = `${from}[${token}]`
    to = `${to}[${alone ? 0 : token}]`
    moved.unshift([from, to])
  }
  return {
    fields: kept,
    local: (other) => {
      const row = moved.find(([prefix]) => other.startsWith(prefix))
      return row ? `${row[1]}${other.slice(row[0].length)}` : other
    },
  }
}

type StatesOf = (key: string) => FieldRuntimeState | undefined

export interface ItemReading {
  stateWith(answers: Answers): StatesOf | undefined
}

export function itemReadings(form: Form, data: ItemData, work: EvaluationWork): (key: string) => ItemReading {
  const limit = work.left / ITEMS_AT_THE_LIMIT
  const shared = new Map<string, ReadonlyMap<string, FieldRuntimeState>>()
  return (itemKey) => {
    const path = definitionPath(itemKey)
    const reads = cachedForDefinition(form, `item-reads:${path}`, () => readsOfItem(form, path))
    const narrowed = derivedDefinition(form, `item-form:${path}`, () => narrowedForm(form, reads))
    const given = Object.fromEntries(
      Object.keys(narrowed.fields ?? {}).flatMap((name) =>
        Object.hasOwn(data.fields, name) ? [[name, data.fields[name]]] : [],
      ),
    )
    const own = new Map<string, ReadonlyMap<string, FieldRuntimeState>>()
    let itsRows: ReturnType<typeof onlyItsRows> | undefined
    let left = limit

    const evaluated = (
      states: Map<string, ReadonlyMap<string, FieldRuntimeState>>,
      id: string,
      fields: () => Record<string, unknown>,
    ): ReadonlyMap<string, FieldRuntimeState> | undefined => {
      const known = states.get(id)
      if (known) return known
      if (left <= 0 || work.left <= 0) return undefined
      const result = evaluateFormDefs(narrowed, {
        fields: fields(),
        parties: data.parties as Record<string, Party | Party[]>,
        witnesses: data.witnesses,
        context: data.context,
      })
      const state = 'value' in result ? result.value.fields : new Map<string, FieldRuntimeState>()
      const spent = state.size + 1
      left -= spent
      work.left -= spent
      states.set(id, state)
      return state
    }

    return {
      stateWith(answers) {
        const paths = answers.map(([key]) => definitionPath(key))
        if (!paths.some((each) => reads.inOtherRows.has(each))) {
          const id = JSON.stringify([path, paths, answers.map(([, value]) => value)])
          const state = evaluated(shared, id, () =>
            answers.reduce(
              (values, [, value], index) => withValueAt(values, tokensOfPath(paths[index]!), value),
              given,
            ),
          )
          return state && ((key) => state.get(key))
        }
        const { fields, local } = (itsRows ??= onlyItsRows(given, itemKey, reads.wholeLists))
        const state = evaluated(own, JSON.stringify(answers), () =>
          answers.reduce((values, [key, value]) => withValueAt(values, keyTokens(local(key)), value), fields),
        )
        return state && ((key) => state.get(local(key)))
      },
    }
  }
}
