/**
 * The PDF text boxes of fill targets, with how much text each holds, and the
 * values given that do not fit their box.
 *
 * A filler reads a box's capacity before it writes a long text: it puts as
 * much of the answer in the box as fits there. The capacity is measured with
 * the code a render draws with; a value longer than the capacity at the
 * minimum size is valid data, and the render refuses it.
 */

import type { Form } from '@asterdoc/types'
import type { PdfBoxCapacity } from '@asterdoc/render/pdf'
import { fieldAtSegments } from '@/logic/shared/sensitive-values'
import type { FillBatchProblem, FillBox, FillItemState, FillState, FitWarning } from './types'

/** One box for each free-text value a box of the layer prints. */
export function fillBoxes(layer: string, capacities: readonly PdfBoxCapacity[]): FillBox[] {
  return capacities.flatMap((box) =>
    box.text.map((path) => ({
      path,
      layer,
      field: box.field,
      capacity: {
        size: box.size,
        characters: box.characters,
        readableSize: box.readableSize,
        charactersReadable: box.charactersReadable,
        minimumSize: box.minimumSize,
        charactersAtMinimum: box.charactersAtMinimum,
        ...(box.lines !== undefined && { lines: box.lines }),
        ...(box.maxLength !== undefined && { maxLength: box.maxLength }),
        ...(box.comb !== undefined && { comb: box.comb }),
      },
      ...(box.template && { sharedWith: box.paths.filter((other) => other !== path) }),
    })),
  )
}

function isFieldset(form: Form, key: string): boolean {
  const segments = key.match(/[^.[\]]+/g) ?? []
  return fieldAtSegments(form.fields ?? {}, segments)?.type === 'fieldset'
}

function itemRoot(form: Form, item: FillItemState): string | undefined {
  if (item.kind === 'field') return isFieldset(form, item.key) ? undefined : item.key
  if (item.kind === 'party') return `parties.${item.key}`
  return undefined
}

function under(path: string, root: string): boolean {
  return path === root || path.startsWith(`${root}.`) || path.startsWith(`${root}[`)
}

/**
 * The fill state with each item's boxes: the boxes that print the item's
 * value, or a value inside it, such as a list's rows or an address's lines.
 * A fieldset has none: each field in it is an item with its own boxes.
 * `fitWarnings` lists the values given that do not fit their box.
 */
export function withFillBoxes(
  form: Form,
  state: FillState,
  boxes: readonly FillBox[],
  fitWarnings: FitWarning[],
): FillState {
  const attach = <T extends FillItemState>(item: T): T => {
    const root = itemRoot(form, item)
    const found = root === undefined ? [] : boxes.filter((box) => under(box.path, root))
    return found.length === 0 ? item : { ...item, boxes: found }
  }
  return {
    ...state,
    openRequired: state.openRequired.map(attach),
    openOptional: state.openOptional.map(attach),
    blocked: state.blocked.map(attach),
    done: state.done.map(attach),
    fitWarnings,
  }
}

/** The values a fill state lists as not fitting their box, as problems at the path of each value. */
export function fitWarningProblems(state: Pick<FillState, 'fitWarnings'>): FillBatchProblem[] {
  return state.fitWarnings.map((warning) => ({ path: warning.path, message: warning.message }))
}
