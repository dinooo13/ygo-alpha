// Recording what the assistant's model calls used
// (server/utils/assistant-usage.ts, #203): the token counts in the shapes
// providers report them, and the `assistant_usage` rows.

import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { eq } from 'drizzle-orm'
import Database from 'better-sqlite3'
import { streamText } from 'ai'
import type { LanguageModelUsage } from 'ai'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as schema from '../../server/db/schema'
import { createConversation, deleteConversation } from '../../server/utils/assistant-chat'
import { createOpenAiCompatibleLanguageModel } from '../../server/utils/assistant-model'
import { recordAssistantUsage, usageTokens } from '../../server/utils/assistant-usage'
import type { AssistantUsageRecord } from '../../server/utils/assistant-usage'

function createTestDb() {
  const sqlite = new Database(':memory:')
  const db = drizzle(sqlite, { schema })
  migrate(db, { migrationsFolder: './server/db/migrations' })
  return db
}

let db: ReturnType<typeof createTestDb>

beforeEach(() => {
  db = createTestDb()
  const now = new Date()
  db.insert(schema.user).values({ id: 'user-a', name: 'User A', email: 'a@example.com', createdAt: now, updatedAt: now }).run()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function usage(fields: { input?: number, noCache?: number, cacheRead?: number, cacheWrite?: number, output?: number, raw?: LanguageModelUsage['raw'] }): LanguageModelUsage {
  return {
    inputTokens: fields.input,
    inputTokenDetails: { noCacheTokens: fields.noCache, cacheReadTokens: fields.cacheRead, cacheWriteTokens: fields.cacheWrite },
    outputTokens: fields.output,
    outputTokenDetails: { textTokens: undefined, reasoningTokens: undefined },
    totalTokens: undefined,
    raw: fields.raw,
  }
}

describe('usageTokens', () => {
  it('reads OpenCode\'s own report, whose input excludes the cache; cache writes count as input', () => {
    const raw = {
      prompt_tokens: 1000,
      completion_tokens: 50,
      opencode: { tokens: { input: 100, output: 50, reasoning: 20, cache_read: 870, cache_write_5m: 20, cache_write_1h: 10 } },
    }
    expect(usageTokens(usage({ input: 1000, noCache: 1000, cacheRead: 0, output: 50, raw }))).toEqual({ input: 130, cachedInput: 870, output: 50 })
  })

  it('reads DeepSeek\'s cache hits and misses', () => {
    const counts = { prompt_tokens: 1000, completion_tokens: 50, prompt_cache_hit_tokens: 900 }
    expect(usageTokens(usage({ raw: { ...counts, prompt_cache_miss_tokens: 100 } }))).toEqual({ input: 100, cachedInput: 900, output: 50 })
    expect(usageTokens(usage({ raw: counts }))).toEqual({ input: 100, cachedInput: 900, output: 50 })
  })

  it('else takes the SDK\'s fields', () => {
    expect(usageTokens(usage({ input: 1000, noCache: 300, cacheRead: 650, cacheWrite: 50, output: 7, raw: { opencode: {} } }))).toEqual({ input: 350, cachedInput: 650, output: 7 })
    expect(usageTokens(usage({ input: 1000, cacheRead: 600, output: 7 }))).toEqual({ input: 400, cachedInput: 600, output: 7 })
  })

  it.each([
    ['OpenCode', { opencode: { tokens: { input: 100, output: 50, cache_read: 900 } } }],
    ['DeepSeek', { prompt_cache_hit_tokens: 900, prompt_cache_miss_tokens: 100 }],
    ['OpenAI', { prompt_tokens_details: { cached_tokens: 900 } }],
  ])('gets the counts of a streamed %s answer: the final usage chunk, as the provider sent it', async (_name, extra) => {
    const chunks = [
      { id: '1', choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: 'stop' }] },
      { id: '1', choices: [], usage: { prompt_tokens: 1000, completion_tokens: 50, total_tokens: 1050, ...extra } },
    ]
    const body = `${chunks.map(chunk => `data: ${JSON.stringify(chunk)}\n\n`).join('')}data: [DONE]\n\n`
    const fetchImpl = (async () => new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })) as typeof fetch
    const model = createOpenAiCompatibleLanguageModel({ baseUrl: 'https://g.test/v1', model: 'm', fetch: fetchImpl })
    const reported: LanguageModelUsage[] = []
    await streamText({ model: model.modelFor(false), prompt: 'hi', onLanguageModelCallEnd: ({ usage }) => {
      reported.push(usage)
    } }).consumeStream()
    expect(reported.map(usageTokens)).toEqual([{ input: 100, cachedInput: 900, output: 50 }])
  })

  it('counts nothing for a missing report, and never below 0', () => {
    expect(usageTokens(usage({}))).toEqual({ input: 0, cachedInput: 0, output: 0 })
    expect(usageTokens(usage({ input: 10, noCache: -90, cacheRead: 100, output: Number.NaN }))).toEqual({ input: 0, cachedInput: 100, output: 0 })
  })
})

