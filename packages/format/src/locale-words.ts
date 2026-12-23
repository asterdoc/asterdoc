import { BUILT_IN_CAPTURE_MESSAGES } from './captures'
import { BUILT_IN_CONTACT_MESSAGES } from './contacts'
import { findMessage } from './messages'
import { BUILT_IN_SELECTION_MESSAGES } from './selection'
import { BUILT_IN_TEMPORAL_MESSAGES } from './temporal'
import type { FormatKind, FormatterMessages } from './types'

const BUILT_IN = [
  BUILT_IN_CONTACT_MESSAGES,
  BUILT_IN_TEMPORAL_MESSAGES,
  BUILT_IN_CAPTURE_MESSAGES,
  BUILT_IN_SELECTION_MESSAGES,
]

const ORGANIZATION = ['legalName', 'entityType', 'entityId', 'taxId', 'domicile'].map((key) => `organization.${key}`)

const WORDS: Partial<Record<FormatKind, readonly string[]>> = {
  boolean: ['boolean.true', 'boolean.false'],
  rating: ['rating.scale'],
  phone: ['phone.extension'],
  organization: ORGANIZATION,
  party: ORGANIZATION,
  duration: ['year', 'month', 'week', 'day', 'hour', 'minute', 'second'].map((unit) => `duration.${unit}.other`),
  identification: ['identification.issueDate', 'identification.expiryDate'],
  signature: [
    ...['signature', 'initials'].map((type) => `signature.type.${type}`),
    ...['drawn', 'typed', 'uploaded', 'certificate'].map((method) => `signature.method.${method}`),
    'signature.on',
  ],
}

/**
 * The message keys a kind can print that `locale` has no words for, in the
 * package or in `messages`. A value that needs one fails to format with
 * `missing_message`. Empty for a kind that prints no words of its own.
 */
export function missingLocaleWords(
  kind: FormatKind,
  locale: string,
  messages: FormatterMessages = {},
): readonly string[] {
  return (WORDS[kind] ?? []).filter((key) =>
    [messages, ...BUILT_IN].every((source) => findMessage(source, locale, key) === undefined),
  )
}
