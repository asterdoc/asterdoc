import type { StandardSchemaV1 } from '@standard-schema/spec'
import { isAggregateName, parse, type Expr } from '@asterdoc/expr'
import type { FilledBy, Form, FormField } from '@asterdoc/types'
import { cachedForDefinition } from '@/utils/definition-cache'

type Owners = readonly string[] | null | undefined

function rolesOf(filledBy: FilledBy | undefined): Owners {
  if (filledBy === undefined || filledBy === null) return filledBy
  return typeof filledBy === 'string' ? [filledBy] : filledBy
}

function stated(own: Owners, inherited: Owners): Owners {
  return own === undefined ? inherited : own
}

/**
 * A field directly inside a fieldset or a list, with the key that names it in
 * {@link FormOwnership.fieldOwners}: `office.city` for a fieldset child, and
 * `rows[]` for the item of a list, so `rows[].mark` names a field in each row.
 */
export type FieldChild =
  | {
      /** A field of a fieldset. */
      in: 'fields'
      /** The id of the field in the fieldset. */
      id: string
      /** The key of the field: the fieldset's key, a dot, and the id. */
      key: string
      field: FormField
    }
  | {
      /** The item of a list: the definition of each row. */
      in: 'item'
      /** The key of the item: the list's key and `[]`. */
      key: string
      field: FormField
    }

/**
 * The fields directly inside a field at `key`: the fields of a fieldset, or
 * the item of a list. A walk that calls this on each child reaches every field
 * of a form, list rows included, with the keys that ownership uses.
 */
export function fieldChildren(field: FormField, key: string): FieldChild[] {
  if (field.type === 'fieldset')
    return Object.entries(field.fields ?? {}).map(([id, child]) => ({
      in: 'fields',
      id,
      key: `${key}.${id}`,
      field: child,
    }))
  if (field.type === 'list') return [{ in: 'item', key: `${key}[]`, field: field.item }]
  return []
}

function schemaStep(child: FieldChild): Array<string | number> {
  return child.in === 'fields' ? ['fields', child.id] : ['item']
}

function anyFilledBy(form: Form): boolean {
  if (form.filledBy !== undefined) return true
  if (Object.values(form.parties ?? {}).some((party) => party.filledBy !== undefined)) return true
  if (Object.values(form.annexes ?? {}).some((annex) => annex.filledBy !== undefined)) return true
  const inField = (field: FormField): boolean =>
    field.filledBy !== undefined || fieldChildren(field, '').some((child) => inField(child.field))
  return Object.values(form.fields ?? {}).some(inField)
}

/** Who gives each field, party role and annex of a form that uses `filledBy`. */
export interface FormOwnership {
  /** The roles that give the field at a fill-state key, such as `sections[0].title`. */
  fieldOwners(key: string): Owners
  /** The roles that give the parties of a role. */
  partyOwners(roleId: string): Owners
  /** The roles that give the document of an annex. */
  annexOwners(annexId: string): Owners
}

function buildOwnership(form: Form): FormOwnership | undefined {
  if (!anyFilledBy(form)) return undefined
  const root = rolesOf(form.filledBy)
  const fields = new Map<string, Owners>()
  const walk = (field: FormField, key: string, inherited: Owners): void => {
    const owners = stated(rolesOf(field.filledBy), inherited)
    fields.set(key, owners)
    for (const child of fieldChildren(field, key)) walk(child.field, child.key, owners)
  }
  for (const [id, field] of Object.entries(form.fields ?? {})) walk(field, id, root)
  return {
    fieldOwners: (key) => fields.get(key.replace(/\[\d+\]/g, '[]')),
    partyOwners: (roleId) => stated(rolesOf(form.parties?.[roleId]?.filledBy), root),
    annexOwners: (annexId) => stated(rolesOf(form.annexes?.[annexId]?.filledBy), root),
  }
}

/** The ownership of a form, or `undefined` for a form that states no `filledBy`. */
export function formOwnership(form: Form): FormOwnership | undefined {
  return cachedForDefinition(form, 'ownership', () => buildOwnership(form))
}

/**
 * Check a form's `filledBy`: each role it names is a party role of the form,
 * and a form that uses it states one for every field, party role and annex.
 */
