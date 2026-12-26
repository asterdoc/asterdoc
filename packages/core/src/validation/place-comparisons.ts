import { parse, type Expr } from '@asterdoc/expr'
import { parseBinding, PdfBindingSyntaxError } from '@asterdoc/render'
import { docxTemplateExpressions } from '@asterdoc/render/docx'
import { textTemplateExpressions, type TemplateExpression } from '@asterdoc/render/text'
import { isDocxMimeType, isPdfMimeType, isTextTemplateMimeType } from '@asterdoc/schemas'
import type { AddressField, Form, FormField, Resolver } from '@asterdoc/types'
import { definitionExpressionLeaves } from '@/logic/shared/defs-dependencies'
import type { LayerValidationIssue } from './pdf-layers'

type Path = (string | number)[]
type PathSegment = { readonly kind: 'key'; readonly value: string } | { readonly kind: 'index' }

interface ScopedField {
  readonly field: FormField
  readonly fieldPath: string
}

interface UncodedAddressMember {
  readonly field: AddressField
  readonly fieldPath: string
  readonly member: 'country' | 'region'
}

function isMoneyExpression(amount: unknown): amount is { type: 'money'; value: { amount: string; currency: string } } {
  return (
    typeof amount === 'object' &&
    amount !== null &&
    (amount as { type?: unknown }).type === 'money' &&
    typeof (amount as { value?: unknown }).value === 'object' &&
    (amount as { value: { amount?: unknown } }).value !== null &&
    typeof (amount as { value: { amount?: unknown } }).value.amount === 'string' &&
    typeof (amount as { value: { currency?: unknown } }).value.currency === 'string'
  )
}

function isNonEmptyStringLiteral(node: Expr): boolean {
  return node.kind === 'StringLiteral' && node.value.length > 0
}

function extractPathSegments(node: Expr): PathSegment[] | undefined {
  if (node.kind === 'Identifier') return [{ kind: 'key', value: node.name }]
  if (node.kind === 'Member') {
    const base = extractPathSegments(node.object)
    return base ? [...base, { kind: 'key', value: node.property }] : undefined
  }
  if (node.kind === 'Index') {
    const base = extractPathSegments(node.object)
    if (!base) return undefined
    if (node.index.kind === 'StringLiteral') {
      const key = node.index.value
      return key === '' || key.includes('.') ? undefined : [...base, { kind: 'key', value: key }]
    }
    if (node.index.kind === 'NumberLiteral' && /^\d+$/.test(node.index.value)) {
      return [...base, { kind: 'index' }]
    }
  }
  return undefined
}

function resolveTemplateLoopTarget(
  fields: Record<string, FormField> | undefined,
  sourcePath: string,
): ScopedField | undefined {
  const parts = sourcePath.split('.')
  if (parts.length < 2 || parts[0] !== 'fields' || !fields) return undefined
  const first = parts[1]!
  if (!Object.hasOwn(fields, first)) return undefined
  let current: FormField = fields[first]!
  let fieldPath = `fields.${first}`
  let index = 2
  while (index < parts.length) {
    const part = parts[index]!
    const isIndex = /^\d+$/.test(part)
    if (current.type === 'list') {
      current = current.item
      if (isIndex) index++
      continue
    }
    if (current.type === 'fieldset') {
      if (isIndex || !Object.hasOwn(current.fields, part)) return undefined
      current = current.fields[part]!
      fieldPath = `${fieldPath}.${part}`
      index++
      continue
    }
    return undefined
  }
  if (current.type !== 'list') return undefined
  return { field: current.item, fieldPath }
}

function templateAliasScope(
  fields: Record<string, FormField> | undefined,
  aliases: Readonly<Record<string, string>>,
): Readonly<Record<string, ScopedField>> {
  const scope: Record<string, ScopedField> = {}
  for (const [name, sourcePath] of Object.entries(aliases)) {
    const resolved = resolveTemplateLoopTarget(fields, sourcePath)
    if (resolved) scope[name] = resolved
  }
  return scope
}

function resolveUncodedAddressMember(
  node: Expr,
  fields: Record<string, FormField> | undefined,
  aliases: Readonly<Record<string, ScopedField>>,
): UncodedAddressMember | undefined {
  const segments = extractPathSegments(node)
  if (!segments || segments.length < 2) return undefined
  const head = segments[0]!
  if (head.kind !== 'key') return undefined

  let current: FormField
  let fieldPath: string
  let index: number

  if (head.value === 'fields') {
    const first = segments[1]
    if (!fields || segments.length < 3 || first?.kind !== 'key' || !Object.hasOwn(fields, first.value)) {
      return undefined
    }
    current = fields[first.value]!
    fieldPath = `fields.${first.value}`
    index = 2
  } else if (Object.hasOwn(aliases, head.value)) {
    const scoped = aliases[head.value]!
    current = scoped.field
    fieldPath = scoped.fieldPath
    index = 1
  } else {
    return undefined
  }

  while (index < segments.length) {
    const segment = segments[index]!
    if (current.type === 'list') {
      current = current.item
      if (segment.kind === 'index') index++
      continue
    }
    if (current.type === 'fieldset') {
      if (segment.kind !== 'key' || !Object.hasOwn(current.fields, segment.value)) return undefined
      current = current.fields[segment.value]!
      fieldPath = `${fieldPath}.${segment.value}`
      index++
      continue
    }
    if (current.type === 'address') {
      if (
        index === segments.length - 1 &&
        segment.kind === 'key' &&
        (segment.value === 'country' || segment.value === 'region') &&
        current.codes !== true
      ) {
        return { field: current, fieldPath, member: segment.value }
      }
      return undefined
    }
    return undefined
  }

  return undefined
}

