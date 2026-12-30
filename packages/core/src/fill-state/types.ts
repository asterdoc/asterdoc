/**
 * Fill-state types for progressive form filling.
 *
 * These types support incremental/draft form filling where
 * AI agents and step-by-step UIs build forms turn-by-turn.
 */

import type { RuleNotChecked } from '@/validation/ownership'
import type { EvaluationIssue } from '@/logic/runtime/evaluation/types'
import type { RuleValidationResult } from '@/logic/runtime/evaluation/rule-evaluator'
import type { FormPhase, ValuePart } from '@asterdoc/types'
import type { OwnershipCause } from '@/types'

/** Options for form fill operations. */
export interface FillOptions {
  /** Fixed context captured by the new runtime instance. */
  context?: import('@/artifacts/shared/runtime-context').RuntimeContextOptions
}

/**
 * Options for getFillState / getAvailableFillTargets.
 */
export interface FillTargetOptions {
  /** Sort required targets before optional. Default: true */
  requiredFirst?: boolean
  /** Include optional (non-required) targets in candidates. Default: false */
  includeOptional?: boolean
  /** The PDF layer whose boxes and fit to report. Default: the target layer when it is a PDF layer, else the form's only PDF layer. */
  layer?: string
}

/**
 * Kind of fill target.
 */
export type FillTargetKind = 'field' | 'party' | 'annex'

/**
 * A candidate target that can be filled next.
 */
export interface FillTarget {
  /** Whether this is a field, party role, or annex */
  kind: FillTargetKind
  /** Field id, role id, or annex id */
  key: string
  /** Whether this target is required */
  required: boolean
  /** Stable declaration order used to break ties within a dependency rank */
  order: number
}

/**
 * How much usual text a PDF text box prints, measured as a render draws it.
 * A longer value prints smaller than `size`; a value longer than
 * `charactersAtMinimum` does not fit, and a render refuses it.
 */
export interface BoxCapacity {
  /** The size in points a short value prints at: the box's own font size. */
  size: number
  /** Characters of usual text that print at `size`. */
  characters: number
  /** The smallest size in points that is easy to read in this box: 8, or `size` when that is smaller. */
  readableSize: number
  /** Characters of usual text that print at `readableSize` or larger: the room to write in. */
  charactersReadable: number
  /** The smallest size in points a value shrinks to. */
  minimumSize: number
  /** Characters of usual text that print at `minimumSize`. */
  charactersAtMinimum: number
  /** For a multi-line box, the lines it holds at `size`. */
  lines?: number
  /** The PDF field's `MaxLen`, which caps both counts. */
  maxLength?: number
  /** The box's comb cells: one character in each. */
  comb?: number
}

/** A PDF text box that prints a value of a fill target, with how much text it holds. */
export interface FillBox {
  /** The value the box prints, as the fill state keys it: `name`, `children[0].name`, `parties.buyer.lastName`. */
  path: string
  /** The key of the PDF layer. */
  layer: string
  /** The AcroForm field. */
  field: string
  capacity: BoxCapacity
  /** Present when a template prints the box: the other values it prints there, each in fill data notation. The capacity is the whole box's. */
  sharedWith?: string[]
}

/**
 * A field's effective status: the single ordinal that composes `visible` and
 * `required`. `hidden` < `optional` < `required`; `required` implies `visible`,
 * so the impossible "hidden but required" combination cannot be represented.
 */
export type FillItemStatus = 'hidden' | 'optional' | 'required'

/**
 * Extended fill target with runtime state information.
 */
export interface FillItemState extends FillTarget {
  /** Whether this item is currently visible */
  visible: boolean
  /** Effective status: hidden | optional | required (required implies visible) */
  status: FillItemStatus
  /** Whether this item has been filled (has a non-null value) */
  filled: boolean
  /** Transitive unfilled fillable prerequisites gating this item's visibility */
  blockedBy: string[]
  /** The PDF text boxes that print free text of this item, each with its capacity */
  boxes?: FillBox[]
  /** The item belongs to a role that is not in this fill, so no answer of this fill opens it */
  outOfFill?: boolean
}

/**
 * A filled item that does not apply: the condition in its `visible`, or in the
 * `visible` of a field above it, is not met.
 */
export interface InapplicableFillItem extends FillItemState {
  /** The condition that hides the item */
  condition: string
  /** Why the item cannot hold a value, when the cause is its `filledBy` and not a condition */
  reason?: string
  /** With `reason`: `scope` when no owner of the item is a role of the fill or a given role, `absent` when an owner may not exist and has no party in the data */
  cause?: OwnershipCause
}

/** A filled item that another answer says is not asked for, with the condition under which it is. */
export interface ConditionedFillItem extends FillItemState {
  /** The condition in the item's `required` */
  condition: string
  /** The answers that say "no", each as the fill state keys it */
  answers: string[]
}

