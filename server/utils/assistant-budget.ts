// The usage budget per user (#203): how much a user's recorded usage
// (assistant-usage.ts) may cost in three rolling windows, set in US dollars
// by `NUXT_ASSISTANT_LIMITS_BUDGET_5H`, `_WEEK` and `_MONTH`. An empty value
// turns its window off; users on `NUXT_ASSISTANT_LIMITS_EXEMPT_EMAILS` have
// no budget. Checked before a turn starts (assistant-turn-lock.ts) and
// before a title is generated; a turn that is running finishes.

import { and, asc, eq, gt } from 'drizzle-orm'
import { createError } from 'h3'
import type { useDb } from '../db'
import { assistantUsage, user } from '../db/schema'
import type { AssistantUsage, AssistantUsageWindowKey } from '../../shared/assistant-chat'
import { warnOnce } from './warn-once'

type Db = ReturnType<typeof useDb>

const HOUR_MS = 60 * 60 * 1000

const WINDOWS: ReadonlyArray<{ key: AssistantUsageWindowKey, ms: number, env: string }> = [
  { key: '5h', ms: 5 * HOUR_MS, env: 'NUXT_ASSISTANT_LIMITS_BUDGET_5H' },
  { key: 'week', ms: 7 * 24 * HOUR_MS, env: 'NUXT_ASSISTANT_LIMITS_BUDGET_WEEK' },
  { key: 'month', ms: 30 * 24 * HOUR_MS, env: 'NUXT_ASSISTANT_LIMITS_BUDGET_MONTH' },
]

interface BudgetRuntimeConfig {
  /** Every value may have come straight from an env var, parsed by Nitro (`destr`). */
  budget?: Partial<Record<AssistantUsageWindowKey, unknown>>
  exemptEmails?: unknown
}

/**
 * A window's limit in micro-dollars; null = the window is off (empty). An
 * invalid value (`1,50`, a negative number, …) closes the window like 0
 * does, so a typo can't lift the cap unnoticed; it is logged once.
 */
export function parseBudgetLimit(value: unknown, env: string): number | null {
  if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) {
    return null
  }
  const dollars = typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : value
  const micros = typeof dollars === 'number' ? Math.round(dollars * 1_000_000) : Number.NaN
  if (!Number.isSafeInteger(micros) || micros < 0) {
    warnOnce(`[assistant] ${env}: ${JSON.stringify(String(value))} is not an amount in US dollars, the assistant stays closed for users with a budget`)
    return 0
  }
  return micros
}

/** The comma-separated addresses, trimmed and lowercased. */
export function parseExemptEmails(value: unknown): Set<string> {
  const emails = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : []
  return new Set(emails.map(email => String(email).trim().toLowerCase()).filter(email => email !== ''))
}

export interface UsageCost {
  costMicros: number
  createdAt: Date
}

/**
 * One window's state at `now` (ms) from the user's usage, oldest first. A
 * row counts until exactly `windowMs` after it was made. `resetsAt`: used
 * up, when enough of the oldest usage has dropped out; else when the share
 * starts to fall. null = nothing used, or it never frees up (limit 0).
 */
export function windowStatus(rows: readonly UsageCost[], limitMicros: number, windowMs: number, now: number): { percent: number, exhausted: boolean, resetsAt: Date | null } {
  const counted = rows.filter(row => row.costMicros > 0 && row.createdAt.getTime() > now - windowMs)
  const used = counted.reduce((sum, row) => sum + row.costMicros, 0)
  const exhausted = used >= limitMicros

  let rest = used
  const freeing = exhausted
    ? counted.find((row) => {
        rest -= row.costMicros
        return rest < limitMicros
      })
    : counted[0]

  return {
    percent: exhausted ? 100 : Math.min(99, Math.floor((used * 100) / limitMicros)),
    exhausted,
    resetsAt: freeing ? new Date(freeing.createdAt.getTime() + windowMs) : null,
  }
}

const UNLIMITED: AssistantUsage = { limited: false, windows: [], blocked: false, blockedUntil: null }

/** The user's budget as `GET /api/assistant/usage` returns it: shares, never amounts. */
export function getAssistantUsage(db: Db, userId: string, now = Date.now()): AssistantUsage {
  const config = (useRuntimeConfig().assistant as { limits?: BudgetRuntimeConfig } | undefined)?.limits
  const limits = WINDOWS.flatMap((window) => {
    const limitMicros = parseBudgetLimit(config?.budget?.[window.key], window.env)
    return limitMicros === null ? [] : [{ ...window, limitMicros }]
  })
  if (limits.length === 0) {
    return UNLIMITED
  }
  const exempt = parseExemptEmails(config?.exemptEmails)
  if (exempt.size > 0) {
    const email = db.select({ email: user.email }).from(user).where(eq(user.id, userId)).get()?.email
    if (email && exempt.has(email.trim().toLowerCase())) {
      return UNLIMITED
    }
  }

  const longest = Math.max(...limits.map(window => window.ms))
  const rows = db
    .select({ costMicros: assistantUsage.costMicros, createdAt: assistantUsage.createdAt })
    .from(assistantUsage)
    .where(and(eq(assistantUsage.userId, userId), gt(assistantUsage.createdAt, new Date(now - longest))))
    .orderBy(asc(assistantUsage.createdAt))
    .all()
  const statuses = limits.map(window => ({ key: window.key, ...windowStatus(rows, window.limitMicros, window.ms, now) }))

  // Free again once every used-up window is.
  const resets = statuses.filter(status => status.exhausted).map(status => status.resetsAt)
  const blockedUntil = resets.length > 0 && resets.every(reset => reset !== null)
    ? new Date(Math.max(...resets.map(reset => reset.getTime()))).toISOString()
    : null

  return {
    limited: true,
    windows: statuses.map(status => ({ ...status, resetsAt: status.resetsAt?.toISOString() ?? null })),
    blocked: resets.length > 0,
    blockedUntil,
  }
}

/** Refuses a turn with 429 `budget_exhausted` and `params.resetsAt` (null = no time known) when one of the user's windows is used up. */
export function requireAssistantBudget(db: Db, userId: string): void {
  const usage = getAssistantUsage(db, userId)
  if (usage.blocked) {
    throw createError({
      statusCode: 429,
      statusMessage: 'The usage budget is used up',
      data: { code: 'budget_exhausted', params: { resetsAt: usage.blockedUntil } },
    })
  }
}
