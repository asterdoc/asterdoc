import { extractReferences, parse } from '@asterdoc/expr'
import type { Bundle } from '@asterdoc/types'
import { isBundleArtifact, isInlineBundleArtifact } from './artifact-guards'

export function contentReferences(expression: string): readonly string[] {
  const { ast } = parse(expression)
  return ast ? extractReferences(ast).paths : []
}

export function readsUnavailableContent(bundle: Bundle, reference: string): boolean {
  const [root, key, ...rest] = reference.split('.')
  if (root !== 'forms' && root !== 'bundles') return false
  const item = bundle.contents.find((content) => content.key === key)
  if (item === undefined) return false
  if (!isInlineBundleArtifact(item)) return true
  return root === 'bundles' && isBundleArtifact(item.artifact) && readsUnavailableContent(item.artifact, rest.join('.'))
}

function hyphenatedKeys(bundle: Bundle): string[] {
  return bundle.contents.flatMap((item) => [
    ...(item.key.includes('-') ? [item.key] : []),
    ...(isInlineBundleArtifact(item) && isBundleArtifact(item.artifact) ? hyphenatedKeys(item.artifact) : []),
  ])
}

export function dottedHyphenProblem(bundle: Bundle, expression: string): string | undefined {
  for (const key of hyphenatedKeys(bundle)) {
    const dotted = new RegExp(`\\b(forms|bundles)\\.${key}(?![\\w-])`).exec(expression)
    if (dotted) {
      return `"${dotted[0]}" reads as a subtraction, because "${key}" has a hyphen. Write ${dotted[1]}["${key}"]`
    }
  }
  return undefined
}
