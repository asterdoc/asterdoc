import { Inflate } from 'fflate'

const INFLATE_STEP = 16 * 1024
const LONGEST_STORED_BLOCK = 65_535
const SILENT_STEPS = Math.ceil(LONGEST_STORED_BLOCK / INFLATE_STEP) + 2
const NOTHING = new Uint8Array(0)

function join(chunks: readonly Uint8Array[], length: number): Uint8Array {
  if (chunks.length === 1) return chunks[0]!
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  return bytes
}

export function inflateWithin(deflated: Uint8Array, limit: number, exceeded: () => never): Uint8Array {
  const chunks: Uint8Array[] = []
  let length = 0
  let done = false
  const stream = new Inflate((chunk, final) => {
    if (chunk.length > 0) chunks.push(chunk)
    length += chunk.length
    done = final
    if (length > limit) exceeded()
  })
  let silent = 0
  for (let offset = 0; offset < deflated.length && !done; offset += INFLATE_STEP) {
    const before = length
    stream.push(deflated.subarray(offset, offset + INFLATE_STEP), offset + INFLATE_STEP >= deflated.length)
    silent = length === before ? silent + 1 : 0
    if (silent === SILENT_STEPS && !done) stream.push(NOTHING, true)
  }
  return join(chunks, length)
}
