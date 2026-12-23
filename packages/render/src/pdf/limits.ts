/** Which limit a PDF went over: the decompressed size of its streams, the work of parsing it, or the depth of its trees. */
export type PdfLimit = 'decompressed-size' | 'parsing' | 'nesting'

/**
 * Thrown when reading a PDF would take far more memory or time than its size
 * explains, as a file built to exhaust the reader does. One stream may
 * decompress to 64 MiB. The streams one call reads may hold 256 MiB together,
 * or 16 times the size of the file when that is more. Images are never
 * decompressed, so scanned pages do not count.
 */
export class PdfLimitError extends Error {
  readonly code = 'pdf_limit' as const
  readonly limit: PdfLimit

  constructor(limit: PdfLimit, detail: string) {
    super(`The PDF is refused: ${detail}.`)
    this.name = 'PdfLimitError'
    this.limit = limit
  }
}

const MEBIBYTE = 1024 * 1024
export const MAX_STREAM_BYTES = 64 * MEBIBYTE
export const MIN_TOTAL_BYTES = 256 * MEBIBYTE
const TOTAL_PER_FILE_BYTE = 16
export const MAX_OBJECT_NUMBER = 8_388_607
export const MAX_TREE_DEPTH = 500

export function assertTreeDepth(depth: number, tree: string): void {
  if (depth > MAX_TREE_DEPTH)
    throw new PdfLimitError('nesting', `its ${tree} is more than ${MAX_TREE_DEPTH} levels deep`)
}

export class ReadBudget {
  private decoded = 0
  private parsed = 0
  private allowance: number
  private readonly total: number

  constructor(fileLength = 0) {
    this.allowance = 4 * fileLength + 4 * MEBIBYTE
    this.total = Math.max(MIN_TOTAL_BYTES, TOTAL_PER_FILE_BYTE * fileLength)
  }

  streamLimit(): number {
    return Math.min(MAX_STREAM_BYTES, this.total - this.decoded)
  }

  exceeded(): never {
    throw new PdfLimitError(
      'decompressed-size',
      `a stream decompresses to more than ${MAX_STREAM_BYTES / MEBIBYTE} MiB, or its streams to more than ${Math.floor(this.total / MEBIBYTE)} MiB together`,
    )
  }

  spendDecoded(bytes: number): void {
    this.decoded += bytes
    if (this.decoded > this.total) this.exceeded()
  }

  allowParsing(characters: number): void {
    this.allowance += 4 * characters
  }

  spendParsing(characters: number): void {
    this.parsed += characters
    if (this.parsed > this.allowance)
      throw new PdfLimitError(
        'parsing',
        'its objects overlap, so reading them takes far more work than its size explains',
      )
  }
}
