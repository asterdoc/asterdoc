/**
 * The page tree, read the way every page-level operation needs it.
 *
 * A PDF's pages hang off the catalog in a tree whose interior nodes carry
 * attributes their children inherit. Selecting pages and merging documents both
 * need the same two answers — which records are pages in document order, and
 * what each page inherits — so they are answered once here rather than twice.
 * The catalog itself is `PdfModel.catalog()`, read from the trailer's `/Root`.
 */

import { zlibSync } from 'fflate'
import { PdfLimitError } from './limits'
import { contentBalance, contentStreams, type ContentBalance } from './page-content'
import {
  isDict,
  isName,
  isRef,
  type PdfDict,
  type PdfModel,
  type PdfObject,
  type PdfRef,
  type PdfValue,
} from './syntax'
import { encodeLatin1 } from './writer'

/** Page attributes an interior node may hold on its children's behalf. */
export const INHERITED_PAGE_KEYS = ['Resources', 'MediaBox', 'CropBox', 'Rotate'] as const

/** One page of a document, with the attributes its ancestors held for it. */
export interface PageRecord {
  /** The page's own object. */
  record: PdfObject
  /** A reference to it. */
  ref: PdfRef
  /** Inherited attributes, by key, as they stood at this page. */
  inherited: Map<string, PdfValue>
}

/** Every page in document order, each carrying the attributes it inherits. */
export function pageRecords(model: PdfModel, catalog: PdfDict): PageRecord[] {
  const pages: PageRecord[] = []
  // A malformed tree can list a node among its own descendants; each node is
  // read once so such a file ends the walk.
  const visited = new Set<PdfDict>()
  const waiting: Array<{ value: PdfValue | undefined; inherited: Map<string, PdfValue> }> = [
    { value: catalog.entries.get('Pages'), inherited: new Map() },
  ]
  while (waiting.length > 0) {
    const { value, inherited } = waiting.pop()!
    const dict = model.dict(value)
    if (!dict || visited.has(dict)) continue
    visited.add(dict)
    const pageInherited = new Map(inherited)
    for (const key of INHERITED_PAGE_KEYS) {
      const own = dict.entries.get(key)
      if (own !== undefined) pageInherited.set(key, own)
    }

    const type = dict.entries.get('Type')
    if (isName(type) && type.value === 'Page') {
      const ref = isRef(value) ? value : model.addObject(dict)
      const record = model.record(ref)
      if (record) pages.push({ record, ref, inherited: pageInherited })
      continue
    }

    const kids = model.resolve(dict.entries.get('Kids'))
    if (Array.isArray(kids))
      for (let index = kids.length - 1; index >= 0; index--)
        waiting.push({ value: kids[index], inherited: pageInherited })
  }
  return pages
}

/**
 * Every page of the document, or none when it has no catalog.
 *
 * The convenience for readers that decorate pages rather than restructure them:
 * flattening a form and drawing an overlay both walk the same tree and both
 * treat a file they cannot read as a file with nothing to decorate. A reader
 * that builds a new document instead calls `model.catalog()` and `pageRecords`
 * itself, so a missing catalog fails rather than producing an empty document.
 */
export function documentPages(model: PdfModel): PageRecord[] {
  const catalog = model.catalog()
  if (!catalog || !isDict(catalog.value)) return []
  return pageRecords(model, catalog.value)
}

/**
 * The page dictionary as it stands once its inherited attributes are its own
 * and it hangs in no tree, ready to be written into a new document.
 */
export function selfContainedPage(page: PageRecord): PdfDict {
  if (!isDict(page.record.value)) throw new Error('PDF page object does not hold a dictionary')
  const entries = new Map(page.record.value.entries)
  for (const key of INHERITED_PAGE_KEYS) {
    if (!entries.has(key)) {
      const inherited = page.inherited.get(key)
      if (inherited !== undefined) entries.set(key, inherited)
    }
  }
  entries.delete('Parent')
  return { kind: 'dict', entries }
}

/** A shallow copy of a dictionary, or an empty one when there is none. */
export function cloneDict(dict: PdfDict | undefined): PdfDict {
  return { kind: 'dict', entries: new Map(dict?.entries) }
}

/**
 * Register a named resource (a font or an XObject) on a page, and return the
 * name to draw it by. That is `name` unless the page already holds a different
 * resource under it, as it does when an earlier render drew on this page; then
 * a numeric suffix keeps the earlier content drawing what it drew.
 */
