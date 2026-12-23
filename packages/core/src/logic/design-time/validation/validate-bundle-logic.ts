import type { StandardSchemaV1 } from '@standard-schema/spec'
import type { Bundle, BundleContentItem, CondExpr } from '@asterdoc/types'
import { createTypeEnv, T } from '@asterdoc/expr'
import { parseExpression } from './expression-parser'
import { validateFormDefs } from './validate-form-logic'
import { buildBundleTypeAcc } from '../type-checking'
import { isInlineBundleArtifact, isFormArtifact, isBundleArtifact } from '../../shared/artifact-guards'
import {
  unknownVariableMessage,
  validateReservedDefinitionNames,
  validateDefsSection,
  typeCheckBooleanExpression,
  typeCheckDefsExpressions,
  type LogicValidationIssue,
  type LogicValidationOptions,
} from './shared'
import { definitionExpressionLeaves, defsDependencyExpressions } from '../../shared/defs-dependencies'
import { contentReferences, dottedHyphenProblem, readsUnavailableContent } from '../../shared/content-references'

/**
 * Validates all defs expressions in a Bundle artifact.
 *
 * Checks:
 * 1. Expression syntax using the @asterdoc/expr parser
 * 2. Variable references exist, in definitions and in every include condition
 * 3. Definitions have no dependency cycle
 * 4. Recursively validates inline form and bundle artifacts
 * 5. Definitions return their declared type, and include conditions return boolean
 *
 * A reference into an inline part is checked against that part. A reference
 * into a path or registry part cannot be checked, because its definition is
 * not here; it is read when the part is supplied. A key with a hyphen is
 * written in brackets: `forms["rental-app"].fields.pets`.
 *
 * @param bundle - The Bundle artifact to validate
 * @param options - Validation options
 * @returns Standard Schema result: { value } on success, { issues } on failure
 *
 * @example
 * ```typescript
 * const bundle: Bundle = {
 *   kind: 'bundle',
 *   name: 'test',
 *   version: '1.0.0',
 *   title: 'Test',
 *   defs: {
 *     needsForm: {
 *       type: 'boolean',
 *       value: 'forms.main.fields.required == true'
 *     }
 *   },
 *   contents: [
 *     { type: 'inline', key: 'main', artifact: { kind: 'form', ... } },
 *     { type: 'registry', key: 'optional', slug: '@org/forms/optional', include: 'needsForm' }
 *   ]
 * }
 *
 * validateBundleDefs(bundle)
 * ```
 */
export function validateBundleDefs(
  bundle: Bundle,
  options: LogicValidationOptions = {},
): StandardSchemaV1.Result<Bundle> {
  const { collectAllErrors = true } = options
  const issues: LogicValidationIssue[] = []

  // The valid variables are the reference paths of the bundle's type
  // environment: its definitions and every inline artifact's paths.
  const referenceTypes = buildBundleTypeAcc(bundle)
  const validVariables = new Set(Object.keys(referenceTypes))
  const misread = new Set<string>()

  if (!validateReservedDefinitionNames(bundle.defs, issues, collectAllErrors)) {
    return { issues }
  }

  const checkReferences = (expression: string, path: (string | number)[]): boolean => {
    const dotted = dottedHyphenProblem(bundle, expression)
    if (dotted) {
      issues.push({ message: dotted, path, expression })
      misread.add(expression)
      return collectAllErrors
    }
    for (const variable of contentReferences(expression)) {
      if (validVariables.has(variable) || readsUnavailableContent(bundle, variable)) continue
      issues.push({ message: unknownVariableMessage(variable, validVariables), path, expression, variable })
      if (!collectAllErrors) return false
    }
    return true
  }

  if (bundle.defs) {
    const leaves = Object.entries(bundle.defs).flatMap(([key, definition]) =>
      definitionExpressionLeaves(definition.value, ['defs', key, 'value']),
    )
    const mentioned = new Set(leaves.flatMap(({ expression }) => parseExpression(expression).variables))
    if (
      !validateDefsSection(bundle.defs, defsDependencyExpressions(bundle.defs), mentioned, issues, collectAllErrors)
    ) {
      return { issues }
    }
    for (const { expression, path } of leaves) {
      if (!checkReferences(expression, [...path])) return { issues }
    }
  }

  // Validate include conditions on content items
  for (let i = 0; i < bundle.contents.length; i++) {
    const item = bundle.contents[i]
    if (!item) continue
    const itemPath = ['contents', i]

    const include = getIncludeExpression(item)
    if (typeof include === 'string') {
      const parseResult = parseExpression(include)
      if (!parseResult.success) {
        issues.push({
          message: `Syntax error: ${parseResult.error}`,
          path: [...itemPath, 'include'],
          expression: include,
        })
        if (!collectAllErrors) {
          return { issues }
        }
      } else if (!checkReferences(include, [...itemPath, 'include'])) {
        return { issues }
      }
    }

    // Recursively validate inline Form artifacts
    if (isInlineBundleArtifact(item)) {
      if (isFormArtifact(item.artifact)) {
        const formResult = validateFormDefs(item.artifact, options)
        if (formResult.issues) {
          // Prefix the path with contents[i].artifact
          for (const issue of formResult.issues) {
            const logicIssue = issue as LogicValidationIssue
            issues.push({
              ...logicIssue,
              path: [...itemPath, 'artifact', ...logicIssue.path],
            })
          }
          if (!collectAllErrors) {
            return { issues }
          }
        }
      } else if (isBundleArtifact(item.artifact)) {
        // Recursively validate nested bundles
        const bundleResult = validateBundleDefs(item.artifact, options)
        if (bundleResult.issues) {
          for (const issue of bundleResult.issues) {
            const logicIssue = issue as LogicValidationIssue
            issues.push({
              ...logicIssue,
              path: [...itemPath, 'artifact', ...logicIssue.path],
            })
          }
          if (!collectAllErrors) {
            return { issues }
          }
        }
      }
    }
  }

  // Phase 2: Type checking of definitions and include expressions
  // Only proceed if syntax and variable validation passed (or collecting all errors)
  if (collectAllErrors || issues.length === 0) {
    for (const [key, definition] of Object.entries(bundle.defs ?? {})) {
      if (definition.type === 'boolean' && referenceTypes[key]?.kind === 'unknown') referenceTypes[key] = T.boolean
    }
    const typeEnv = createTypeEnv(referenceTypes, undefined, [])

    const readable = Object.entries(bundle.defs ?? {}).filter(
      ([, { value }]) => !definitionExpressionLeaves(value).some(({ expression }) => misread.has(expression)),
    )
    if (!typeCheckDefsExpressions(Object.fromEntries(readable), typeEnv, issues, collectAllErrors)) {
      return { issues }
    }

    for (let i = 0; i < bundle.contents.length; i++) {
      const item = bundle.contents[i]
      if (!item || misread.has(String(item.include))) continue
      if (
        !typeCheckBooleanExpression(
          getIncludeExpression(item),
          ['contents', i, 'include'],
          typeEnv,
          issues,
          collectAllErrors,
        )
      ) {
        return { issues }
      }
    }
  }

  return issues.length > 0 ? { issues } : { value: bundle }
}

/**
 * Helper to get include expression from a BundleContentItem.
 * Every reference kind supports the same optional condition.
 */
function getIncludeExpression(item: BundleContentItem): CondExpr | undefined {
  return item.include
}
