/**
 * Validate a form data payload the way the SDK does: `(await form.load(definition)).fill(data).validate()`.
 *
 * `asterdoc data validate` and `asterdoc data fill` both use this, so the CLI
 * accepts and rejects exactly what the SDK accepts and rejects.
 */

import {
  FormValidationError,
  formOwnership,
  type DraftForm,
  type FillBatch,
  type FillBatchProblem,
  type Form,
  type FormField,
  type FormInstance,
  type FormValidationResult,
  type RuleNotChecked,
  type ValidationError,
} from '@asterdoc/core'
import type { FormData } from '@asterdoc/types'
import kleur from 'kleur'

/** The text of the `--as` option: what it takes and what it does. */
export const FILL_ROLES_OPTION = [
  '--as <roles>',
  'Party roles this fill is for, separated by commas (such as applicant,preparer), or one role for each --as. A value in the part of another role is refused, and only the parts of these roles are demanded. Omitted, every part of the form can be filled',
  (role: string, roles: string[] | undefined): string[] => [...(roles ?? []), role],
] as const

/** The text of the `--given` option: what it takes and what it does. */
export const GIVEN_ROLES_OPTION = [
  '--given <roles>',
  'Party roles whose parts the data holds as given, separated by commas, or one role for each --given. The fill reads these parts in conditions and rules, and does not demand or refuse them. Needs --as',
  (role: string, roles: string[] | undefined): string[] => [...(roles ?? []), role],
] as const

type RoleList = string | string[] | undefined

/** The `--as` and `--given` text of a command that fills for the same roles, with a space before it, or nothing for no roles. */
export function fillRolesFlag(as: RoleList, given?: RoleList): string {
  const context = fillRoles(as, given)?.context
  if (!context) return ''
  return ` --as ${context.as.join(',')}${context.given ? ` --given ${context.given.join(',')}` : ''}`
}

/** What to tell a filler who names roles on a form that states no `filledBy`, or nothing when the roles apply. */
export function fillRolesNote(form: Form, as: RoleList, given?: RoleList): string | undefined {
  if ((as === undefined && given === undefined) || formOwnership(form) !== undefined) return undefined
  return 'Note: this form does not state who gives each item (it has no filledBy), so --as and --given change nothing: every part of the form is checked.'
}

function hasPopulatedValue(value: unknown): boolean {
  if (value === undefined || value === null || value === '') return false
  if (Array.isArray(value)) return value.some(hasPopulatedValue)
  if (typeof value === 'object') return Object.values(value as Record<string, unknown>).some(hasPopulatedValue)
  return true
}

/** True when `data` holds at least one party or field value belonging to any role in `givenRoles`. */
export function hasGivenRoleData(form: Form, data: FilledPayload, givenRoles: readonly string[]): boolean {
  const ownership = formOwnership(form)
  if (ownership === undefined || givenRoles.length === 0) return true
  const given = new Set(givenRoles)
  const ownedByGiven = (owners: readonly string[] | null | undefined): boolean =>
    Array.isArray(owners) && owners.some((role) => given.has(role))
  for (const roleId of givenRoles) {
    if (hasPopulatedValue(data.parties?.[roleId])) return true
  }
  const hasGivenField = (
    defs: Record<string, FormField> | undefined,
    values: Record<string, unknown> | undefined,
    prefix: string,
  ): boolean => {
    if (!defs || !values) return false
    for (const [id, field] of Object.entries(defs)) {
      const value = values[id]
      if (!hasPopulatedValue(value)) continue
      const key = prefix === '' ? id : `${prefix}.${id}`
      if (ownedByGiven(ownership.fieldOwners(key))) return true
      if (field.type === 'fieldset' && typeof value === 'object' && value !== null && !Array.isArray(value)) {
        if (hasGivenField(field.fields, value as Record<string, unknown>, key)) return true
      }
    }
    return false
  }
  return hasGivenField(form.fields, data.fields, '')
}

type FillContext = { context: { as: string[]; given?: string[] } }

function roleList(value: RoleList, flag: string): string[] | undefined {
  if (value === undefined) return undefined
  const lists = [value].flat()
  if (lists.every((list) => list.trim() === ''))
    throw new Error(`${flag} needs one or more party roles, separated by commas.`)
  return lists.flatMap((list) => {
    const roles = list.split(',').map((role) => role.trim())
    if (roles.includes(''))
      throw new Error(
        `${flag} "${list}" has an empty role. Put one comma between two party roles, and none before the first or after the last.`,
      )
    return roles
  })
}

/** The fill options for the roles `--as` and `--given` name, or none when both are absent. */
export function fillRoles(as: RoleList, given?: RoleList): FillContext | undefined {
  const fillFor = roleList(as, '--as')
  const taken = roleList(given, '--given')
  if (fillFor === undefined) {
    if (taken !== undefined)
      throw new Error('--given needs --as: it names the roles whose data a fill for other roles reads.')
    return undefined
  }
  const both = (taken ?? []).filter((role) => fillFor.includes(role))
  if (both.length > 0)
    throw new Error(
      `--given names ${quoted(both)}, and --as names ${both.length === 1 ? 'it' : 'them'} too. A role is filled for, or given, not both.`,
    )
  return { context: { as: fillFor, ...(taken && { given: taken }) } }
}

