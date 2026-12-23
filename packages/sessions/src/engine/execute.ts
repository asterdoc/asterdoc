import { project } from '../event-log/projector'
import { fillStateOf, lockCovering, relatedPaths } from './payload'
import type { Actor, Issue, ProjectedSession, SessionEvent } from '../event-log/types'
import type { ArtifactRuntime, Command, CommandErrorCode, CommandResult, ExecuteOptions, FormSession } from './types'

function defaultNow(): string {
  return new Date().toISOString()
}

function reject(code: CommandErrorCode, reason: string, issues?: Issue[]): CommandResult {
  return issues && issues.length > 0 ? { ok: false, code, reason, issues } : { ok: false, code, reason }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function memberWrite(
  cmd: Extract<Command, { kind: 'answer' | 'revise' }>,
  owner: { fieldPath: string; member: string },
  session: FormSession,
): Command {
  const existing = project(session.events).answers[owner.fieldPath]?.value
  const stored = isRecord(existing) ? existing : undefined
  return {
    kind: stored ? 'revise' : 'answer',
    fieldPath: owner.fieldPath,
    value: { ...stored, [owner.member]: cmd.value },
    source: cmd.source,
  }
}

function appendEvents(session: FormSession, emitted: SessionEvent[]): FormSession {
  return {
    ...session,
    events: [...session.events, ...emitted],
  }
}

function fieldIsVisible(fillState: ReturnType<ArtifactRuntime['getFillState']>, fieldPath: string): boolean {
  if (fillState.resolved !== true) return false
  const visible = [...fillState.openRequired, ...fillState.openOptional, ...fillState.done].find(
    (field) => field.fieldPath === fieldPath,
  )
  return visible !== undefined && (visible.status === 'required' || visible.status === 'optional')
}

function fieldIsHidden(fillState: ReturnType<ArtifactRuntime['getFillState']>, fieldPath: string): boolean {
  return fillState.done.some((field) => field.fieldPath === fieldPath && field.status === 'hidden')
}

function lockRefusal(projected: ProjectedSession, fieldPath: string): CommandResult | undefined {
  const lock = lockCovering(projected.lockedPaths, fieldPath)
  if (lock === undefined) return undefined
  const through = lock === fieldPath ? '' : `, because ${lock} is locked`
  return reject('field-locked', `field ${fieldPath} is locked by prefill and cannot be changed${through}`)
}

function lockedPartyReason(roleId: string): CommandResult {
  return reject('party-locked', `party role ${roleId} is locked by prefill and cannot be changed`)
}

type Write =
  | { kind: 'field'; values: Record<string, unknown> }
  | { kind: 'party'; roleId: string; index: number; party: unknown }
  | { kind: 'annex'; annexId: string; attachment: unknown }

const WRITTEN = { at: '', source: 'user' } as const

function withWrite(projected: ProjectedSession, write: Write): ProjectedSession {
  if (write.kind === 'party') {
    const key = `${write.roleId}#${write.index}`
    return { ...projected, parties: { ...projected.parties, [key]: { ...write, ...WRITTEN } } }
  }
  if (write.kind === 'annex') {
    return { ...projected, annexes: { ...projected.annexes, [write.annexId]: { ...write, ...WRITTEN } } }
  }
  const answers = { ...projected.answers }
  for (const [fieldPath, value] of Object.entries(write.values)) {
    answers[fieldPath] = { value, revisions: 0, ...WRITTEN }
  }
  return { ...projected, answers }
}

function ownerRefusal(
  projected: ProjectedSession,
  runtime: ArtifactRuntime,
  write: Write,
  after = fillStateOf(withWrite(projected, write), runtime),
): { key: string; reason: string } | undefined {
  const keys =
    write.kind === 'field' ? Object.keys(write.values) : [write.kind === 'party' ? write.roleId : write.annexId]
  return after.notOwned?.find((item) => item.kind === write.kind && keys.some((key) => relatedPaths(item.key, key)))
}

function unresolvedReason(fieldPath: string): CommandResult {
  return reject(
    'unresolved-state',
    `presentation state for ${fieldPath} is unresolved; the field cannot be offered or changed`,
  )
}

/**
 * The single mutation point for FormSessions.
 *
 * Pure: given the same inputs (including an injected `now`), returns the same
 * output. No IO, no global state. The caller is responsible for persisting
 * the returned session.
 *
 * Enforces all command pre-conditions against the current projection and the
 * artifact runtime. Emits one or more events on success; rejects with a
 * typed error code on failure.
 */
export function execute(
  session: FormSession,
  runtime: ArtifactRuntime,
  cmd: Command,
  actor: Actor,
  options: ExecuteOptions = {},
): CommandResult {
  const now = options.now ?? defaultNow

  if ((cmd.kind === 'answer' || cmd.kind === 'revise') && !runtime.hasField(cmd.fieldPath)) {
    const owner = runtime.memberOf?.(cmd.fieldPath)
    if (owner) return execute(session, runtime, memberWrite(cmd, owner, session), actor, options)
  }

  if (options.expectedEventCount !== undefined && options.expectedEventCount !== session.events.length) {
    return reject('stale-state', `expected ${options.expectedEventCount} events, found ${session.events.length}`)
  }

  const projected = project(session.events)
  if (projected.status === 'abandoned' || projected.status === 'rendered') {
    // Lifecycle terminal — no commands except inspect/validate are allowed.
    // We allow `validate` so the agent can still report state; everything
    // else is rejected.
    if (cmd.kind !== 'validate') {
      return reject('session-not-active', `session is ${projected.status} — no further commands accepted`)
    }
  }

  switch (cmd.kind) {
    case 'start': {
      if (session.events.length > 0) {
        return reject('session-already-started', `session already has ${session.events.length} events`)
      }
      if (cmd.as !== undefined || cmd.given !== undefined) {
        const refused = runtime.checkRoles({
          ...(cmd.as !== undefined ? { as: cmd.as } : {}),
          ...(cmd.given !== undefined ? { given: cmd.given } : {}),
        })
        if (refused !== undefined) return reject('invalid-roles', refused)
      }
      const emitted: SessionEvent[] = [
        {
          v: 1,
          t: 'SessionStarted',
          at: now(),
          by: actor,
          artifact: session.artifactRef.name,
          ...(cmd.as !== undefined ? { as: [...cmd.as] } : {}),
          ...(cmd.given !== undefined ? { given: [...cmd.given] } : {}),
        },
      ]
      return { ok: true, session: appendEvents(session, emitted), emitted }
    }

    case 'prefill': {
      const values: Record<string, unknown> = {}
      const sources: Record<string, 'prefill'> = {}
      for (const [fieldPath, value] of Object.entries(cmd.values)) {
        if (!runtime.hasField(fieldPath) || fieldPath.includes('[]')) {
          return reject('field-not-found', `prefill field ${fieldPath} does not exist on the artifact`)
        }
        const locked = lockRefusal(projected, fieldPath)
        if (locked) return locked
        if (fieldPath in projected.answers) {
          return reject('field-already-answered', `prefill field ${fieldPath} is already answered`)
        }
        const validation = runtime.validateField(fieldPath, value)
        if (!validation.ok) {
          return reject(
            'invalid-value',
            `prefill field ${fieldPath}: ${
              validation.issues.map((i) => i.message).join('; ') || 'value rejected by field schema'
            }`,
            validation.issues,
          )
        }
        values[fieldPath] = validation.value
        sources[fieldPath] = 'prefill'
      }
      const write: Write = { kind: 'field', values }
      const after = fillStateOf(withWrite(projected, write), runtime)
      const refusal = ownerRefusal(projected, runtime, write, after)
      if (refusal) return reject('field-not-owned', `prefill field ${refusal.key}: ${refusal.reason}`)
      const lockedPaths = cmd.lockedPaths ?? []
      for (const fieldPath of lockedPaths) {
        if (!runtime.hasField(fieldPath)) {
          return reject('field-not-found', `locked field ${fieldPath} does not exist on the artifact`)
        }
      }
      const lockedPartyRoles = cmd.lockedPartyRoles ?? []
      for (const roleId of lockedPartyRoles) {
        if (!runtime.hasParty(roleId)) {
          return reject('party-not-found', `locked party role ${roleId} does not exist on the artifact`)
        }
      }
      const emitted: SessionEvent[] = [
        {
          v: 1,
          t: 'PrefillApplied',
          at: now(),
          by: actor,
          values,
          sources,
          lockedPaths: [...lockedPaths],
          lockedPartyRoles: [...lockedPartyRoles],
        },
      ]
      const hidden = Object.keys(values).filter((fieldPath) => fieldIsHidden(after, fieldPath))
      return {
        ok: true,
        session: appendEvents(session, emitted),
        emitted,
        ...(hidden.length > 0 && { hiddenFields: hidden }),
      }
    }

    case 'answer': {
      if (!runtime.hasField(cmd.fieldPath)) {
        return reject('field-not-found', `field ${cmd.fieldPath} does not exist on the artifact`)
      }
      const locked = lockRefusal(projected, cmd.fieldPath)
      if (locked) return locked
      const refusal = ownerRefusal(projected, runtime, { kind: 'field', values: { [cmd.fieldPath]: cmd.value } })
      if (refusal) return reject('field-not-owned', refusal.reason)
      const fillState = fillStateOf(projected, runtime)
      if (fillState.resolved !== true) return unresolvedReason(cmd.fieldPath)
      const visible = fieldIsVisible(fillState, cmd.fieldPath)
      if (!visible) {
        return reject('field-not-visible', `field ${cmd.fieldPath} is not currently visible`)
      }
      if (cmd.fieldPath in projected.answers) {
        return reject('field-already-answered', `field ${cmd.fieldPath} is already answered — use revise`)
      }
      const validation = runtime.validateField(cmd.fieldPath, cmd.value)
      if (!validation.ok) {
        return reject(
          'invalid-value',
          validation.issues.map((i) => i.message).join('; ') || 'value rejected by field schema',
          validation.issues,
        )
      }
      const emitted: SessionEvent[] = [
        {
          v: 1,
          t: 'FieldAnswered',
          at: now(),
          by: actor,
          fieldPath: cmd.fieldPath,
          value: validation.value,
          source: cmd.source,
        },
      ]
      return { ok: true, session: appendEvents(session, emitted), emitted }
    }

    case 'revise': {
      if (!runtime.hasField(cmd.fieldPath)) {
        return reject('field-not-found', `field ${cmd.fieldPath} does not exist on the artifact`)
      }
      const locked = lockRefusal(projected, cmd.fieldPath)
      if (locked) return locked
      const existing = projected.answers[cmd.fieldPath]
      if (!existing) {
        return reject('field-not-answered', `field ${cmd.fieldPath} has no value to revise — use answer`)
      }
      const refusal = ownerRefusal(projected, runtime, { kind: 'field', values: { [cmd.fieldPath]: cmd.value } })
      if (refusal) return reject('field-not-owned', refusal.reason)
      const fillState = fillStateOf(projected, runtime)
      if (fillState.resolved !== true) return unresolvedReason(cmd.fieldPath)
      if (!fieldIsVisible(fillState, cmd.fieldPath)) {
        return reject('field-not-visible', `field ${cmd.fieldPath} is not currently visible`)
      }
      const validation = runtime.validateField(cmd.fieldPath, cmd.value)
      if (!validation.ok) {
        return reject(
          'invalid-value',
          validation.issues.map((i) => i.message).join('; ') || 'value rejected by field schema',
          validation.issues,
        )
      }
      const emitted: SessionEvent[] = [
        {
          v: 1,
          t: 'FieldRevised',
          at: now(),
          by: actor,
          fieldPath: cmd.fieldPath,
          previous: existing.value,
          value: validation.value,
          source: cmd.source,
        },
      ]
      return { ok: true, session: appendEvents(session, emitted), emitted }
    }

    case 'clear': {
      if (!runtime.hasField(cmd.fieldPath)) {
        return reject('field-not-found', `field ${cmd.fieldPath} does not exist on the artifact`)
      }
      const locked = lockRefusal(projected, cmd.fieldPath)
      if (locked) return locked
      const existing = projected.answers[cmd.fieldPath]
      if (!existing) {
        return reject('field-not-answered', `field ${cmd.fieldPath} has no value to clear`)
      }
      const fillState = fillStateOf(projected, runtime)
      if (fillState.resolved !== true) return unresolvedReason(cmd.fieldPath)
      if (!fieldIsVisible(fillState, cmd.fieldPath)) {
        return reject('field-not-visible', `field ${cmd.fieldPath} is not currently visible`)
      }
      const emitted: SessionEvent[] = [
        {
          v: 1,
          t: 'FieldCleared',
          at: now(),
          by: actor,
          fieldPath: cmd.fieldPath,
          previous: existing.value,
        },
      ]
      return { ok: true, session: appendEvents(session, emitted), emitted }
    }

    case 'defer': {
      if (!runtime.hasField(cmd.fieldPath)) {
        return reject('field-not-found', `field ${cmd.fieldPath} does not exist on the artifact`)
      }
      if (cmd.fieldPath in projected.answers) {
        return reject('field-already-answered', `cannot defer ${cmd.fieldPath}: already answered — clear first`)
      }
      if (projected.deferred.has(cmd.fieldPath)) {
        return reject('field-already-deferred', `${cmd.fieldPath} is already deferred`)
      }
      const fillState = fillStateOf(projected, runtime)
      if (fillState.resolved !== true) return unresolvedReason(cmd.fieldPath)
      const visible =
        fillState.openRequired.some((f) => f.fieldPath === cmd.fieldPath && f.status === 'required') ||
        fillState.openOptional.some((f) => f.fieldPath === cmd.fieldPath && f.status === 'optional')
      if (!visible) {
        return reject('field-not-visible', `field ${cmd.fieldPath} is not currently visible`)
      }
      const emitted: SessionEvent[] = [
        {
          v: 1,
          t: 'FieldDeferred',
          at: now(),
          by: actor,
          fieldPath: cmd.fieldPath,
          ...(cmd.note !== undefined ? { note: cmd.note } : {}),
        },
      ]
      return { ok: true, session: appendEvents(session, emitted), emitted }
    }

    case 'undefer': {
      if (!projected.deferred.has(cmd.fieldPath)) {
        return reject('field-not-deferred', `${cmd.fieldPath} is not currently deferred`)
      }
      const emitted: SessionEvent[] = [
        {
          v: 1,
          t: 'FieldUndeferred',
          at: now(),
          by: actor,
          fieldPath: cmd.fieldPath,
        },
      ]
      return { ok: true, session: appendEvents(session, emitted), emitted }
    }

    case 'skip': {
      if (!runtime.hasField(cmd.fieldPath)) {
        return reject('field-not-found', `field ${cmd.fieldPath} does not exist on the artifact`)
      }
      if (cmd.fieldPath in projected.answers) {
        return reject('field-already-answered', `cannot skip ${cmd.fieldPath}: already answered`)
      }
      if (projected.skipped.has(cmd.fieldPath)) {
        return reject('field-already-skipped', `${cmd.fieldPath} is already skipped`)
      }
      const fillState = fillStateOf(projected, runtime)
      if (fillState.resolved !== true) return unresolvedReason(cmd.fieldPath)
      const inRequired = fillState.openRequired.some((f) => f.fieldPath === cmd.fieldPath && f.status === 'required')
      const inOptional = fillState.openOptional.some((f) => f.fieldPath === cmd.fieldPath && f.status === 'optional')
      if (!inRequired && !inOptional) {
        return reject('field-not-visible', `field ${cmd.fieldPath} is not currently visible`)
      }
      if (inRequired) {
        return reject('field-required', `cannot skip ${cmd.fieldPath}: it is currently required — defer instead`)
      }
      const emitted: SessionEvent[] = [
        {
          v: 1,
          t: 'FieldSkipped',
          at: now(),
          by: actor,
          fieldPath: cmd.fieldPath,
          ...(cmd.note !== undefined ? { note: cmd.note } : {}),
        },
      ]
      return { ok: true, session: appendEvents(session, emitted), emitted }
    }

    case 'unskip': {
      if (!projected.skipped.has(cmd.fieldPath)) {
        return reject('field-not-skipped', `${cmd.fieldPath} is not currently skipped`)
      }
      const emitted: SessionEvent[] = [
        {
          v: 1,
          t: 'FieldUnskipped',
          at: now(),
          by: actor,
          fieldPath: cmd.fieldPath,
        },
      ]
      return { ok: true, session: appendEvents(session, emitted), emitted }
    }

    case 'present': {
      if (!runtime.hasField(cmd.fieldPath)) {
        return reject('field-not-found', `field ${cmd.fieldPath} does not exist on the artifact`)
      }
      const fillState = fillStateOf(projected, runtime)
      if (fillState.resolved !== true) return unresolvedReason(cmd.fieldPath)
      const visible = fieldIsVisible(fillState, cmd.fieldPath)
      if (!visible) {
        return reject('field-not-visible', `field ${cmd.fieldPath} is not currently visible`)
      }
      const emitted: SessionEvent[] = [
        {
          v: 1,
          t: 'FieldPresented',
          at: now(),
          by: actor,
          fieldPath: cmd.fieldPath,
          presentation: cmd.presentation,
          turn: projected.currentTurn + 1,
        },
      ]
      return { ok: true, session: appendEvents(session, emitted), emitted }
    }

    case 'answerParty': {
      if (!runtime.hasParty(cmd.roleId)) {
        return reject('party-not-found', `party role ${cmd.roleId} does not exist on the artifact`)
      }
      if (projected.lockedPartyRoles.has(cmd.roleId)) return lockedPartyReason(cmd.roleId)
      const index = cmd.index ?? 0
      // Core checks the index against the role's `max` and ties the party id
      // to it. A role's parties must also stay contiguous, because the
      // payload carries them as an array whose position is the index.
      const validation = runtime.validateParty(cmd.roleId, cmd.value, index)
      if (!validation.ok) {
        return reject(
          'invalid-value',
          validation.issues.map((i) => i.message).join('; ') || 'party value rejected by schema',
          validation.issues,
        )
      }
      const filled = Object.values(projected.parties).filter((p) => p.roleId === cmd.roleId).length
      if (index > filled) {
        return reject(
          'party-index-out-of-order',
          `party role ${cmd.roleId} has ${filled} filled; answer index ${filled} next`,
        )
      }
      const refusal = ownerRefusal(projected, runtime, {
        kind: 'party',
        roleId: cmd.roleId,
        index,
        party: validation.value,
      })
      if (refusal) return reject('party-not-owned', refusal.reason)
      const emitted: SessionEvent[] = [
        {
          v: 1,
          t: 'PartyAnswered',
          at: now(),
          by: actor,
          roleId: cmd.roleId,
          index,
          party: validation.value,
          source: cmd.source,
        },
      ]
      return { ok: true, session: appendEvents(session, emitted), emitted }
    }

    case 'answerAnnex': {
      if (!runtime.hasAnnex(cmd.annexId)) {
        return reject('annex-not-found', `annex ${cmd.annexId} does not exist on the artifact`)
      }
      const validation = runtime.validateAnnex(cmd.annexId, cmd.value)
      if (!validation.ok) {
        return reject(
          'invalid-value',
          validation.issues.map((i) => i.message).join('; ') || 'annex value rejected by schema',
          validation.issues,
        )
      }
      const refusal = ownerRefusal(projected, runtime, {
        kind: 'annex',
        annexId: cmd.annexId,
        attachment: validation.value,
      })
      if (refusal) return reject('annex-not-owned', refusal.reason)
      const emitted: SessionEvent[] = [
        {
          v: 1,
          t: 'AnnexAnswered',
          at: now(),
          by: actor,
          annexId: cmd.annexId,
          attachment: validation.value,
          source: cmd.source,
        },
      ]
      return { ok: true, session: appendEvents(session, emitted), emitted }
    }

    case 'clearAnnex': {
      const existing = projected.annexes[cmd.annexId]
      if (!existing) {
        return reject('annex-not-answered', `annex ${cmd.annexId} has no attachment to clear`)
      }
      const emitted: SessionEvent[] = [
        {
          v: 1,
          t: 'AnnexCleared',
          at: now(),
          by: actor,
          annexId: cmd.annexId,
          previous: existing.attachment,
        },
      ]
      return { ok: true, session: appendEvents(session, emitted), emitted }
    }

    case 'validate': {
      const emitted: SessionEvent[] = [
        {
          v: 1,
          t: 'ValidationRan',
          at: now(),
          valid: cmd.valid,
          errors: cmd.errors,
        },
      ]
      return { ok: true, session: appendEvents(session, emitted), emitted }
    }

    case 'render': {
      const emitted: SessionEvent[] = [
        {
          v: 1,
          t: 'DocumentRendered',
          at: now(),
          renderRef: cmd.renderRef,
        },
      ]
      return { ok: true, session: appendEvents(session, emitted), emitted }
    }

    case 'abandon': {
      const emitted: SessionEvent[] = [
        {
          v: 1,
          t: 'SessionAbandoned',
          at: now(),
          by: actor,
        },
      ]
      return { ok: true, session: appendEvents(session, emitted), emitted }
    }

    default: {
      const _exhaustive: never = cmd
      void _exhaustive
      return reject('invalid-value', 'unknown command')
    }
  }
}
