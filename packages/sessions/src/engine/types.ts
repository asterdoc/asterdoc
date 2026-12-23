import type { Issue, Presentation, SessionEvent, Source } from '../event-log/types'

/**
 * Persisted shape of a single form-completion session.
 *
 * `events` is the only source of truth. Everything else (`answers`, `deferred`,
 * `skipped`, `currentTarget`, `phase`, etc.) is derived by replaying the log.
 */
export type FormSession = {
  formSessionId: string
  /** Host-supplied conversation id, if the host is chat-based. */
  chatId?: string
  artifactRef: {
    name: string
    version?: string
    /**
     * Snapshot of the artifact definition at session-start time, kept on
     * the session so reads are self-contained even if the source artifact
     * is later mutated.
     */
    snapshot?: Record<string, unknown>
    /**
     * Where the snapshot's file layers are read from, as the session found
     * them at start, so every later turn reads the files of the same
     * version.
     */
    baseUrl?: string
    /** Human-facing instructions content (Markdown), if the artifact provides any. */
    instructions?: string
    /** Author-supplied agent-specific instructions (Markdown), if any. */
    agentInstructions?: string
  }
  events: SessionEvent[]
  createdAt: string
}

/**
 * A command is the only way to mutate a session. Tools submit commands;
 * `execute()` decides what events (if any) to append.
 */
export type Command =
  /**
   * Open the session log; only valid on a session with no events. `as` names
   * the party roles the session fills for and `given` the roles whose parts
   * it reads and does not fill. Both are fixed for the session.
   */
  | { kind: 'start'; as?: string[]; given?: string[] }
  /**
   * Apply host-supplied values, each checked against its field schema, and
   * lock `lockedPaths` (field paths the artifact defines) against change. A
   * lock covers the path, everything inside it, and any value that contains it.
   * A value for a field that is hidden is kept, because prefill precedes the
   * answers visibility depends on, and the result names it in `hiddenFields`.
   */
  | { kind: 'prefill'; values: Record<string, unknown>; lockedPaths?: string[]; lockedPartyRoles?: string[] }
  | { kind: 'answer'; fieldPath: string; value: unknown; source: Source }
  | { kind: 'revise'; fieldPath: string; value: unknown; source: Source }
  | { kind: 'clear'; fieldPath: string }
  | { kind: 'defer'; fieldPath: string; note?: string }
  | { kind: 'undefer'; fieldPath: string }
  | { kind: 'skip'; fieldPath: string; note?: string }
  | { kind: 'unskip'; fieldPath: string }
  | { kind: 'present'; fieldPath: string; presentation: Presentation }
  | {
      kind: 'answerParty'
      roleId: string
      /** Position within a repeatable role (`max > 1`); defaults to 0. */
      index?: number
      value: unknown
      source: Source
    }
  | { kind: 'answerAnnex'; annexId: string; value: unknown; source: Source }
  | { kind: 'clearAnnex'; annexId: string }
  | { kind: 'validate'; valid: boolean; errors: Issue[] }
  | { kind: 'render'; renderRef: string }
  | { kind: 'abandon' }

export type CommandErrorCode =
  | 'field-not-found'
  | 'field-not-visible'
  | 'field-locked'
  | 'party-locked'
  | 'field-not-owned'
  | 'party-not-owned'
  | 'annex-not-owned'
  | 'invalid-roles'
  | 'unresolved-state'
  | 'field-required'
  | 'field-already-answered'
  | 'field-not-answered'
  | 'field-not-deferred'
  | 'field-not-skipped'
  | 'field-already-deferred'
  | 'field-already-skipped'
  | 'party-not-found'
  | 'party-index-out-of-order'
  | 'annex-not-found'
  | 'annex-not-answered'
  | 'stale-state'
  | 'session-not-active'
  | 'session-already-started'
  | 'invalid-value'

export type CommandResult =
  | {
      ok: true
      session: FormSession
      emitted: SessionEvent[]
      /** For `prefill`: the fields given a value that are hidden with the values the session now holds. */
      hiddenFields?: string[]
    }
  | {
      ok: false
      code: CommandErrorCode
      reason: string
      /** For `invalid-value`: the validator's issues, with their codes and candidates. */
      issues?: Issue[]
    }

/**
 * Per-field schema validation outcome. On success, `value` carries the
 * canonical (post-coercion) value that should be persisted — so a numeric
 * string like "20" gets stored as the number 20.
 */
export type FieldValidation = { ok: true; value: unknown } | { ok: false; issues: Issue[] }

/**
 * The party roles of a fill: `as` are the roles it is for, `given` the roles
 * whose parts the data holds for it to read. With no `as`, every part can be
 * filled.
 */
export type FillRoles = { as?: readonly string[]; given?: readonly string[] }

/** A field's effective status; `required` implies visible (see @asterdoc/core). */
export type FieldStatus = 'hidden' | 'optional' | 'required'

/**
 * Minimal subset of FillState that `execute()` needs.
 *
 * In production this is wired to `@asterdoc/core`'s real FillState via a thin
 * adapter; in tests it's built directly. Keeping the shape minimal keeps the
 * engine independent of core's evolution and makes tests cheap.
 */
