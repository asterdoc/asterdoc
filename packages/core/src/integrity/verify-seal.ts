import type { RuntimeFormJSON } from '@asterdoc/types'
import { digestOf } from './digest'
import { isSealedRecord, sealMismatches, type SealableFormJSON, type SealMismatch } from './seal-record'

/** Options for {@link verifySeal}. */
export interface VerifySealOptions {
  /**
   * The `integrity.recordHash` you kept when you sealed, apart from the saved
   * form. Without it the saved form is compared only with the hash it carries,
   * which whoever changed the form could have changed too.
   */
  recordHash?: string
}

/** What {@link verifySeal} found. */
export interface SealVerification {
  /** True when nothing is different. */
  valid: boolean
  /** Everything that is not as the seal recorded it. */
  mismatches: SealMismatch[]
}

/**
 * Check a sealed form, or its saved JSON, and the PDF stored for it against
 * what the seal recorded: the definition, the sealed record and the PDF.
 *
 * The hashes find a change. They are not a signature: whoever can change the
 * saved form can compute a new hash for it. Pass the `recordHash` you kept
 * elsewhere to find that too. Captures, witnesses and attestations come after
 * the seal and are outside it.
 *
 * @param sealed - The sealed or executed form, or its `toJSON()` value.
 * @param pdf - The canonical PDF bytes stored when the form was sealed.
 */
export async function verifySeal(
  sealed: RuntimeFormJSON<unknown> | { toJSON(): unknown },
  pdf: Uint8Array,
  options: VerifySealOptions = {},
): Promise<SealVerification> {
  const json = (
    'toJSON' in sealed && typeof sealed.toJSON === 'function' ? sealed.toJSON() : sealed
  ) as SealableFormJSON
  if (!isSealedRecord(json)) {
    return { valid: false, mismatches: [{ part: 'seal', message: 'the form is not sealed' }] }
  }
  const mismatches = await sealMismatches(json)
  if (options.recordHash !== undefined && options.recordHash !== json.integrity?.recordHash) {
    mismatches.push({ part: 'record', message: 'integrity.recordHash is not the record hash you kept' })
  }
  if (typeof json.canonicalPdfHash === 'string' && (await digestOf(pdf)) !== json.canonicalPdfHash) {
    mismatches.push({ part: 'pdf', message: 'the PDF bytes do not match canonicalPdfHash' })
  }
  return { valid: mismatches.length === 0, mismatches }
}
