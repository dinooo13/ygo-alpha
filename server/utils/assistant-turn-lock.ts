// Per-user "one chat turn in flight at a time" guard used by
// `POST /api/assistant/chat/:id/messages` (see docs/adr/0010's "Loop limits"
// decision — an in-memory, process-local, module-level lock, the shape the
// former one-shot deck assistant endpoint used too). Extracted out of the endpoint file so its
// acquire/release semantics can be unit tested directly (repo convention:
// util-level tests, not a spun-up HTTP server) — see
// tests/nuxt/assistant-turn-lock.test.ts.

import { createError } from 'h3'
import type { useDb } from '../db'
import { requireAssistantBudget } from './assistant-budget'

const usersInFlight = new Set<string>()

/** Whether the given user already has a turn running. */
export function isTurnInFlight(userId: string): boolean {
  return usersInFlight.has(userId)
}

/** Claims the lock. Call only right after `isTurnInFlight` returned `false` — with nothing awaited in between, so no other request can observe the gap. */
export function claimTurnLock(userId: string): void {
  usersInFlight.add(userId)
}

/**
 * Claims the lock for a new turn, or refuses it: 409 `turn_in_progress`
 * while another one runs, 429 `budget_exhausted` when the budget is used up
 * (#203). One synchronous step, so neither a second submit nor a turn that
 * ends in between gets past the checks.
 */
export function claimTurn(db: ReturnType<typeof useDb>, userId: string): void {
  if (isTurnInFlight(userId)) {
    throw createError({ statusCode: 409, statusMessage: 'A turn is already in progress', data: { code: 'turn_in_progress' } })
  }
  requireAssistantBudget(db, userId)
  claimTurnLock(userId)
}

/** Releases the lock. Safe to call even if it was never claimed (or already released) for this user. */
export function releaseTurnLock(userId: string): void {
  usersInFlight.delete(userId)
}