export function validateOwnership(form: Form): StandardSchemaV1.Issue[] {
  const issues: StandardSchemaV1.Issue[] = []
  const roles = form.parties ?? {}
  const known = (role: string): boolean => Object.prototype.hasOwnProperty.call(roles, role)
  const checkRoles = (filledBy: FilledBy | undefined, path: Array<string | number>): void => {
    rolesOf(filledBy)?.forEach((role, index) => {
      if (known(role)) return
      issues.push({
        message: `filledBy names "${role}", which is not a party role of this form`,
        path: typeof filledBy === 'string' ? [...path, 'filledBy'] : [...path, 'filledBy', index],
      })
    })
  }
  form.tests?.forEach((test, index) => {
    if (test.context?.given !== undefined && test.context.as === undefined) {
      issues.push({
        message: `Test "${test.name}" takes roles as given and names no roles to fill for. Add context.as`,
        path: ['tests', index, 'context', 'given'],
      })
    }
    test.context?.given?.forEach((role, position) => {
      if (test.context?.as?.includes(role) !== true) return
      issues.push({
        message: `Test "${test.name}" fills for "${role}" and takes it as given. A role is one or the other`,
        path: ['tests', index, 'context', 'given', position],
      })
    })
    for (const key of ['as', 'given'] as const) {
      test.context?.[key]?.forEach((role, position) => {
        if (known(role)) return
        issues.push({
          message: `Test "${test.name}" ${key === 'as' ? 'fills for' : 'takes as given'} "${role}", which is not a party role of this form`,
          path: ['tests', index, 'context', key, position],
        })
      })
    }
  })

  checkRoles(form.filledBy, [])
  const uses = anyFilledBy(form)
  const root = rolesOf(form.filledBy)
  const walk = (field: FormField, path: Array<string | number>, inherited: Owners, open: boolean): void => {
    checkRoles(field.filledBy, path)
    const owners = stated(rolesOf(field.filledBy), inherited)
    const missing = uses && owners === undefined
    if (missing && !open) {
      issues.push({
        message:
          'This field has no filledBy, and no fieldset, list or form above it states one. A form that uses filledBy states who gives every field, or null for a field that no party gives',
        path,
      })
    }
    for (const child of fieldChildren(field, ''))
      walk(child.field, [...path, ...schemaStep(child)], owners, open || missing)
  }
  for (const [id, field] of Object.entries(form.fields ?? {})) walk(field, ['fields', id], root, false)
  const others: Array<['parties' | 'annexes', string, string]> = [
    ['parties', 'party role', 'every party role'],
    ['annexes', 'annex', 'every annex, or null for an annex that no party gives'],
  ]
  for (const [section, what, every] of others) {
    for (const [id, item] of Object.entries(form[section] ?? {})) {
      checkRoles(item.filledBy, [section, id])
      if (uses && item.filledBy === undefined && root === undefined) {
        issues.push({
          message: `This ${what} has no filledBy, and the form states none. A form that uses filledBy states who gives ${every}`,
          path: [section, id],
        })
      }
    }
  }
  return issues
}

/** Whether an item can hold a value in a fill, and why not when it cannot. */
export type OwnershipVerdict =
  | { live: true }
  | {
      live: false
      reason: string
      /**
       * `scope`: no owner is a role of the fill. `absent`: an owner is, and the
       * data has no party of it. `given`: an owner is a given role, so the item
       * can hold a value that the fill reads and does not demand.
       */
      cause: 'scope' | 'absent' | 'given'
      /** For `absent`: the owners that are roles of the fill. The item opens when the fill adds a party of one of them. */
      waitsOn?: readonly string[]
    }

export interface FillScopeInput {
  form: Form
  /** The roles the fill is for. Omitted, every role is in scope. */
  as: readonly string[] | undefined
  /** The roles whose parts the data holds as given: read by the fill, not demanded. */
  given?: readonly string[] | undefined
  /** Whether the data holds a party of the role. */
  present(roleId: string): boolean
  /** Whether the form demands a party of the role for this data. */
  demanded(roleId: string): boolean
}

/** Decides, for one fill, which fields, party roles and annexes can hold a value. */
export interface FillScope {
  field(key: string): OwnershipVerdict
  party(roleId: string): OwnershipVerdict
  annex(annexId: string): OwnershipVerdict
}

const LIVE: OwnershipVerdict = { live: true }

function listed(names: readonly string[]): string {
  if (names.length <= 1) return names.join('')
  return `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`
}

