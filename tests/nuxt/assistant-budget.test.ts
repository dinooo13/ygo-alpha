// The usage budget per user (server/utils/assistant-budget.ts, #203): reading
// the limits, the rolling windows and their reset times, who has no budget,
// and the refusal of a new turn.

import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as schema from '../../server/db/schema'
import { getAssistantUsage, parseBudgetLimit, parseExemptEmails, windowStatus } from '../../server/utils/assistant-budget'
import { claimTurn, claimTurnLock, isTurnInFlight, releaseTurnLock } from '../../server/utils/assistant-turn-lock'

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const NOW = Date.parse('2026-01-31T12:00:00Z')
const NO_BUDGET = { limited: false, windows: [], blocked: false, blockedUntil: null }

function createTestDb() {
  const sqlite = new Database(':memory:')
  const db = drizzle(sqlite, { schema })
  migrate(db, { migrationsFolder: './server/db/migrations' })
  return db
}

let db: ReturnType<typeof createTestDb>

type LimitsConfig = { budget: Record<string, unknown>, exemptEmails: unknown }
const limitsConfig = () => (useRuntimeConfig().assistant as unknown as { limits: LimitsConfig }).limits

function configure(budget: Record<string, unknown>, exemptEmails: unknown = '') {
  Object.assign(limitsConfig(), { budget: { '5h': '', 'week': '', 'month': '', ...budget }, exemptEmails })
}

beforeEach(() => {
  db = createTestDb()
  const now = new Date()
  db.insert(schema.user).values([
    { id: 'user-a', name: 'User A', email: 'A@example.com', createdAt: now, updatedAt: now },
    { id: 'user-b', name: 'User B', email: 'b@example.com', createdAt: now, updatedAt: now },
  ]).run()
})

afterEach(() => {
  configure({})
  releaseTurnLock('user-a')
  vi.restoreAllMocks()
})

let usageId = 0

function addUsage(costMicros: number, createdAt: number, userId = 'user-a', kind: 'chat' | 'title' = 'chat') {
  usageId += 1
  db.insert(schema.assistantUsage).values({ id: `usage-${usageId}`, userId, kind, model: 'fake', costMicros, createdAt: new Date(createdAt) }).run()
}

describe('parseBudgetLimit', () => {
  it.each([
    [undefined, null], [null, null], ['', null], ['  ', null],
    [1, 1_000_000], [2.5, 2_500_000], ['2.50', 2_500_000], [' 5 ', 5_000_000], [0.05, 50_000], [0, 0], ['0', 0],
  ])('%j → %j', (value, expected) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(parseBudgetLimit(value, 'X')).toBe(expected)
    expect(warn).not.toHaveBeenCalled()
  })

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY, 1e308, 'abc', '1,50', '-2', '$1', true, { a: 1 }])('closes the window for %j, logged once', (value) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(parseBudgetLimit(value, 'NUXT_TEST')).toBe(0)
    expect(parseBudgetLimit(value, 'NUXT_TEST')).toBe(0)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('NUXT_TEST'))
  })
})

describe('parseExemptEmails', () => {
  it('splits, trims and lowercases', () => {
    expect([...parseExemptEmails(' A@example.com,, b@Example.com ,')]).toEqual(['a@example.com', 'b@example.com'])
    expect([...parseExemptEmails(['A@example.com'])]).toEqual(['a@example.com'])
    expect(parseExemptEmails('').size).toBe(0)
    expect(parseExemptEmails(undefined).size).toBe(0)
  })
})

describe('windowStatus', () => {
  const row = (costMicros: number, hoursAgo: number) => ({ costMicros, createdAt: new Date(NOW - hoursAgo * HOUR) })
  const inHours = (hours: number) => new Date(NOW + hours * HOUR)
  const status = (rows: Array<ReturnType<typeof row>>, limit: number) => windowStatus(rows, limit, 5 * HOUR, NOW)

  it('is empty with nothing used, or only free usage', () => {
    expect(status([], 100)).toEqual({ percent: 0, exhausted: false, resetsAt: null })
    expect(status([row(0, 1)], 100)).toEqual({ percent: 0, exhausted: false, resetsAt: null })
  })

  it('sums the window\'s rows; below the limit it frees up when the oldest one drops out', () => {
    expect(status([row(50, 6), row(10, 4), row(13, 1)], 100)).toEqual({ percent: 23, exhausted: false, resetsAt: inHours(1) })
  })

  it('counts a row until exactly the window\'s length after it', () => {
    expect(status([row(100, 5)], 100)).toEqual({ percent: 0, exhausted: false, resetsAt: null })
    expect(windowStatus([row(100, 5)], 100, 5 * HOUR, NOW - 1)).toEqual({ percent: 100, exhausted: true, resetsAt: new Date(NOW) })
  })

  it('used up, frees up once enough of the oldest usage is out', () => {
    // 60 + 30 + 40 = 130: without the first row 70 are left.
    expect(status([row(60, 4), row(30, 3), row(40, 1)], 100)).toEqual({ percent: 100, exhausted: true, resetsAt: inHours(1) })
    // 10 + 30 + 90 = 130: 120 without the first row, 90 without the second.
    expect(status([row(10, 4), row(30, 3), row(90, 1)], 100)).toEqual({ percent: 100, exhausted: true, resetsAt: inHours(2) })
    // Exactly the limit left is still used up.
    expect(status([row(10, 4), row(100, 1)], 100).resetsAt).toEqual(inHours(4))
  })

  it('shows 100 % only when used up', () => {
    expect(status([row(9_999, 1)], 10_000)).toMatchObject({ percent: 99, exhausted: false })
    expect(status([row(10_000, 1)], 10_000)).toMatchObject({ percent: 100, exhausted: true })
  })

  it('never frees up with a limit of 0', () => {
    expect(status([], 0)).toEqual({ percent: 100, exhausted: true, resetsAt: null })
    expect(status([row(5, 1)], 0)).toEqual({ percent: 100, exhausted: true, resetsAt: null })
  })
})