/**
 * A party whose name a PDF layer does not print: the layer prints the name
 * from members of the party, and the party gives none of those members.
 */
export interface UnprintedPartyName {
  /** The party role */
  role: string
  /** The position of the party in its role, from 0 */
  index: number
  /** Whether the role holds a list of parties */
  listed: boolean
  /** The key of the PDF layer */
  layer: string
  /** The name members the layer prints for this party */
  members: string[]
}

/** A person or organization field value whose name a PDF layer of the form does not print. */
export interface UnprintedFieldName {
  /** The path of the value in the fields, such as `spouse` or `workers[0].contact` */
  path: string
  /** The key of the PDF layer */
  layer: string
  /** The name members the layer prints for this value */
  members: string[]
}

/**
 * A value whose part a PDF layer prints, and that part cannot be printed from
 * the value: for example a phone that no numbering plan accepts, on a box that
 * prints its national number.
 */
export interface UnprintedValuePart {
  /** The artifact path of the value, such as `fields.phone` */
  path: string
  /** The key of the PDF layer */
  layer: string
  /** The AcroForm field the part fills */
  field: string
  /** The part the layer prints, such as `nationalNumber` */
  part: ValuePart
  /** Why the part cannot be printed, such as `invalid_phone` */
  code: string
  /** What fails, as the render says it */
  message: string
}

/**
 * A value given that does not fit its PDF text box even at the minimum size,
 * or that has more characters than the box has comb cells. The data stays
 * valid; a render of the layer refuses the value.
 */
export interface FitWarning {
  /** The artifact path of the value, such as `fields.relationship` */
  path: string
  /** The key of the PDF layer */
  layer: string
  /** The AcroForm field */
  field: string
  /** What fails, as the render check says it */
  message: string
}

/**
 * Complete fill state for a draft form.
 */
export interface FillState {
  /** Current form phase */
  phase: FormPhase
  /** Progress summary */
  summary: {
    requiredTotal: number
    requiredDone: number
    requiredRemaining: number
    completionPercent: number
  }
  /** Evaluated defs values */
  defsValues: Record<string, unknown>
  /**
   * Rule results, the same objects `validateRules()` returns. `valid` is true when
   * every error-severity rule passed. It is false when the form's logic could not
   * be resolved, because the rules were not run; `issues` then says why.
   */
  rules: {
    valid: boolean
    /** Failed rules with severity `error` */
    errors: RuleValidationResult[]
    /** Failed rules with severity `warning` */
    warnings: RuleValidationResult[]
    /** The rules a fill for named party roles did not check, when there are any. */
    notChecked?: RuleNotChecked[]
  }
  /** Logic evaluation failures: failed conditions and failed computed values. */
  issues: EvaluationIssue[]
  /** Visible, unfilled, required items */
  openRequired: FillItemState[]
  /** Visible, unfilled, optional items */
  openOptional: FillItemState[]
  /** Not visible but could become visible if dependencies are filled */
  blocked: FillItemState[]
  /** Already filled items */
  done: FillItemState[]
  /**
   * Values given for items that do not apply: filled, and hidden by a condition
   * that is not met. The outermost item is listed, not the items inside it. An
   * item whose `visible` is the literal `false` is never listed, and a value of
   * `false` or an empty value does not count.
   */
  notApplicable: InapplicableFillItem[]
  /**
   * Values given under a "no": the item is asked for only when a condition in
   * its `required` is met, that condition would be met with a "yes" in place of
   * a `false` or `no` it reads, and no `visible` condition hides the item. A value that only says the
   * question does not apply ("N/A") is not listed.
   */
  underNo: ConditionedFillItem[]
  /**
   * The keys of values that were not checked to the end for `underNo`, when
   * there are any. The check changes one "no" at a time and evaluates the form
   * again, and stops for a value when that takes too much work: for example
   * through several hidden questions with many options each.
   */
  underNoNotChecked?: string[]
  /**
   * Parties whose name a PDF layer of the form does not print. A layer that
   * binds `firstName` and `lastName` prints nothing for a party that gives only
   * `name`.
   */
  unprintedNames: UnprintedPartyName[]
  /**
   * Person and organization field values whose name a PDF layer of the form
   * does not print, as {@link unprintedNames} lists parties.
   */
  unprintedFieldNames: UnprintedFieldName[]
  /**
   * Values whose part a PDF layer of the form prints, and that part cannot be
   * printed from the value. A layer that prints the national number of a
   * phone cannot print it for a number no numbering plan accepts.
   */
  unprintedParts: UnprintedValuePart[]
  /**
   * Values given that do not fit their PDF text box on the layer the fill
   * state reports, as the render check finds them. The data stays valid.
   */
  fitWarnings: FitWarning[]
  /** Available fill targets in dependency order, required before optional by default */
  candidates: FillTarget[]
  /** First candidate (convenience) */
  next: FillTarget | null
}