/** The scope of a fill, or `undefined` for a form that states no `filledBy`. */
export function fillScope(input: FillScopeInput): FillScope | undefined {
  const ownership = formOwnership(input.form)
  if (ownership === undefined) return undefined
  const { form, as } = input
  const inScope = (role: string): boolean => as === undefined || as.includes(role)
  const label = (role: string): string => `${form.parties?.[role]?.label ?? role} (${role})`
  const verdict = (kind: 'field' | 'party' | 'annex', owners: Owners, self?: string): OwnershipVerdict => {
    if (owners === undefined || owners === null) return LIVE
    const scoped = owners.filter(inScope)
    const here = (role: string): boolean => role === self || input.present(role) || input.demanded(role)
    const taken = owners.filter((role) => !inScope(role) && input.given?.includes(role) === true)
    const given: OwnershipVerdict = {
      live: false,
      cause: 'given',
      reason: `This ${kind} belongs to ${listed(taken.map(label))}, whose part this fill takes as given.`,
    }
    if (scoped.some(here)) return LIVE
    if (taken.some(here)) return given
    if (scoped.length === 0 && taken.length === 0) {
      return {
        live: false,
        cause: 'scope',
        reason: `This ${kind} belongs to ${listed(owners.map(label))}, and this fill is for ${(as ?? []).map(label).join(' and ')}. Remove the value, or fill for ${listed([...owners])} too.`,
      }
    }
    return {
      live: false,
      cause: 'absent',
      waitsOn: scoped,
      reason: `This ${kind} belongs to ${listed([...scoped, ...taken].map(label))}, and the data has no such party. Add the party, or remove the value.`,
    }
  }
  return {
    field: (key) => verdict('field', ownership.fieldOwners(key)),
    party: (roleId) => verdict('party', ownership.partyOwners(roleId), roleId),
    annex: (annexId) => verdict('annex', ownership.annexOwners(annexId)),
  }
}

const ANY_ROLE = '*'
const PARTY_FUNCTIONS = new Set(['partyCount', 'partyType', 'signedCount', 'allSigned', 'anySigned'])

function calledRoles(node: unknown, found: Set<string>): void {
  if (Array.isArray(node)) {
    for (const child of node) calledRoles(child, found)
    return
  }
  if (node === null || typeof node !== 'object') return
  const call = node as { kind?: unknown; callee?: unknown; args?: ReadonlyArray<{ kind?: unknown; value?: unknown }> }
  if (call.kind === 'Call' && typeof call.callee === 'string' && PARTY_FUNCTIONS.has(call.callee)) {
    const role = call.args?.[0]
    found.add(role?.kind === 'StringLiteral' && typeof role.value === 'string' ? role.value : ANY_ROLE)
  }
  for (const child of Object.values(node)) calledRoles(child, found)
}

interface PathRead {
  path: string
  readsItems: boolean
}

function fieldPath(node: Expr): string | undefined {
  if (node.kind === 'Identifier') return node.name
  if (node.kind !== 'Index' && node.kind !== 'Member') return undefined
  const inner = fieldPath(node.object)
  if (inner === undefined) return undefined
  return node.kind === 'Index' ? `${inner}[]` : `${inner}.${node.property}`
}

function pathReads(node: Expr, found: PathRead[], readsItems = false): void {
  const path = fieldPath(node)
  if (path !== undefined) {
    found.push({ path, readsItems })
    for (let step = node; step.kind === 'Index' || step.kind === 'Member'; step = step.object) {
      if (step.kind === 'Index') pathReads(step.index, found)
    }
    return
  }
  switch (node.kind) {
    case 'Call':
      node.args.forEach((arg, index) => {
        const readsArgItems =
          node.callee === 'contains' ||
          (node.callee === 'coalesce' && readsItems) ||
          (index === 0 && isAggregateName(node.callee) && node.callee !== 'count')
        pathReads(arg, found, readsArgItems)
      })
      break
    case 'Membership':
      pathReads(node.element, found, true)
      pathReads(node.collection, found, true)
      break
    case 'Conditional':
      pathReads(node.test, found)
      pathReads(node.consequent, found, readsItems)
      pathReads(node.alternate, found, readsItems)
      break
    case 'Index':
      pathReads(node.index, found)
      pathReads(node.object, found)
      break
    case 'Member':
      pathReads(node.object, found)
      break
    case 'Binary':
    case 'Logical':
      pathReads(node.left, found)
      pathReads(node.right, found)
      break
    case 'Unary':
      pathReads(node.operand, found)
      break
    case 'ArrayLiteral':
      for (const element of node.elements) pathReads(element, found, readsItems)
      break
  }
}

