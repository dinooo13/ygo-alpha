// Per-user "one chat turn in flight at a time" guard used by
// `POST /api/assistant/chat/:id/stream` (see docs/adr/0010's "Loop limits"
// decision — an in-memory, process-local, module-level lock, the shape the
// former one-shot deck assistant endpoint used too). It knows the turn's
// conversation, so `GET …/messages` can say that one is still running.
// Extracted out of the endpoint file so its acquire/release semantics can be
// unit tested directly (repo convention: util-level tests, not a spun-up HTTP
// server) — see tests/nuxt/assistant-turn-lock.test.ts.

import { createError } from 'h3'
import type { useDb } from '../db'
import { requireAssistantBudget } from './assistant-budget'

/** The conversation each user's running turn belongs to. */
const turnsInFlight = new Map<string, string>()

/** Whether the given user already has a turn running, in any conversation or in the given one. */
export function isTurnInFlight(userId: string, conversationId?: string): boolean {
  return conversationId === undefined ? turnsInFlight.has(userId) : turnsInFlight.get(userId) === conversationId
}

/** Claims the lock. Call only right after `isTurnInFlight` returned `false` — with nothing awaited in between, so no other request can observe the gap. */
export function claimTurnLock(userId: string, conversationId: string): void {
  turnsInFlight.set(userId, conversationId)
}

/**
 * Claims the lock for a new turn, or refuses it: 409 `turn_in_progress`
 * while another one runs, 429 `budget_exhausted` when the budget is used up
 * (#203). One synchronous step, so neither a second submit nor a turn that
 * ends in between gets past the checks.
 */
export function claimTurn(db: ReturnType<typeof useDb>, userId: string, conversationId: string): void {
  if (isTurnInFlight(userId)) {
    throw createError({ statusCode: 409, statusMessage: 'A turn is already in progress', data: { code: 'turn_in_progress' } })
  }
  requireAssistantBudget(db, userId)
  claimTurnLock(userId, conversationId)
}

/** Releases the lock. Safe to call even if it was never claimed (or already released) for this user. */
export function releaseTurnLock(userId: string): void {
  turnsInFlight.delete(userId)
}
