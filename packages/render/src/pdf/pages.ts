import { pageRecords } from './page-tree'
import { rectangle, type Rectangle } from './rectangle'
import { isDict, type PdfDict, type PdfModel } from './syntax'

export interface PdfPage {
  dict: PdfDict
  resources: PdfDict | undefined
  /** [left, bottom, right, top] in points. */
  mediaBox: Rectangle
}

/** Every page in document order, with its inherited resources and media box. */
export function loadPages(model: PdfModel): PdfPage[] {
  const catalog = model.catalog()
  if (!catalog || !isDict(catalog.value)) throw new Error('PDF catalog not found')
  if (!model.dict(catalog.value.entries.get('Pages'))) throw new Error('PDF page tree not found')

  const pages: PdfPage[] = []
  for (const { record, inherited } of pageRecords(model, catalog.value)) {
    if (!isDict(record.value)) continue
    pages.push({
      dict: record.value,
      resources: model.dict(inherited.get('Resources')),
      mediaBox: rectangle(model, inherited.get('MediaBox')) ?? [0, 0, 612, 792],
    })
  }
  return pages
}