function defExpressions(def: unknown): string[] {
  const value = (def as { value?: unknown } | undefined)?.value
  if (typeof value === 'string') return [value]
  if (value !== null && typeof value === 'object')
    return Object.values(value).filter((part): part is string => typeof part === 'string')
  return []
}

interface RuleReads {
  fields: string[]
  parties: string[]
}

function fieldKeysAt(form: Form, path: string, readsItems: boolean): string[] {
  const top: FieldChild[] = Object.entries(form.fields ?? {}).map(([id, field]) => ({
    in: 'fields',
    id,
    key: id,
    field,
  }))
  let children = top
  let current: FieldChild | undefined
  const itemOf = (at: FieldChild | undefined): FieldChild | undefined =>
    at === undefined ? undefined : fieldChildren(at.field, at.key).find((child) => child.in === 'item')
  for (const token of path.match(/[^.[\]]+|\[\]/g) ?? []) {
    if (token === '[]') {
      const item = itemOf(current)
      if (item === undefined) continue
      current = item
      children = fieldChildren(item.field, item.key)
      continue
    }
    for (let item = itemOf(current); item !== undefined; item = itemOf(item)) {
      current = item
      children = fieldChildren(item.field, item.key)
    }
    const next = children.find((child) => child.in === 'fields' && child.id === token)
    if (next === undefined) break
    current = next
    children = fieldChildren(next.field, next.key)
  }
  if (current === undefined) return []
  const item = readsItems ? itemOf(current) : undefined
  if (item === undefined) return [current.key]
  const keys: string[] = []
  const collect = (child: FieldChild): void => {
    keys.push(child.key)
    for (const nested of fieldChildren(child.field, child.key)) collect(nested)
  }
  collect(item)
  return keys
}

/** The field keys, party roles, and source paths a `defs` entry transitively reads. */
export interface DefReads {
  fields: string[]
  parties: string[]
  paths: string[]
}

function collectExpressionReads(
  form: Form,
  expressions: readonly string[],
  seen: Set<string>,
): { fields: string[]; parties: string[]; paths: string[] } {
  const fields = new Set<string>()
  const parties = new Set<string>()
  const rawPaths = new Set<string>()
  const readField = (path: string, readsItems: boolean): void => {
    for (const key of fieldKeysAt(form, path, readsItems)) fields.add(key)
  }
  const visit = (source: string): void => {
    const ast = parse(source).ast
    if (!ast) return
    const reads: PathRead[] = []
    const called = new Set<string>()
    calledRoles(ast, called)
    for (const role of called) {
      parties.add(role)
      if (role !== ANY_ROLE) rawPaths.add(`parties.${role}`)
    }
    pathReads(ast, reads)
    for (const { path, readsItems } of reads) {
      const [head, ...rest] = path.split('.')
      if (head === undefined) continue
      const root = head.replace(/(\[\])+$/, '')
      if (root === 'parties') {
        if (rest[0] === undefined) continue
        parties.add(rest[0].replace(/(\[\])+$/, ''))
        rawPaths.add(path)
      } else if (root === 'fields') {
        if (rest.length > 0) {
          readField(rest.join('.'), readsItems)
          rawPaths.add(path)
        }
      } else if (Object.prototype.hasOwnProperty.call(form.fields ?? {}, root)) {
        readField(path, readsItems)
        rawPaths.add(`fields.${path}`)
      } else if (Object.prototype.hasOwnProperty.call(form.defs ?? {}, root) && !seen.has(root)) {
        seen.add(root)
        for (const inner of defExpressions((form.defs as Record<string, unknown>)[root])) visit(inner)
      }
    }
  }
  for (const expression of expressions) visit(expression)
  const paths = [...rawPaths].filter(
    (candidate) =>
      ![...rawPaths].some(
        (other) => other !== candidate && (candidate.startsWith(`${other}.`) || candidate.startsWith(`${other}[`)),
      ),
  )
  return { fields: [...fields], parties: [...parties], paths }
}

function readsOf(form: Form, expression: string): RuleReads {
  const { fields, parties } = collectExpressionReads(form, [expression], new Set())
  return { fields, parties }
}