describe('getAssistantUsage', () => {
  it('has no limit without a configured budget, however much was used', () => {
    configure({})
    addUsage(1_000_000_000, NOW - HOUR)
    expect(getAssistantUsage(db, 'user-a', NOW)).toEqual(NO_BUDGET)
  })

  it('reports the configured windows only, over chat and title usage of this user', () => {
    configure({ '5h': 1, 'month': '5' })
    addUsage(200_000, NOW - HOUR)
    addUsage(30_000, NOW - HOUR / 2, 'user-a', 'title')
    addUsage(770_000, NOW - 10 * DAY)
    addUsage(9_000_000, NOW - 31 * DAY)
    addUsage(9_000_000, NOW - HOUR, 'user-b')
    expect(getAssistantUsage(db, 'user-a', NOW)).toEqual({
      limited: true,
      windows: [
        { key: '5h', percent: 23, exhausted: false, resetsAt: new Date(NOW + 4 * HOUR).toISOString() },
        { key: 'month', percent: 20, exhausted: false, resetsAt: new Date(NOW + 20 * DAY).toISOString() },
      ],
      blocked: false,
      blockedUntil: null,
    })
  })

  it('is blocked until the last used-up window frees up', () => {
    configure({ '5h': 1, 'week': 1, 'month': 5 })
    addUsage(1_000_000, NOW - HOUR)
    expect(getAssistantUsage(db, 'user-a', NOW)).toMatchObject({
      windows: [{ key: '5h', exhausted: true }, { key: 'week', exhausted: true }, { key: 'month', percent: 20, exhausted: false }],
      blocked: true,
      blockedUntil: new Date(NOW - HOUR + 7 * DAY).toISOString(),
    })
  })

  it('knows no time when a window is closed', () => {
    configure({ '5h': 1, 'week': 0 })
    addUsage(1_000_000, NOW - HOUR)
    expect(getAssistantUsage(db, 'user-a', NOW)).toMatchObject({ blocked: true, blockedUntil: null })
  })

  it('exempts the listed users, in any case', () => {
    configure({ '5h': 0 }, 'someone@example.com, a@EXAMPLE.com')
    expect(getAssistantUsage(db, 'user-a', NOW)).toEqual(NO_BUDGET)
    expect(getAssistantUsage(db, 'user-b', NOW).blocked).toBe(true)
  })
})

describe('claimTurn', () => {
  function refusal(run: () => void) {
    try {
      run()
    }
    catch (error) {
      const { statusCode, data } = error as { statusCode: number, data: unknown }
      return { statusCode, data }
    }
    return null
  }

  it('refuses a turn with 429 and the reset time once the budget is used up, without claiming the lock', () => {
    configure({ '5h': 1 })
    const createdAt = Date.now() - HOUR
    addUsage(1_000_000, createdAt)
    expect(refusal(() => claimTurn(db, 'user-a', 'conv-1'))).toEqual({
      statusCode: 429,
      data: { code: 'budget_exhausted', params: { resetsAt: new Date(createdAt + 5 * HOUR).toISOString() } },
    })
    expect(isTurnInFlight('user-a')).toBe(false)
  })

  it('answers 409 while a turn runs, also when that turn has used up the budget', () => {
    configure({ '5h': 0 })
    claimTurnLock('user-a', 'conv-1')
    expect(refusal(() => claimTurn(db, 'user-a', 'conv-1'))).toEqual({ statusCode: 409, data: { code: 'turn_in_progress' } })
  })

  it('claims the lock within the budget', () => {
    configure({ '5h': 1 })
    addUsage(999_999, Date.now())
    claimTurn(db, 'user-a', 'conv-1')
    expect(isTurnInFlight('user-a')).toBe(true)
  })
})