/** Refuse `--as` and `--given` on an artifact that is not a form: they name party roles, and only a form has parties. */
export function refuseRolesOffForm(as: RoleList, given?: RoleList): void {
  const flags = [...(as !== undefined ? ['--as'] : []), ...(given !== undefined ? ['--given'] : [])]
  if (flags.length === 0) return
  throw new Error(
    `${flags.join(' and ')} name${flags.length === 1 ? 's' : ''} party roles of a form: this artifact is not a form.`,
  )
}

function quoted(roles: readonly string[]): string {
  return roles.map((role) => `"${role}"`).join(', ')
}

/**
 * The fill options for the roles `--as` and `--given` name on this form, or none when both are absent.
 * A role list the form cannot take is an error of the command, so it throws before any data is read.
 */
export function formFillRoles(form: Form, as: RoleList, given?: RoleList): FillContext | undefined {
  const roles = fillRoles(as, given)
  if (!roles) return undefined
  const known = Object.keys(form.parties ?? {})
  for (const [what, named] of [
    ['fill', roles.context.as],
    ['given', roles.context.given ?? []],
  ] as const) {
    const unknown = named.filter((role) => !known.includes(role))
    if (unknown.length > 0)
      throw new Error(
        `Unknown ${what} role ${quoted(unknown)}: not a party role of this form. The party roles are: ${known.join(', ') || 'none'}.`,
      )
  }
  return roles
}

type RuleValidationResult = FormValidationResult['rules']['errors'][number]

/** The payload the SDK holds after a successful fill. */
export type FilledPayload = Pick<FormData, 'fields' | 'parties' | 'annexes'>

export interface FilledDraft {
  data: FilledPayload
  values: FilledPayload
}

export interface RuleWarning {
  ruleId: string
  message: string
}

type PayloadFailure = {
  success: false
  errors: ValidationError[]
  ruleErrors: RuleValidationResult[]
  stopped: boolean
}

export type PayloadValidationResult = (({ success: true } & FilledDraft) | PayloadFailure) & {
  warnings: RuleWarning[]
  notChecked: RuleNotChecked[]
}

/** The payload of a draft: complete or not, each value in it was accepted. */
export type DraftValidationResult =
  ({ success: true; open: string[]; notChecked: RuleNotChecked[] } & FilledDraft) | PayloadFailure

function fillFailure(error: Error): PayloadFailure {
  if (error instanceof FormValidationError)
    return { success: false, errors: error.errors, ruleErrors: [], stopped: true }
  return { success: false, errors: [{ field: 'root', message: error.message }], ruleErrors: [], stopped: true }
}

export const MORE_ERRORS_MAY_FOLLOW =
  'More errors may follow: the check stops at the first step that fails (value types, then masks, then required fields and rules). Fix these and run it again.'

function payloadOf(draft: DraftForm<Form>, fields: Record<string, unknown>): FilledPayload {
  return {
    fields,
    ...(Object.keys(draft.parties).length > 0 && { parties: draft.parties }),
    ...(Object.keys(draft.annexes).length > 0 && { annexes: draft.annexes }),
  }
}

function filledDraft(draft: DraftForm<Form>): FilledDraft {
  return { data: payloadOf(draft, draft.givenFields), values: payloadOf(draft, draft.fields) }
}

/** The faults a fill batch finds in the values given: more values do not correct them. */
export function batchProblems(batch: FillBatch): FillBatchProblem[] {
  return [...batch.issues, ...batch.notApplicable, ...batch.unprintedNames, ...batch.unprintedParts]
}

/** Fill the loaded form with the payload and validate it, as the SDK does: whether the data matches the artifact. */
export function validateFormPayload(
  instance: FormInstance<Form>,
  payload: Record<string, unknown>,
  roles?: FillContext,
): PayloadValidationResult {
  const filled = instance.safeFill(payload as never, roles)
  if (!filled.success) return { ...fillFailure(filled.error), warnings: [], notChecked: [] }

  const draft = filled.data
  const result = draft.validate()
  const warnings = result.rules.warnings.map((rule) => ({
    ruleId: rule.ruleId,
    message: rule.message ?? 'Rule failed',
  }))
  const notChecked = result.rules.notChecked ?? []
  if (!result.valid) {
    return {
      success: false,
      errors: result.errors,
      ruleErrors: result.rules.errors,
      stopped: false,
      warnings,
      notChecked,
    }
  }

  return { success: true, ...filledDraft(draft), warnings, notChecked }
}

export function printRuleWarnings(warnings: readonly RuleWarning[], print: (line: string) => void): void {
  if (warnings.length === 0) return
  print(
    kleur.yellow('Warnings (the form accepts these values, but each is probably wrong: check it against the facts):'),
  )
  for (const warning of warnings) print(`  - rules.${warning.ruleId}: ${warning.message}`)
}