/**
 * Resolve every field key, party role, and readable source path that a
 * declared `defs` entry transitively depends on.
 */
export function defReads(form: Form, defName: string): DefReads {
  if (!form.defs || !Object.prototype.hasOwnProperty.call(form.defs, defName)) {
    return { fields: [], parties: [], paths: [] }
  }
  const expressions = defExpressions((form.defs as Record<string, unknown>)[defName])
  return collectExpressionReads(form, expressions, new Set([defName]))
}

function ruleReads(form: Form): Map<string, RuleReads> {
  return cachedForDefinition(
    form,
    'rule-reads',
    () => new Map(Object.entries(form.rules ?? {}).map(([id, rule]) => [id, readsOf(form, rule.expr)])),
  )
}

export interface OutsideReads {
  fields: string[]
  parties: string[]
}

export function outsideReads(
  form: Form,
  expression: string,
  as: readonly string[],
  given?: readonly string[],
): OutsideReads {
  const ownership = formOwnership(form)
  if (ownership === undefined) return { fields: [], parties: [] }
  const named = (role: string): boolean => as.includes(role) || given?.includes(role) === true
  const outside = (owners: Owners): boolean => owners !== undefined && owners !== null && !owners.some(named)
  const read = readsOf(form, expression)
  const anyOutside = (): boolean => Object.keys(form.parties ?? {}).some((role) => outside(ownership.partyOwners(role)))
  return {
    fields: read.fields.filter((key) => outside(ownership.fieldOwners(key))),
    parties: read.parties.filter((role) => (role === ANY_ROLE ? anyOutside() : outside(ownership.partyOwners(role)))),
  }
}

/** A rule that a fill for named roles does not check, and the roles that would make it checked. */
export interface RuleNotChecked {
  /** The id of the rule. */
  ruleId: string
  /**
   * `outside`: the rule reads the part of a role that is neither filled for nor given.
   * `given`: the rule reads only given parts, which the fill cannot correct.
   */
  reason: 'outside' | 'given'
  /** For `outside`, the roles to name or give. For `given`, the given roles the rule reads. */
  roles: string[]
}

/**
 * The rules a fill for the named roles does not check. With no roles named,
 * and for a form that states no `filledBy`, every rule is checked.
 */
export function rulesNotChecked(
  form: Form,
  as: readonly string[] | undefined,
  given?: readonly string[],
): RuleNotChecked[] {
  const ownership = formOwnership(form)
  if (as === undefined || ownership === undefined || form.rules === undefined) return []
  const named = (role: string): boolean => as.includes(role) || given?.includes(role) === true
  const open = (owners: Owners): boolean => owners === undefined || owners === null
  const roleOwners = (role: string): Owners[] =>
    role === ANY_ROLE
      ? Object.keys(form.parties ?? {}).map((each) => ownership.partyOwners(each))
      : [ownership.partyOwners(role)]
  const reads = ruleReads(form)
  return Object.keys(form.rules).flatMap((ruleId): RuleNotChecked[] => {
    const read = reads.get(ruleId)
    if (read === undefined) return []
    const owners = [...read.fields.map((key) => ownership.fieldOwners(key)), ...read.parties.flatMap(roleOwners)]
    const outside = owners.filter((each) => !open(each) && !each!.some(named))
    if (outside.length > 0)
      return [{ ruleId, reason: 'outside', roles: [...new Set(outside.flatMap((each) => each!))] }]
    if (owners.length === 0 || owners.some((each) => open(each) || each!.some((role) => as.includes(role)))) return []
    return [{ ruleId, reason: 'given', roles: [...new Set(owners.flatMap((each) => each!))] }]
  })
}

/**
 * The form with only the rules a fill for the named roles can judge: a rule
 * that reads a field or a party of a role that is neither a role of the fill
 * nor a given role is left out, and so is a rule that reads only given roles,
 * because the fill cannot correct it. With no roles named, and for a form
 * that states no `filledBy`, every rule stays.
 */
export function formWithRulesInScope<F extends Form>(
  form: F,
  as: readonly string[] | undefined,
  given?: readonly string[],
): F {
  const left = new Set(rulesNotChecked(form, as, given).map((rule) => rule.ruleId))
  if (left.size === 0 || form.rules === undefined) return form
  return { ...form, rules: Object.fromEntries(Object.entries(form.rules).filter(([id]) => !left.has(id))) }
}
