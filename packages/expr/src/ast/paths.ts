/**
 * Static reference paths. A path is an identifier-rooted member chain such as
 * `fields.items.amount`. A member may be written as a text key,
 * `forms["rental-app"].fields.pets`, when the key is one path segment: not
 * empty, and with no dot. Anything else (a computed or numeric index, a call
 * result) has no path.
 */

import type { Expr } from './nodes'

/** The dotted path of an identifier-rooted member chain, or null if not static. */
export function staticPath(node: Expr): string | null {
  if (node.kind === 'Identifier') return node.name
  if (node.kind === 'Member') {
    const base = staticPath(node.object)
    return base === null ? null : `${base}.${node.property}`
  }
  if (node.kind === 'Index' && node.index.kind === 'StringLiteral') {
    const key = node.index.value
    const base = key === '' || key.includes('.') ? null : staticPath(node.object)
    return base === null ? null : `${base}.${key}`
  }
  return null
}