/** Say which rules a fill for named roles did not check, and what would make each checked. */
export function printRulesNotChecked(rules: readonly RuleNotChecked[], print: (line: string) => void): void {
  if (rules.length === 0) return
  print(
    kleur.yellow(
      `Not checked in this fill (${rules.length} ${rules.length === 1 ? 'rule reads' : 'rules read'} a part that this fill does not complete):`,
    ),
  )
  for (const rule of rules) {
    const roles = rule.roles.join(', ')
    print(
      rule.reason === 'outside'
        ? `  - rules.${rule.ruleId}: reads the part of ${roles}. Name it with --as or --given to check the rule`
        : `  - rules.${rule.ruleId}: reads only the given part of ${roles}. A fill for ${roles} checks it`,
    )
  }
}

const TARGET_ROOTS = { field: 'fields', party: 'parties', annex: 'annexes' } as const

/**
 * Fill the form with a payload that may not be complete. A value the form
 * refuses and a fault in the values given fail as in `validateFormPayload`.
 * A required field, party or annex that is absent and a rule that is not met
 * do not: each is returned in `open`, as the line `validateFormPayload`
 * reports for it.
 */
export function validateDraftPayload(
  instance: FormInstance<Form>,
  payload: Record<string, unknown>,
  roles?: FillContext,
): DraftValidationResult {
  const filled = instance.safeFill(payload as never, roles)
  if (!filled.success) return fillFailure(filled.error)

  const draft = filled.data
  const batch = draft.getFillBatch()
  const problems = batchProblems(batch)
  if (problems.length > 0) {
    return {
      success: false,
      errors: problems.map((problem) => ({ field: problem.path || 'root', message: problem.message })),
      ruleErrors: [],
      stopped: true,
    }
  }

  const result = draft.validate()
  const openTargets = new Set(
    batch.open.filter((target) => target.required).map((target) => `${TARGET_ROOTS[target.kind]}.${target.key}`),
  )
  const faults = result.errors.filter((error) => !openTargets.has(error.field))
  if (faults.length > 0) return { success: false, errors: faults, ruleErrors: [], stopped: false }
  return {
    success: true,
    ...filledDraft(draft),
    open: result.valid ? [] : formatPayloadErrors(result.errors, result.rules.errors),
    notChecked: result.rules.notChecked ?? [],
  }
}

/** Print validation errors and failed rules, one per line. */
export function printPayloadErrors(errors: ValidationError[], ruleErrors: RuleValidationResult[]): void {
  for (const line of formatPayloadErrors(errors, ruleErrors)) console.error(`  - ${line}`)
}

export const FIT_WARNING_GUIDANCE =
  "Shorten each value to fit without changing its meaning, follow the field's instructions when shown, never invent an acronym for a proper name, and note the full value in your report."

export function formatRenderProblem(problem: Pick<ValidationError, 'field' | 'message'>): string {
  return `${problem.field}: ${problem.message.replace(/^Layer "[^"]*": /, '')}`
}

export function formatRenderProblems(problems: readonly ValidationError[]): string[] {
  return problems.map(formatRenderProblem)
}

function pathMeta(form: Form, dataPath: string): { label?: string; description?: string } | undefined {
  const [root, ...segments] = dataPath.match(/[^.[\]]+/g) ?? []
  if (root === 'parties') {
    const role = segments[0]
    if (role === undefined || form.parties === undefined || !Object.hasOwn(form.parties, role)) return undefined
    const party = form.parties[role]
    return party === undefined ? undefined : { label: party.label, description: party.description }
  }
  if (root !== 'fields') return undefined
  let fields: Record<string, FormField> | undefined = form.fields
  let field: FormField | undefined
  for (const segment of segments) {
    if (/^\d+$/.test(segment)) {
      field = field?.type === 'list' ? field.item : undefined
    } else field = fields !== undefined && Object.hasOwn(fields, segment) ? fields[segment] : undefined
    fields = field?.type === 'fieldset' ? field.fields : undefined
  }
  return field === undefined ? undefined : { label: field.label, description: field.description }
}

export function fieldText(form: Form, dataPath: string): string {
  const meta = pathMeta(form, dataPath)
  if (meta === undefined) return ''
  return [meta.label, meta.description].filter((part) => part !== undefined && part !== '').join(' — ')
}

export function fieldDescriptionText(form: Form, dataPath: string): string {
  const meta = pathMeta(form, dataPath)
  if (meta?.description === undefined || meta.description.trim() === '') return ''
  return [meta.label, meta.description].filter((part) => part !== undefined && part !== '').join(' — ')
}

export function formatPayloadErrors(errors: ValidationError[], ruleErrors: RuleValidationResult[]): string[] {
  return [
    ...errors.map((error) => `${error.field || 'root'}: ${error.message}`),
    ...ruleErrors.map((rule) => `rules.${rule.ruleId}: ${rule.message ?? 'Rule failed'}`),
  ]
}
