/**
 * Form annex type for design-time annex slot definitions
 */

import type { CondExpr } from '../shared/expressions/cond-expr'
import type { FilledBy } from './field'

/**
 * Design-time annex slot definition.
 * Defines a placeholder for supplementary documents to be attached at runtime.
 */
export interface FormAnnex {
  /** Title for the annex slot. */
  title?: string
  /** Description of what document should be attached. */
  description?: string
  /** Whether required. Can be boolean or expression. */
  required?: CondExpr
  /** Whether visible. Can be boolean or expression. */
  visible?: CondExpr
  /** Display order for rendering. */
  order?: number
  /** The party role that gives the document, or `null` when no party gives it. Omitted, the annex takes the `filledBy` of the form. */
  filledBy?: FilledBy
}