function collectComparisons(
  node: Expr,
  fields: Record<string, FormField> | undefined,
  aliases: Readonly<Record<string, ScopedField>>,
  found: UncodedAddressMember[],
): void {
  switch (node.kind) {
    case 'Binary':
      if (node.op === '==' || node.op === '!=') {
        if (isNonEmptyStringLiteral(node.right)) {
          const hit = resolveUncodedAddressMember(node.left, fields, aliases)
          if (hit) found.push(hit)
        }
        if (isNonEmptyStringLiteral(node.left)) {
          const hit = resolveUncodedAddressMember(node.right, fields, aliases)
          if (hit) found.push(hit)
        }
      }
      collectComparisons(node.left, fields, aliases, found)
      collectComparisons(node.right, fields, aliases, found)
      return
    case 'Membership':
      if (node.collection.kind === 'ArrayLiteral' && node.collection.elements.some(isNonEmptyStringLiteral)) {
        const hit = resolveUncodedAddressMember(node.element, fields, aliases)
        if (hit) found.push(hit)
      }
      collectComparisons(node.element, fields, aliases, found)
      collectComparisons(node.collection, fields, aliases, found)
      return
    case 'ArrayLiteral':
      for (const element of node.elements) collectComparisons(element, fields, aliases, found)
      return
    case 'Member':
      collectComparisons(node.object, fields, aliases, found)
      return
    case 'Index':
      collectComparisons(node.object, fields, aliases, found)
      collectComparisons(node.index, fields, aliases, found)
      return
    case 'Unary':
      collectComparisons(node.operand, fields, aliases, found)
      return
    case 'Logical':
      collectComparisons(node.left, fields, aliases, found)
      collectComparisons(node.right, fields, aliases, found)
      return
    case 'Conditional':
      collectComparisons(node.test, fields, aliases, found)
      collectComparisons(node.consequent, fields, aliases, found)
      collectComparisons(node.alternate, fields, aliases, found)
      return
    case 'Call':
      for (const arg of node.args) collectComparisons(arg, fields, aliases, found)
      return
    case 'NumberLiteral':
    case 'StringLiteral':
    case 'BooleanLiteral':
    case 'NullLiteral':
    case 'Identifier':
      return
  }
}

function warningMessage(path: Path, match: UncodedAddressMember): string {
  const memberPath = `${match.fieldPath}.${match.member}`
  const example = match.member === 'country' ? '"United States" or "US"' : '"Texas" or "TX"'
  const alternative = match.member === 'country' ? 'country' : 'region'
  return `Expression at "${path.join('.')}" compares "${memberPath}" against a literal string, but "${match.fieldPath}" does not set codes: true, so .${match.member} stores whatever text the fill passes (for example ${example}). Set "codes": true on "${match.fieldPath}" if ISO codes fit, or use a ${alternative} field.`
}

class ComparisonCollector {
  readonly issues: LayerValidationIssue[] = []
  private readonly seen = new Set<string>()

  constructor(private readonly fields: Record<string, FormField> | undefined) {}

  checkAst(ast: Expr, path: Path, aliases: Readonly<Record<string, ScopedField>> = {}): void {
    const matches: UncodedAddressMember[] = []
    collectComparisons(ast, this.fields, aliases, matches)
    for (const match of matches) {
      const key = `${path.join('\u0000')}\u0001${match.fieldPath}.${match.member}`
      if (this.seen.has(key)) continue
      this.seen.add(key)
      this.issues.push({
        message: warningMessage(path, match),
        path,
        severity: 'warning',
        code: 'address-code-comparison',
      })
    }
  }

  checkSource(source: unknown, path: Path, aliases: Readonly<Record<string, ScopedField>> = {}): void {
    if (typeof source !== 'string') return
    const { ast } = parse(source)
    if (ast) this.checkAst(ast, path, aliases)
  }

  checkTemplateExpressions(expressions: readonly TemplateExpression[], path: Path): void {
    for (const entry of expressions) {
      this.checkAst(entry.ast, path, templateAliasScope(this.fields, entry.aliases))
    }
  }
}