export function addPageResource(
  model: PdfModel,
  page: PageRecord,
  category: 'Font' | 'XObject',
  name: string,
  ref: PdfRef,
): string {
  if (!isDict(page.record.value)) return name
  // The page's own entry first, and freshly: an earlier widget or overlay on
  // this page has already written its resource dictionary there, and reading
  // the walk's snapshot instead would drop it.
  const resources = cloneDict(model.dict(page.record.value.entries.get('Resources') ?? page.inherited.get('Resources')))
  const entries = cloneDict(model.dict(resources.entries.get(category)))
  const holds = (candidate: string, value = entries.entries.get(candidate)) =>
    value !== undefined && !(isRef(value) && value.object === ref.object && value.generation === ref.generation)
  let free = name
  for (let suffix = 1; holds(free); suffix++) free = `${name}_${suffix}`
  entries.entries.set(free, ref)
  resources.entries.set(category, entries)
  page.record.value.entries.set('Resources', resources)
  model.markUpdated(page.record)
  return free
}

interface IsolatedContent {
  save?: PdfRef
  pages: Set<PdfDict>
  balances: Map<PdfObject, ContentBalance | undefined>
  repaired: Map<string, PdfRef>
  restores: Map<string, PdfRef>
}

const isolated = new WeakMap<PdfModel, IsolatedContent>()

function contentObject(model: PdfModel, operators: string): PdfRef {
  return model.addObject({ kind: 'dict', entries: new Map() }, encodeLatin1(operators))
}

function decodedContent(model: PdfModel, record: PdfObject): Uint8Array | undefined {
  return record.stream && isDict(record.value) ? model.decode(record.value, record.stream) : undefined
}

function streamBalance(model: PdfModel, record: PdfObject): ContentBalance | undefined {
  try {
    const content = decodedContent(model, record)
    return content && contentBalance(content)
  } catch (error) {
    if (error instanceof PdfLimitError) throw error
    return undefined
  }
}

function withoutRestores(model: PdfModel, record: PdfObject, places: readonly number[]): PdfRef {
  const content = decodedContent(model, record)!.slice()
  for (const at of places) content[at] = 0x20
  const compressed = new Map<string, PdfValue>([['Filter', { kind: 'name', value: 'FlateDecode' }]])
  return model.addObject({ kind: 'dict', entries: compressed }, zlibSync(content))
}

function isolatePageContent(model: PdfModel, page: PdfDict): void {
  const state: IsolatedContent = isolated.get(model) ?? {
    pages: new Set(),
    balances: new Map(),
    repaired: new Map(),
    restores: new Map(),
  }
  if (state.pages.has(page)) return
  state.pages.add(page)
  isolated.set(model, state)
  const streams = contentStreams(model, page)
  if (streams.length === 0) return
  let open = 0
  let inText: boolean = false
  const own = streams.map((stream): PdfValue => {
    const record = model.record(stream)
    if (!record) return stream
    if (!state.balances.has(record)) state.balances.set(record, streamBalance(model, record))
    const balance = state.balances.get(record)
    if (!balance) return stream
    const closed = Math.min(open, balance.strayRestores.length)
    open += balance.open - closed
    inText = balance.inText ?? inText
    if (closed === balance.strayRestores.length) return stream
    const key = `${record.object} ${closed}`
    const repaired = state.repaired.get(key) ?? withoutRestores(model, record, balance.strayRestores.slice(closed))
    state.repaired.set(key, repaired)
    return repaired
  })
  state.save ??= contentObject(model, 'q\n')
  const ending = `${open} ${inText}`
  const restore =
    state.restores.get(ending) ?? contentObject(model, `\n${inText ? 'ET\n' : ''}${'Q\n'.repeat(open + 1)}`)
  state.restores.set(ending, restore)
  page.entries.set('Contents', [state.save, ...own, restore])
}

export function appendPageContent(model: PdfModel, page: PageRecord, stream: PdfRef): void {
  if (!isDict(page.record.value)) return
  isolatePageContent(model, page.record.value)
  const streams = contentStreams(model, page.record.value)
  page.record.value.entries.set('Contents', streams.length === 0 ? stream : [...streams, stream])
  model.markUpdated(page.record)
}