describe('recordAssistantUsage', () => {
  function record(overrides: Partial<AssistantUsageRecord> = {}) {
    recordAssistantUsage(db, {
      id: 'usage-1',
      userId: 'user-a',
      conversationId: 'gone',
      kind: 'chat',
      model: 'deepseek-v4.1-flash',
      tokens: { input: 1000, cachedInput: 1000, output: 100 },
      ...overrides,
    })
  }
  const rows = () => db.select().from(schema.assistantUsage).all()

  it('stores the tokens and their cost, and replaces the counts of the same id but not its time', () => {
    vi.useFakeTimers({ now: new Date('2026-01-01T10:00:00Z'), toFake: ['Date'] })
    const conversationId = createConversation(db, 'user-a').id
    record({ conversationId })
    const first = rows()
    expect(first).toEqual([{
      id: 'usage-1', userId: 'user-a', conversationId, kind: 'chat', model: 'deepseek-v4.1-flash',
      inputTokens: 1000, cachedInputTokens: 1000, outputTokens: 100, costMicros: 150 + 3 + 60, createdAt: new Date('2026-01-01T10:00:00Z'),
    }])

    vi.setSystemTime(new Date('2026-01-01T10:01:00Z'))
    record({ conversationId, tokens: { input: 2000, cachedInput: 1000, output: 200 } })
    expect(rows()).toEqual([{ ...first[0], inputTokens: 2000, outputTokens: 200, costMicros: 300 + 3 + 120 }])
  })

  it('stores nothing when nothing was reported', () => {
    record({ tokens: { input: 0, cachedInput: 0, output: 0 } })
    expect(rows()).toEqual([])
  })

  it('keeps counting after the conversation is deleted, also while its turn still runs', () => {
    const conversationId = createConversation(db, 'user-a').id
    record({ conversationId })
    deleteConversation(db, 'user-a', conversationId)
    expect(rows()).toMatchObject([{ conversationId: null, inputTokens: 1000 }])

    // The turn's next call, and a first call that ends after the deletion.
    record({ conversationId, tokens: { input: 5000, cachedInput: 0, output: 0 } })
    record({ conversationId, id: 'usage-2' })
    expect(rows()).toMatchObject([{ id: 'usage-1', conversationId: null, inputTokens: 5000 }, { id: 'usage-2', conversationId: null }])
  })

  it('goes with the account', () => {
    record({ conversationId: createConversation(db, 'user-a').id })
    db.delete(schema.user).where(eq(schema.user.id, 'user-a')).run()
    expect(rows()).toEqual([])
  })

  it('logs a failure instead of throwing', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => record({ userId: 'nobody' })).not.toThrow()
    expect(rows()).toEqual([])
    expect(error).toHaveBeenCalledWith(expect.stringContaining('[assistant] could not record usage'), expect.anything())
  })
})