export type FillStateSnapshot = {
  /** Whether the host successfully resolved visibility and requiredness. */
  resolved: boolean
  /**
   * Host diagnostics: why a snapshot is unresolved, or a computed value that
   * failed while visibility and requiredness still resolved.
   */
  diagnostics?: string[]
  /** Required, unanswered, visible fields — in artifact declaration order. */
  openRequired: Array<{ fieldPath: string; order: number; status: FieldStatus }>
  /** Optional, unanswered, visible fields — in artifact declaration order. */
  openOptional: Array<{ fieldPath: string; order: number; status: FieldStatus }>
  /**
   * Already answered fields, including their current effective visibility.
   * `outOfFill` marks a value in the part of a role the fill is not for: a
   * given value, which the fill reads and progress does not count.
   */
  done: Array<{ fieldPath: string; order: number; status: FieldStatus; outOfFill?: boolean }>
  /** Party roles that still need filling — in artifact declaration order. */
  openRequiredParties: Array<{ roleId: string; label?: string; order: number }>
  /**
   * Party roles the fill can add and does not need: a role with `min: 0` and
   * no party yet, of the roles the fill is for.
   */
  openOptionalParties?: Array<{ roleId: string; label?: string; order: number }>
  /**
   * Fields that are not open because they belong to a role with no party in
   * the data. `on` are the roles; the field opens when one has a party.
   */
  waiting?: Array<{ fieldPath: string; on: string[] }>
  /** Required, unattached, visible annexes — in artifact declaration order. */
  openRequiredAnnexes: Array<{ annexId: string; label?: string; order: number }>
  /** Optional, unattached, visible annexes — in artifact declaration order. */
  openOptionalAnnexes: Array<{ annexId: string; label?: string; order: number }>
  /**
   * The canonical DAG-ordered, required-first candidate sequence (fields and
   * parties), straight from core — the single source of next-field order.
   */
  candidates?: Array<{ kind: 'field' | 'party' | 'annex'; key: string; required: boolean; order: number }>
  /**
   * Values the fill cannot hold because of who gives the item: it belongs to
   * a role that is neither filled for nor given, or to a role with no party
   * in the data. `reason` is core's message.
   */
  notOwned?: Array<{ kind: 'field' | 'party' | 'annex'; key: string; reason: string }>
  /**
   * The rules a fill for named roles does not check. `outside`: the rule
   * reads the part of a role that is neither filled for nor given; `roles`
   * are the roles to name or give. `given`: the rule reads only given parts;
   * `roles` are those given roles.
   */
  rulesNotChecked?: Array<{ ruleId: string; reason: 'outside' | 'given'; roles: string[] }>
}

/**
 * Validated party value as returned by validatePartyInput. The engine treats
 * this as opaque — it's just a value to round-trip from validator to renderer.
 */
export type PartyValidation = { ok: true; value: unknown } | { ok: false; issues: Issue[] }

/**
 * Validated annex value (an Attachment) as returned by validateAnnexInput.
 * Opaque to the engine, like a party.
 */
export type AnnexValidation = { ok: true; value: unknown } | { ok: false; issues: Issue[] }

/**
 * Read-only interface the engine uses to query the artifact. Tests build a
 * fake; production wires this to @asterdoc/core via a factory in derive.ts.
 */
export interface ArtifactRuntime {
  /**
   * True iff the field exists in the artifact schema (regardless of
   * visibility). A row index past the list's `maxItems` names no field.
   */
  hasField(fieldPath: string): boolean
  /** True iff the artifact defines a party role with this id. */
  hasParty(roleId: string): boolean
  /** True iff the artifact defines an annex slot with this id. */
  hasAnnex(annexId: string): boolean
  /**
   * Compute the open-required and open-optional buckets given current state:
   * flat field answers, parties keyed by role (an array for a role with
   * `max > 1`), and annexes keyed by id. `sessionPayload` builds the last two.
   * With `roles`, only the items of the roles the fill is for are open.
   */
  getFillState(
    answers: Record<string, unknown>,
    parties: Record<string, unknown>,
    annexes: Record<string, unknown>,
    roles?: FillRoles,
  ): FillStateSnapshot
  /**
   * Why a session cannot start with these roles: an empty list, a role the
   * artifact does not define, `given` with no `as`, or a role in both.
   * `undefined` when it can.
   */
  checkRoles(roles: FillRoles): string | undefined
  /** Validate a value against the field's per-field schema. */
  validateField(fieldPath: string, value: unknown): FieldValidation
  /**
   * For a member of an address field with `codes: true` (`home.region`):
   * the field that holds it and the member's name. `undefined` for any other
   * path, including members of other composite fields. `execute` writes an
   * `answer` or `revise` of such a member as a write of the whole address,
   * the member merged over its stored value.
   */
  memberOf?(fieldPath: string): { fieldPath: string; member: string } | undefined
  /**
   * Validate a value against the party role's schema at `index` (0 for a
   * single-party role); returns the normalized party.
   */
  validateParty(roleId: string, value: unknown, index: number): PartyValidation
  /** Validate a value against the annex slot's Attachment schema. */
  validateAnnex(annexId: string, value: unknown): AnnexValidation
  /**
   * Enumerate every field path the artifact defines (declaration order). A
   * list contributes its own path and its item paths under `[]`, for example
   * `items` and `items[].name`.
   */
  listFields(): Array<{ fieldPath: string; required: boolean; type?: string }>
  /**
   * Enumerate every party role the artifact defines (declaration order).
   * `max` is how many parties the role accepts; above 1 the payload carries
   * the role as an array.
   */
  listParties(): Array<{
    roleId: string
    label?: string
    partyType: 'person' | 'organization' | 'any'
    max: number
  }>
  /** Enumerate every annex slot the artifact defines (declaration order). */
  listAnnexes(): Array<{ annexId: string; label?: string }>
}

export type ExecuteOptions = {
  /**
   * If supplied, execute() rejects with `stale-state` when the session's
   * current event count doesn't match. Use for optimistic concurrency.
   */
  expectedEventCount?: number
  /** Injected clock for tests. Defaults to `new Date().toISOString()`. */
  now?: () => string
}
