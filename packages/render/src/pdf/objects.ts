export interface PdfName {
  kind: 'name'
  value: string
}
export interface PdfRef {
  kind: 'ref'
  object: number
  generation: number
}
export interface PdfDict {
  kind: 'dict'
  entries: Map<string, PdfValue>
}
/**
 * A PDF object. A `string` is a byte string, one character per byte
 * (U+0000 to U+00FF); text entries are decoded and encoded with
 * `decodeTextString` and `encodeTextString` from `./text-string`.
 */
export type PdfValue = null | boolean | number | string | PdfName | PdfRef | PdfDict | PdfValue[]

export interface PdfObject {
  object: number
  generation: number
  value: PdfValue
  stream?: Uint8Array
}

export const isName = (value: PdfValue | undefined): value is PdfName =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value) && value.kind === 'name')
export const isRef = (value: PdfValue | undefined): value is PdfRef =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value) && value.kind === 'ref')
export const isDict = (value: PdfValue | undefined): value is PdfDict =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value) && value.kind === 'dict')
