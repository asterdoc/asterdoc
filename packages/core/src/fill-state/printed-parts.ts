/**
 * Values whose part a PDF layer cannot print.
 *
 * A PDF binding can print one part of a value, such as the national number
 * of a phone. A render refuses a value that has no such part, for example a
 * phone that no numbering plan accepts. This module finds those values with
 * the part logic of the render, before the render runs.
 */

import type { Bindings, Form, Layer } from '@asterdoc/types'
import { isPdfMimeType } from '@asterdoc/schemas'
import { resolveLayerBindings } from '@asterdoc/render'
import { pdfPartFailures } from '@asterdoc/render/pdf'
import type { FillBatchProblem, FillState, UnprintedValuePart } from './types'

function layerBindings(layers: Record<string, Layer>, layer: Layer): Bindings | undefined {
  try {
    return resolveLayerBindings(layers, layer)
  } catch {
    return undefined
  }
}

/**
 * The values given whose part a PDF layer of the form prints, and that part
 * cannot be printed from the value.
 */
export function unprintedValueParts(
  form: Form,
  data: { fields: Record<string, unknown>; parties: Record<string, unknown> },
): UnprintedValuePart[] {
  const layers = (form.layers ?? {}) as Record<string, Layer>
  return Object.entries(layers)
    .filter(([, layer]) => layer.kind === 'file' && isPdfMimeType(layer.mimeType))
    .flatMap(([key, layer]) => {
      const bindings = layerBindings(layers, layer)
      if (!bindings) return []
      return pdfPartFailures({ form, bindings, ...(layer.format && { format: layer.format }), data }).map(
        (failure) => ({ layer: key, ...failure }),
      )
    })
}

const WHAT_TO_GIVE: Record<string, string> = {
  invalid_phone: 'Give a number that is valid in the numbering plan of its country, with the country calling code.',
}

/**
 * The values a fill state lists as not printed in part, as problems at the
 * path of each value, with the layer, the PDF field and what to give.
 */
export function unprintedPartProblems(state: Pick<FillState, 'unprintedParts'>): FillBatchProblem[] {
  return state.unprintedParts.map((entry) => ({
    path: entry.path,
    message: `The "${entry.layer}" layer prints the part "${entry.part}" of this value in PDF field "${entry.field}". ${entry.message} ${WHAT_TO_GIVE[entry.code] ?? 'Give a value that has this part.'}`,
  }))
}
