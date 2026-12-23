import { decodeFilters } from './filters'
import { MAX_OBJECT_NUMBER, PdfLimitError, ReadBudget } from './limits'
import { isDict, isName, isRef, type PdfDict, type PdfObject, type PdfRef, type PdfValue } from './objects'
import { readPdfFile, type PdfFileContents } from './read-file'
import { appendPdfUpdate, collectRefs, writePdf } from './writer'

export {
  isDict,
  isName,
  isRef,
  type PdfDict,
  type PdfName,
  type PdfObject,
  type PdfRef,
  type PdfValue,
} from './objects'

/**
 * Thrown by every entry point that parses or writes a PDF when the file is
 * encrypted.
 *
 * An encrypted file stores its strings and streams enciphered under a key
 * derived from the file itself. Field names read as ciphertext, values written
 * in plaintext would not decrypt, and copied streams would be garbage, so an
 * encrypted file is refused rather than read wrongly.
 */
export class PdfEncryptedError extends Error {
  readonly code = 'encrypted_pdf' as const

  constructor() {
    super('The PDF is encrypted. Asterdoc reads and writes unencrypted PDFs only; remove the encryption and try again.')
    this.name = 'PdfEncryptedError'
  }
}

/** Trailer keys that describe one cross-reference section rather than the document. */
const SECTION_KEYS = ['Size', 'Prev', 'XRefStm', 'Type', 'Index', 'W', 'Length', 'Filter', 'DecodeParms'] as const

const USAGE_RIGHTS_KEYS = ['UR3', 'UR'] as const

export class PdfModel {
  readonly objects: Map<number, PdfObject>
  /** The newest trailer, or an empty dictionary when the file has none. */
  readonly trailer: PdfDict
  private readonly updated = new Set<number>()
  private nextNumber: number

  private constructor(
    readonly bytes: Uint8Array,
    private readonly file: PdfFileContents,
    private readonly budget: ReadBudget,
  ) {
    this.objects = file.objects
    this.trailer = file.trailer
    this.nextNumber = firstFreeNumber(file.trailer, file.objects)
  }

  /**
   * Read a PDF through its cross-reference chain, so that each object is the
   * one its newest revision holds. A file whose chain is missing or does not
   * match its objects is read by searching it for objects instead.
   *
   * @throws {PdfEncryptedError} when the file is encrypted.
   * @throws {PdfLimitError} when reading it would take more memory or time than a PDF of its size explains.
   */
  static async load(bytes: Uint8Array): Promise<PdfModel> {
    const budget = new ReadBudget(bytes.length)
    const file = readPdfFile(bytes, budget)
    if (file.encrypted) throw new PdfEncryptedError()
    return new PdfModel(bytes, file, budget)
  }

  /**
   * The document catalog: the object the newest trailer's `/Root` names. A file
   * with no readable trailer falls back to the first object typed `Catalog`.
   */
  catalog(): PdfObject | undefined {
    const root = this.trailer.entries.get('Root')
    if (isRef(root)) {
      const record = this.objects.get(root.object)
      if (!record || !isDict(record.value)) return undefined
      const type = record.value.entries.get('Type')
      return type === undefined || (isName(type) && type.value === 'Catalog') ? record : undefined
    }
    return [...this.objects.values()].find((record) => {
      if (!isDict(record.value)) return false
      const type = record.value.entries.get('Type')
      return isName(type) && type.value === 'Catalog'
    })
  }

  resolve(value: PdfValue | undefined): PdfValue | undefined {
    return isRef(value) ? this.objects.get(value.object)?.value : value
  }

  dict(value: PdfValue | undefined): PdfDict | undefined {
    const resolved = this.resolve(value)
    return isDict(resolved) ? resolved : undefined
  }

  record(value: PdfValue | undefined): PdfObject | undefined {
    return isRef(value) ? this.objects.get(value.object) : undefined
  }

  decode(dict: PdfDict, stream: Uint8Array): Uint8Array {
    return decodeFilters(dict, stream, (value) => this.resolve(value), this.budget)
  }

  markUpdated(value: PdfRef | PdfObject | undefined): void {
    if (!value) return
    this.updated.add(value.object)
  }

