/**
 * Compiles field patterns.
 *
 * The rule a pattern must pass is `@asterdoc/schemas`' field pattern rule, so a
 * pattern the schema accepts compiles here, and compiles the same way: as a
 * Unicode regular expression.
 */

import { describePatternProblem, findPatternProblem, type PatternProblem } from '@asterdoc/schemas'

/**
 * Error thrown when a pattern is unsafe or invalid
 */
export class UnsafePatternError extends Error {
  constructor(
    message: string,
    public pattern: string,
    public reason: PatternProblem,
  ) {
    super(message)
    this.name = 'UnsafePatternError'
  }
}

/**
 * Validate that a regex pattern compiles and is safe from ReDoS attacks
 *
 * @param pattern - The regex pattern string to validate
 * @param fieldName - Optional field name for error messages
 * @throws UnsafePatternError if the pattern is unsafe or invalid
 */
export function assertSafePattern(pattern: string, fieldName?: string): void {
  const problem = findPatternProblem(pattern)
  if (!problem) return
  const fieldContext = fieldName ? ` in field "${fieldName}"` : ''
  throw new UnsafePatternError(describePatternProblem(problem, `Regex pattern${fieldContext}`), pattern, problem)
}

/**
 * Check if a pattern is safe without throwing
 *
 * @param pattern - The regex pattern string to check
 * @returns Object with safe flag and optional error details
 */
export function isSafePattern(pattern: string): {
  safe: boolean
  reason?: PatternProblem
  message?: string
} {
  const problem = findPatternProblem(pattern)
  return problem ? { safe: false, reason: problem, message: describePatternProblem(problem) } : { safe: true }
}

/**
 * Compile a pattern after validating it is safe
 *
 * @param pattern - The regex pattern string
 * @param fieldName - Optional field name for error messages
 * @returns A RegExp with the `u` flag
 * @throws UnsafePatternError if the pattern is unsafe
 */
export function createSafeRegex(pattern: string, fieldName?: string): RegExp {
  assertSafePattern(pattern, fieldName)
  return new RegExp(pattern, 'u')
}
