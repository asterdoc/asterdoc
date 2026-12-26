import { parse, type Expr, type Identifier } from '@asterdoc/expr'
import { joinedBindingTemplate, PdfBindingSyntaxError } from '@asterdoc/render'
import { describePatternProblem, findPatternProblem, RATING_DEFAULTS, type SchemaVersion } from '@asterdoc/schemas'
import { UnconvertibleValueError } from './errors'
import { asUnicodePattern } from './unicode-pattern'

/** A parsed artifact as a plain JSON object. */
export type ArtifactObject = Record<string, unknown>

/**
 * Converts an artifact from one schema version to the next.
 *
 * `apply` receives a private copy it may change and returns the converted
 * artifact. When it meets a value it cannot convert safely it throws
 * `UnconvertibleValueError` naming the value, and the migration changes nothing.
 */
export interface MigrationStep {
  readonly from: SchemaVersion
  readonly to: SchemaVersion
  /** What the step changes, in one sentence. */
  readonly summary: string
  apply(artifact: ArtifactObject): ArtifactObject
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const MAX_TEMPLATE_LENGTH = 2000

function joinedBinding(binding: unknown, path: readonly string[]): unknown {
  const joined =
    typeof binding === 'string'
      ? binding
      : isRecord(binding) && typeof binding.path === 'string'
        ? binding.path
        : undefined
  if (joined === undefined || !joined.includes(',')) return binding
  if (isRecord(binding) && binding.part !== undefined) {
    throw new UnconvertibleValueError(
      path,
      binding,
      'a joined binding prints whole values, so it takes no part; bind each part to its own field.',
    )
  }
  let template: string
  try {
    template = joinedBindingTemplate(joined)
  } catch (error) {
    if (!(error instanceof PdfBindingSyntaxError)) throw error
    throw new UnconvertibleValueError(path, binding, error.message)
  }
  if (template.length > MAX_TEMPLATE_LENGTH) {
    throw new UnconvertibleValueError(
      path,
      binding,
      `the template that prints the same text is longer than ${MAX_TEMPLATE_LENGTH} characters; write the binding as a template.`,
    )
  }
  return isRecord(binding) && binding.format !== undefined ? { template, format: binding.format } : { template }
}

function joinedBindingsToTemplates(artifact: ArtifactObject): ArtifactObject {
  const { layers } = artifact
  if (!isRecord(layers)) return artifact
  for (const [key, layer] of Object.entries(layers)) {
    if (!isRecord(layer) || !isRecord(layer.bindings)) continue
    for (const [field, binding] of Object.entries(layer.bindings)) {
      layer.bindings[field] = joinedBinding(binding, ['layers', key, 'bindings', field])
    }
  }
  return artifact
}

const NAMED_PARTS = ['fields', 'parties', 'annexes', 'defs', 'rules', 'layers'] as const

function refuseObjectMemberName(name: unknown, path: readonly string[]): void {
  if (typeof name !== 'string' || !(name in Object.prototype)) return
  throw new UnconvertibleValueError(
    path,
    name,
    'every object already has a member of this name, so it can no longer name a part of an artifact. Rename it here and wherever the artifact, its templates and its stored data use it.',
  )
}

function refuseObjectMemberNames(named: unknown, path: readonly string[]): void {
  if (!isRecord(named)) return
  for (const name of Object.keys(named)) refuseObjectMemberName(name, path)
}

function refuseListedObjectMemberNames(listed: unknown, member: string, path: string): void {
  if (!Array.isArray(listed)) return
  for (const [index, entry] of listed.entries()) {
    if (isRecord(entry)) refuseObjectMemberName(entry[member], [path, String(index), member])
  }
}

function compilesWithoutTheUnicodeFlag(pattern: string): boolean {
  try {
    new RegExp(pattern)
    return true
  } catch {
    return false
  }
}

function unicodePattern(pattern: string, path: readonly string[]): string {
  const converted = asUnicodePattern(pattern)
  const problem = findPatternProblem(converted)
  if (!problem) return converted
  const subject = converted === pattern ? 'the pattern' : `the pattern, now written ${JSON.stringify(converted)},`
  throw new UnconvertibleValueError(
    path,
    pattern,
    problem === 'invalid' && compilesWithoutTheUnicodeFlag(pattern)
      ? 'a pattern is now read as a Unicode regular expression, and this one uses an escape or a repeat that has no equal there, such as an octal escape. Write it another way.'
      : `${describePatternProblem(problem, subject)}.`,
  )
}

function convertField(field: unknown, path: readonly string[]): void {
  if (!isRecord(field)) return
  if (field.type === 'list') return convertField(field.item, [...path, 'item'])
  if (field.type === 'fieldset') return convertFields(field.fields, [...path, 'fields'])
  if (typeof field.pattern === 'string') field.pattern = unicodePattern(field.pattern, [...path, 'pattern'])
  if (field.type !== 'rating') return
  const min = typeof field.min === 'number' ? field.min : RATING_DEFAULTS.min
  const max = typeof field.max === 'number' ? field.max : RATING_DEFAULTS.max
  if (min <= max) return
  throw new UnconvertibleValueError(
    path,
    { min: field.min, max: field.max },
    `a rating runs from ${RATING_DEFAULTS.min} to ${RATING_DEFAULTS.max} unless it states other bounds, so no value fits this one; state both min and max.`,
  )
}

function convertFields(fields: unknown, path: readonly string[]): void {
  refuseObjectMemberNames(fields, path)
  if (!isRecord(fields)) return
  for (const [key, field] of Object.entries(fields)) convertField(field, [...path, key])
}

function identifiersIn(node: Expr): Identifier[] {
  switch (node.kind) {
    case 'Identifier':
      return [node]
    case 'Member':
      return identifiersIn(node.object)
    case 'Index':
      return [node.object, node.index].flatMap(identifiersIn)
    case 'Unary':
      return identifiersIn(node.operand)
    case 'Binary':
    case 'Logical':
      return [node.left, node.right].flatMap(identifiersIn)
    case 'Membership':
      return [node.element, node.collection].flatMap(identifiersIn)
    case 'Conditional':
      return [node.test, node.consequent, node.alternate].flatMap(identifiersIn)
    case 'Call':
      return node.args.flatMap(identifiersIn)
    case 'ArrayLiteral':
      return node.elements.flatMap(identifiersIn)
    default:
      return []
  }
}

const MAX_RULE_LENGTH = 2000

/**
 * The rule with `fields.` before each field it named without it. A computed
 * value of the same name, `fields` and `parties` were what the name read, so
 * those stay. An expression that does not parse stays, for validation to report.
 */
function prefixedRule(expr: string, fields: Record<string, unknown>, defs: unknown, path: readonly string[]): string {
  const { ast } = parse(expr)
  if (!ast) return expr
  const namesField = ({ name }: Identifier): boolean =>
    Object.hasOwn(fields, name) &&
    name !== 'fields' &&
    name !== 'parties' &&
    !(isRecord(defs) && Object.hasOwn(defs, name))
  const converted = identifiersIn(ast)
    .filter(namesField)
    .map(({ span }) => span.start.offset)
    .sort((a, b) => b - a)
    .reduce((text, at) => `${text.slice(0, at)}fields.${text.slice(at)}`, expr)
  if (converted.length <= MAX_RULE_LENGTH || converted === expr) return converted
  throw new UnconvertibleValueError(
    path,
    expr,
    `a rule now reads a field as "fields.<id>", and with that this rule is longer than ${MAX_RULE_LENGTH} characters; move a part of it to a computed value in defs.`,
  )
}

function convertRules({ rules, fields, defs }: ArtifactObject): void {
  if (!isRecord(rules) || !isRecord(fields)) return
  for (const [key, rule] of Object.entries(rules)) {
    if (!isRecord(rule) || typeof rule.expr !== 'string') continue
    rule.expr = prefixedRule(rule.expr, fields, defs, ['rules', key, 'expr'])
  }
}

function namesRatingsPatternsAndRules(artifact: ArtifactObject): ArtifactObject {
  for (const part of NAMED_PARTS) refuseObjectMemberNames(artifact[part], [part])
  for (const [key, layer] of Object.entries(isRecord(artifact.layers) ? artifact.layers : {})) {
    if (isRecord(layer)) refuseObjectMemberNames(layer.signatures, ['layers', key, 'signatures'])
  }
  refuseListedObjectMemberNames(artifact.contents, 'key', 'contents')
  refuseListedObjectMemberNames(artifact.items, 'id', 'items')
  convertFields(artifact.fields, ['fields'])
  convertRules(artifact)
  return artifact
}

const DATE_PART_PATTERNS: Readonly<Record<string, string>> = {
  year: 'YYYY',
  month: 'MM',
  day: 'DD',
}

const TEMPLATE_TAG = /\{\{\{[\s\S]*?\}\}\}|\{\{[\s\S]*?\}\}/g
const MODIFIER_ENTRY =
  /\s*([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)\s*=\s*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\u201C(?:\\.|[^\u201D\\])*\u201D|\u2018(?:\\.|[^\u2019\\])*\u2019|-?\d+(?:\.\d+)?|(?:true|false)\b)\s*/g

function firstSinglePipe(source: string): number {
  let quote: string | undefined
  for (let index = 0; index < source.length; index++) {
    const char = source[index]!
    if (quote !== undefined) {
      if (char === '\\') index++
      else if (char === quote) quote = undefined
      continue
    }
    if (char === '"' || char === "'") quote = char
    else if (char === '|') {
      if (source[index + 1] === '|') index++
      else return index
    }
  }
  return -1
}

function unquoteModifierString(raw: string): string | undefined {
  const first = raw[0]
  const last = raw.at(-1)
  if (
    (first === '"' && last === '"') ||
    (first === "'" && last === "'") ||
    (first === '\u201C' && last === '\u201D') ||
    (first === '\u2018' && last === '\u2019')
  ) {
    return raw.slice(1, -1)
  }
  return undefined
}

function rewriteDatePartModifiers(modifiers: string): string {
  const items: Array<{ key: string; raw: string; datePattern?: string }> = []
  let cursor = 0
  let hasDatePart = false
  while (cursor < modifiers.length) {
    MODIFIER_ENTRY.lastIndex = cursor
    const match = MODIFIER_ENTRY.exec(modifiers)
    if (!match || match.index !== cursor) return modifiers
    const key = match[1]!
    const entryText = match[0].trim()
    const eq = entryText.indexOf('=')
    const valueText = entryText.slice(eq + 1).trim()
    const unquoted = key === 'part' ? unquoteModifierString(valueText) : undefined
    const datePattern = unquoted !== undefined ? DATE_PART_PATTERNS[unquoted] : undefined
    if (datePattern !== undefined) hasDatePart = true
    items.push({ key, raw: entryText, ...(datePattern !== undefined && { datePattern }) })
    cursor = match.index + match[0].length
    if (cursor < modifiers.length) {
      if (modifiers[cursor] !== ',') return modifiers
      cursor++
    }
  }
  if (!hasDatePart) return modifiers
  const rewritten = items
    .filter((item) => item.key !== 'date.pattern')
    .map((item) => (item.datePattern !== undefined ? `date.pattern=${JSON.stringify(item.datePattern)}` : item.raw))
  const leading = /^\s*/.exec(modifiers)?.[0] ?? ''
  const trailing = /\s*$/.exec(modifiers)?.[0] ?? ''
  return `${leading}${rewritten.join(', ')}${trailing}`
}

function migrateTemplateDateParts(source: string): string {
  return source.replace(TEMPLATE_TAG, (token) => {
    const triple = token.startsWith('{{{')
    const open = triple ? '{{{' : '{{'
    const close = triple ? '}}}' : '}}'
    const inner = token.slice(open.length, -close.length)
    const trimmed = inner.trim()
    if (
      !triple &&
      (trimmed.startsWith('!') || trimmed.startsWith('#') || trimmed.startsWith('/') || trimmed === 'else')
    ) {
      return token
    }
    const pipe = firstSinglePipe(inner)
    if (pipe === -1) return token
    const before = inner.slice(0, pipe + 1)
    const after = inner.slice(pipe + 1)
    const rewritten = rewriteDatePartModifiers(after)
    return rewritten === after ? token : `${open}${before}${rewritten}${close}`
  })
}

function datePartsToDatePatterns(artifact: ArtifactObject): ArtifactObject {
  const { layers } = artifact
  if (!isRecord(layers)) return artifact
  for (const layer of Object.values(layers)) {
    if (!isRecord(layer)) continue
    if (layer.kind === 'inline' && typeof layer.text === 'string') {
      layer.text = migrateTemplateDateParts(layer.text)
    }
    if (!isRecord(layer.bindings)) continue
    for (const binding of Object.values(layer.bindings)) {
      if (!isRecord(binding)) continue
      if (typeof binding.part === 'string' && Object.hasOwn(DATE_PART_PATTERNS, binding.part)) {
        const pattern = DATE_PART_PATTERNS[binding.part]!
        delete binding.part
        const format = isRecord(binding.format) ? { ...binding.format } : {}
        const date = isRecord(format.date) ? { ...format.date } : {}
        date.pattern = pattern
        format.date = date
        binding.format = format
      }
      if (typeof binding.template === 'string') {
        binding.template = migrateTemplateDateParts(binding.template)
      }
    }
  }
  return artifact
}

/**
 * Every migration step, in version order. Each step leads from one published
 * version to the next, so a chain exists from every version to the current one.
 */
export const MIGRATION_STEPS: readonly MigrationStep[] = [
  {
    from: '2026-10-28',
    to: '2026-11-06',
    summary: 'Adds the optional format.date setting to PDF layers; an artifact needs no change.',
    apply: (artifact) => artifact,
  },
  {
    from: '2026-11-06',
    to: '2026-11-10',
    summary: 'Adds the optional value-formatting settings; an artifact needs no change.',
    apply: (artifact) => artifact,
  },
  {
    from: '2026-11-10',
    to: '2026-11-12',
    summary:
      'Adds template bindings to PDF layers and removes comma-joined bindings; each joined binding becomes the template that prints the same text.',
    apply: joinedBindingsToTemplates,
  },
  {
    from: '2026-11-12',
    to: '2026-11-17',
    summary:
      'Adds countryCode to phone fields, and the standard font names "Helvetica" and "Courier" as a PDF layer\'s font and a binding object\'s font. Nothing is added for you: a PDF binding to areaCode or subscriberNumber, or a phone.region format that refuses other plans, now needs the phone field to state its countryCode, and validate names the field and the code to add.',
    apply: (artifact) => artifact,
  },
  {
    from: '2026-11-17',
    to: '2026-11-26',
    summary:
      'Adds filledBy to a form, a field, a party role and an annex: the party role that gives the item, or null for an item that no party gives. Nothing is added for you: a form with no filledBy works as before.',
    apply: (artifact) => artifact,
  },
  {
    from: '2026-11-26',
    to: '2026-12-04',
    summary:
      "phone.region on a layer or binding names the numbering plan a box is written in and refuses no number, so it can sit on a phone field that accepts every plan; reading a national number back on such a field assumes the region's calling code and marks the value lossy. The field's countryCode alone says which numbers are allowed. Nothing in the file changes.",
    apply: (artifact) => artifact,
  },
  {
    from: '2026-12-04',
    to: '2026-12-22',
    summary:
      'An address may leave out region and postalCode where its country does not use them, an option label may have 1000 characters, and a rating field with no min, max or step takes 1 to 5 in steps of 1. A field pattern is read as a Unicode regular expression: an escape it does not need, such as \\- outside a class, is rewritten to the same meaning, \\p{L} names a character property, and a character such as an emoji counts as one. A rule reads a field as fields.<id>, as every other expression does: a field a rule named without the prefix gets it. Nothing else in the file changes. An artifact does not convert, and must be corrected by hand, when it uses a name that every object already has, such as constructor or toString, when a rating states one bound outside the other default, or when a pattern has a backreference, a lookbehind or an inline modifier, can run for seconds, or is too complex to check, or when a rule is longer than 2000 characters with the prefix.',
    apply: namesRatingsPatternsAndRules,
  },
  {
    from: '2026-12-22',
    to: '2026-12-23',
    summary:
      'Replaces the three fixed date patterns with a calendar date pattern token grammar (YYYY, YY, MMMM, MMM, MM, M, DD, D and separators) plus optional date.century for two-digit year read-back, and retires date binding parts (year, month, day) in favor of format.date.pattern. Each date part binding or template placeholder becomes format.date.pattern "YYYY", "MM", or "DD".',
    apply: datePartsToDatePatterns,
  },
  {
    from: '2026-12-23',
    to: '2026-12-25',
    summary:
      'Adds optional continuesIn to PDF layer binding objects so long text flows across chained AcroForm text boxes; an artifact needs no change.',
    apply: (artifact) => artifact,
  },
]
