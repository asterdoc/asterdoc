import type { PdfModel, PdfValue } from './syntax'

export type Rectangle = [left: number, bottom: number, right: number, top: number]

export function rectangle(model: PdfModel, value: PdfValue | undefined): Rectangle | undefined {
  const corners = model.resolve(value)
  if (!Array.isArray(corners) || corners.length !== 4) return undefined
  const resolved = corners.map((corner) => model.resolve(corner))
  if (!resolved.every((corner): corner is number => typeof corner === 'number')) return undefined
  const [x1, y1, x2, y2] = resolved as Rectangle
  return [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)]
}