/** One option of an enum or multiselect target. */
export interface FillBatchOption {
  value: string | number | boolean
  label?: string
}

/**
 * A target that is open now, described for a filler: what it is and how to
 * write its value.
 */
export interface FillBatchTarget {
  kind: FillTargetKind
  /** Field path, party role, or annex id */
  key: string
  required: boolean
  label?: string
  description?: string
  /** Field type, or the party type for a party */
  type?: string
  /** The object shape of a composite value, such as an address or a person */
  shape?: string
  /** How to enter the value, when the type needs a note (place codes, masks) */
  input?: string
  /** The allowed values of an enum or multiselect */
  options?: FillBatchOption[]
  /** The value format of a date, datetime or time */
  format?: string
  /** The limits the value must keep: min, max, step, precision, minLength, maxLength, pattern, mask, minItems, maxItems, currency, country */
  constraints?: Record<string, string | number | boolean>
  /** The type of each row of a list, or of each party of a role that takes more than one party */
  item?: string
  /**
   * The fields of each row of a list whose rows are objects, each keyed by its
   * name in the row. A group of fields in the row that has a label, a
   * description or a condition comes before its members, with the type
   * `fieldset`: it says when the members apply, and takes no value of its own.
   */
  rows?: FillBatchTarget[]
  /** The members of a party that a PDF layer of the form prints, directly or through a computed value, such as `firstName` and `lastName` */
  prints?: string[]
  /** The target is open because of a condition on other answers: it, or a field above it, has a `visible` condition */
  conditional?: boolean
  /** The PDF text boxes that print free text of this target, each with its capacity */
  boxes?: FillBox[]
  /** The party roles of which one gives this target, on a form that states `filledBy` */
  filledBy?: string[]
}

/** A target that is not open yet, described like an open one, with what opens it. */
export interface FillBatchWaitingTarget extends FillBatchTarget {
  opens: {
    /** The conditions on answers that must all hold, as the form states them */
    when?: string[]
    /** The form's computed values the conditions read, each with its expression */
    defs?: Record<string, string>
    /** The party roles of which one must be in the data */
    parties?: string[]
    /**
     * The answers the conditions read from a part this fill neither
     * completes nor takes as given. Their value is not known in this fill, so
     * they do not hold the target back: only the other answers do.
     */
    outside?: string[]
  }
}

/** The party roles a fill is for, and the roles whose parts it takes as given. */
export interface FillBatchRoles {
  /** The roles the fill is for. */
  as?: readonly string[]
  /** The roles whose parts the fill reads as given. */
  given?: readonly string[]
}

/** A problem in the data given, at the path of the value. */
export interface FillBatchProblem {
  path: string
  message: string
  /** For a value that its fill cannot hold because of who gives the item, why. */
  cause?: OwnershipCause
}

/** A failed rule as a filler sees it. */
export interface FillBatchRule {
  ruleId: string
  message: string
  paths?: string[]
}

/**
 * Everything a filler needs for the next pass: the targets open now, how many
 * wait behind unfilled answers, and what the data already given breaks.
 */
export interface FillBatch {
  /** No required target is open, every rule passes, every value given applies, every party's name prints, every part a layer binds prints and every value fits its box */
  complete: boolean
  summary: FillState['summary']
  /** Visible, unfilled targets: required first, in dependency order */
  open: FillBatchTarget[]
  /**
   * Hidden targets that can still open, and the open targets they wait on.
   * `targets` describes each one that an open target can open, so that one
   * batch can give the answer and the values it opens.
   */
  waiting: { count: number; on: string[]; targets: FillBatchWaitingTarget[] }
  rules: {
    errors: FillBatchRule[]
    warnings: FillBatchRule[]
    /** The rules a fill for named party roles did not check, when there are any. */
    notChecked?: RuleNotChecked[]
  }
  /** Conditions or computed values that could not be evaluated */
  issues: FillBatchProblem[]
  /** Values given for targets that do not apply, each with the condition that hides it */
  notApplicable: FillBatchProblem[]
  /** Values given under a "no": the data is valid, and the form may take the value there */
  underNo: FillBatchProblem[]
  /** The paths of values that were not checked to the end for `underNo`, when there are any */
  underNoNotChecked?: string[]
  /** Parties whose name a PDF layer does not print, each with the members the layer prints */
  unprintedNames: FillBatchProblem[]
  /** Values whose part a PDF layer prints and cannot print from the value, each with what to give */
  unprintedParts: FillBatchProblem[]
  /** Values that do not fit their PDF text box even at the minimum size: the data stays valid, and a render refuses them */
  fitWarnings: FillBatchProblem[]
}