  addObject(value: PdfValue, stream?: Uint8Array): PdfRef {
    if (this.nextNumber > MAX_OBJECT_NUMBER)
      throw new PdfLimitError('parsing', `it uses object numbers up to ${MAX_OBJECT_NUMBER}, which leave none to add`)
    const object = this.nextNumber++
    this.objects.set(object, { object, generation: 0, value, stream })
    this.updated.add(object)
    return { kind: 'ref', object, generation: 0 }
  }

  /**
   * The file with every updated object appended as an incremental update. The
   * update trailer repeats the newest trailer's document entries (`/Info`,
   * `/ID`) and points `/Root` at the catalog. For a file whose cross-reference
   * chain could not be read, the update lists every object the search found,
   * so the bytes before it stay as they are, and a signature over them holds.
   */
  save(): Uint8Array {
    if (this.updated.size === 0) return this.bytes.slice()
    const catalog = this.changedCatalog()
    const { origin, previousXref, recovered } = this.file
    const kept = recovered && new Map([...recovered].filter(([object]) => !this.updated.has(object)))
    const written = kept ? [...this.objects.keys()].filter((object) => !kept.has(object)) : [...this.updated]
    const records = written
      .map((object) => this.objects.get(object))
      .filter((record): record is PdfObject => record !== undefined)
    const trailer = new Map(this.trailer.entries)
    for (const key of SECTION_KEYS) trailer.delete(key)
    trailer.set('Size', this.nextNumber)
    trailer.set('Root', { kind: 'ref', object: catalog.object, generation: catalog.generation })
    if (previousXref !== undefined) trailer.set('Prev', previousXref)
    return appendPdfUpdate(this.bytes, records, trailer, { origin, ...(kept && { kept }) })
  }

  /**
   * The file written whole, holding only the objects the catalog and `/Info`
   * reach. Earlier revisions and objects nothing points to, such as a removed
   * XFA form, are left out.
   */
  rewrite(): Uint8Array {
    const catalog = this.changedCatalog()
    const root: PdfRef = { kind: 'ref', object: catalog.object, generation: catalog.generation }
    const info = this.trailer.entries.get('Info')
    const reached = new Set<number>()
    collectRefs(this, root, reached)
    collectRefs(this, info, reached)
    const records = [...reached]
      .map((object) => this.objects.get(object))
      .filter((record): record is PdfObject => record !== undefined)
    const trailer = new Map<string, PdfValue>([['Root', root]])
    if (isRef(info) && reached.has(info.object)) trailer.set('Info', info)
    const id = this.trailer.entries.get('ID')
    if (id !== undefined) trailer.set('ID', id)
    return writePdf(records, trailer)
  }

  private changedCatalog(): PdfObject {
    const catalog = this.catalog()
    if (!catalog || !isDict(catalog.value)) throw new Error('PDF catalog not found')
    if (dropUsageRights(this, catalog.value)) this.markUpdated(catalog)
    return catalog
  }
}

/**
 * Remove the usage-rights signature from a catalog: Adobe's grant of extra
 * features to its reader, which holds only while the file stays as Adobe
 * signed it. A certification signature (`/DocMDP`) is the author's and stays.
 */
export function dropUsageRights(model: PdfModel, catalog: PdfDict): boolean {
  const permissions = model.dict(catalog.entries.get('Perms'))
  if (!permissions || !USAGE_RIGHTS_KEYS.some((key) => permissions.entries.has(key))) return false
  const kept = new Map(permissions.entries)
  for (const key of USAGE_RIGHTS_KEYS) kept.delete(key)
  if (kept.size > 0) catalog.entries.set('Perms', { kind: 'dict', entries: kept })
  else catalog.entries.delete('Perms')
  return true
}

function firstFreeNumber(trailer: PdfDict, objects: ReadonlyMap<number, PdfObject>): number {
  const size = trailer.entries.get('Size')
  let highest = typeof size === 'number' && Number.isInteger(size) && size <= MAX_OBJECT_NUMBER + 1 ? size - 1 : 0
  for (const object of objects.keys()) highest = Math.max(highest, object)
  return highest + 1
}