function collectFieldComparisons(
  fields: Record<string, FormField> | undefined,
  basePath: Path,
  fieldPathPrefix: string,
  aliases: Readonly<Record<string, ScopedField>>,
  collector: ComparisonCollector,
): void {
  if (!fields) return
  for (const [fieldId, field] of Object.entries(fields)) {
    const path = [...basePath, fieldId]
    const fieldPath = `${fieldPathPrefix}.${fieldId}`
    collector.checkSource(field.required, [...path, 'required'], aliases)
    collector.checkSource(field.visible, [...path, 'visible'], aliases)
    if (field.type === 'fieldset') {
      collectFieldComparisons(field.fields, [...path, 'fields'], fieldPath, aliases, collector)
    } else if (field.type === 'list') {
      const nextAliases: Record<string, ScopedField> = {
        item: { field: field.item, fieldPath },
        ...(aliases.item !== undefined && { parent: aliases.item }),
      }
      collectListItemComparisons(field.item, [...path, 'item'], fieldPath, nextAliases, collector)
    }
  }
}

function collectListItemComparisons(
  item: FormField,
  itemPath: Path,
  fieldPath: string,
  aliases: Readonly<Record<string, ScopedField>>,
  collector: ComparisonCollector,
): void {
  collector.checkSource(item.required, [...itemPath, 'required'], aliases)
  collector.checkSource(item.visible, [...itemPath, 'visible'], aliases)
  if (item.type === 'fieldset') {
    collectFieldComparisons(item.fields, [...itemPath, 'fields'], fieldPath, aliases, collector)
  } else if (item.type === 'list') {
    const nextAliases: Record<string, ScopedField> = {
      item: { field: item.item, fieldPath },
      ...(aliases.item !== undefined && { parent: aliases.item }),
    }
    collectListItemComparisons(item.item, [...itemPath, 'item'], fieldPath, nextAliases, collector)
  }
}

export function validatePlaceComparisons(form: Form): LayerValidationIssue[] {
  const collector = new ComparisonCollector(form.fields)

  for (const [key, expr] of Object.entries(form.defs ?? {})) {
    for (const leaf of definitionExpressionLeaves(expr.value, ['defs', key, 'value'])) {
      collector.checkSource(leaf.expression, [...leaf.path])
    }
  }

  for (const [ruleId, rule] of Object.entries(form.rules ?? {})) {
    collector.checkSource(rule.expr, ['rules', ruleId, 'expr'])
  }

  collectFieldComparisons(form.fields, ['fields'], 'fields', {}, collector)

  for (const [annexId, annex] of Object.entries(form.annexes ?? {})) {
    if (!annex) continue
    collector.checkSource(annex.required, ['annexes', annexId, 'required'])
    collector.checkSource(annex.visible, ['annexes', annexId, 'visible'])
  }

  for (const [partyId, party] of Object.entries(form.parties ?? {})) {
    collector.checkSource(party.required, ['parties', partyId, 'required'])
    const payment = party.payment
    if (!payment || !isMoneyExpression(payment.amount)) continue
    collector.checkSource(payment.amount.value.amount, ['parties', partyId, 'payment', 'amount', 'value', 'amount'])
    collector.checkSource(payment.amount.value.currency, ['parties', partyId, 'payment', 'amount', 'value', 'currency'])
  }

  for (const [layerKey, layer] of Object.entries(form.layers ?? {})) {
    if (layer.kind === 'inline' && isTextTemplateMimeType(layer.mimeType)) {
      collector.checkTemplateExpressions(textTemplateExpressions(layer.text), ['layers', layerKey, 'text'])
      continue
    }
    if (layer.kind === 'file' && isPdfMimeType(layer.mimeType) && layer.bindings) {
      for (const [bindingKey, value] of Object.entries(layer.bindings)) {
        let parsed
        try {
          parsed = parseBinding(value)
        } catch (error) {
          if (error instanceof PdfBindingSyntaxError) continue
          throw error
        }
        if (parsed.template) {
          collector.checkTemplateExpressions(textTemplateExpressions(parsed.template.source), [
            'layers',
            layerKey,
            'bindings',
            bindingKey,
          ])
        }
      }
    }
  }

  return collector.issues
}

export async function validateFilePlaceComparisons(form: Form, resolver: Resolver): Promise<LayerValidationIssue[]> {
  const collector = new ComparisonCollector(form.fields)
  for (const [layerKey, layer] of Object.entries(form.layers ?? {})) {
    if (layer.kind !== 'file') continue
    const isText = isTextTemplateMimeType(layer.mimeType)
    const isDocx = isDocxMimeType(layer.mimeType)
    if (!isText && !isDocx) continue
    let bytes: Uint8Array
    try {
      bytes = await resolver.read(layer.path)
    } catch {
      continue
    }
    const expressions = isText
      ? textTemplateExpressions(new TextDecoder().decode(bytes))
      : docxTemplateExpressions(bytes)
    collector.checkTemplateExpressions(expressions, ['layers', layerKey])
  }
  return collector.issues
}
