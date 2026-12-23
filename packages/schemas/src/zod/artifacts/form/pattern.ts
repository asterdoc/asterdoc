import { z } from 'zod'
import { MAX_PATTERN_INPUT_LENGTH, readPatternCost, UnboundedSyntaxError, type PatternCost } from './pattern-cost'

export { MAX_PATTERN_INPUT_LENGTH }

/** The longest regular expression a field `pattern` may hold. */
export const MAX_PATTERN_LENGTH = 500

/** Why a regular expression pattern is refused. */
export type PatternProblem = 'too_long' | 'invalid' | 'unsupported' | 'too_complex' | 'redos'

const COST_PROBLEMS: Record<PatternCost, PatternProblem | undefined> = {
  bounded: undefined,
  unbounded: 'redos',
  unknown: 'too_complex',
}

const MAX_REMEMBERED_PATTERNS = 500
const remembered = new Map<string, PatternProblem | undefined>()

function readPatternProblem(pattern: string): PatternProblem | undefined {
  try {
    new RegExp(pattern, 'u')
  } catch {
    return 'invalid'
  }
  try {
    return COST_PROBLEMS[readPatternCost(pattern)]
  } catch (error) {
    if (error instanceof UnboundedSyntaxError) return 'unsupported'
    throw error
  }
}

/**
 * Find why a regular expression pattern is unsafe to compile, if it is.
 *
 * A pattern is a Unicode regular expression, as JSON Schema defines it, so it
 * must compile with the `u` flag. It is refused as `redos` when some text of up
 * to `MAX_PATTERN_INPUT_LENGTH` characters could make a match run for
 * several seconds or longer, and as `too_complex` when it is too large to tell.
 */
export function findPatternProblem(pattern: string): PatternProblem | undefined {
  if (pattern.length > MAX_PATTERN_LENGTH) return 'too_long'
  if (remembered.has(pattern)) return remembered.get(pattern)
  const problem = readPatternProblem(pattern)
  if (remembered.size >= MAX_REMEMBERED_PATTERNS) remembered.clear()
  remembered.set(pattern, problem)
  return problem
}

const PATTERN_PROBLEM_PHRASES: Record<PatternProblem, string> = {
  too_long: `exceeds the maximum length of ${MAX_PATTERN_LENGTH} characters`,
  invalid:
    'has invalid regular expression syntax. A pattern is a Unicode expression: escape only characters that need it, so write "-" and not "\\-" outside a class',
  unsupported: 'uses a backreference, a lookbehind or an inline modifier, which a pattern cannot hold',
  too_complex:
    'is too complex to check for unsafe matching. Repeat smaller groups, or fewer times, and name fewer character properties',
  redos:
    'is unsafe: some text makes it try too many ways to match (ReDoS). Make each repeated part start or end with a character the next part cannot match',
}

/** The message that states a pattern problem, such as "Pattern has invalid regular expression syntax". */
export function describePatternProblem(problem: PatternProblem, subject = 'Pattern'): string {
  return `${subject} ${PATTERN_PROBLEM_PHRASES[problem]}`
}

/** A field `pattern`: a regular expression that compiles and is safe from ReDoS. */
export const FieldPatternSchema = z
  .string()
  .min(1)
  .max(MAX_PATTERN_LENGTH)
  .superRefine((pattern, ctx) => {
    const problem = findPatternProblem(pattern)
    if (problem) ctx.addIssue({ code: 'custom', message: describePatternProblem(problem) })
  })
  .describe('Regular expression pattern for validation')
