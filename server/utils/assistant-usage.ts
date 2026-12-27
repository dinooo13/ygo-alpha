// What the assistant's model calls used (#203): one `assistant_usage` row per
// chat turn, summed over its model calls, and one per title call. The budget
// (assistant-budget.ts) adds up the rows' cost.

import type { LanguageModelUsage } from 'ai'
import type { useDb } from '../db'
import { assistantUsage } from '../db/schema'
import { costMicros, getAssistantPrice } from './assistant-pricing'
import type { AssistantTokens } from './assistant-pricing'

type Db = ReturnType<typeof useDb>

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/** A token count as a whole number ≥ 0; anything else is 0. */
function tokenCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0
}

/**
 * A model call's tokens, with cached input apart from the rest. Read from
 * the provider's own report where it has one (`usage.raw`): OpenCode's
 * `opencode.tokens`, whose `input` excludes the cache, or DeepSeek's
 * `prompt_cache_hit_tokens`; else from the SDK's fields, which know
 * `prompt_tokens_details.cached_tokens`. Cache writes count as input.
 */
export function usageTokens(usage: LanguageModelUsage): AssistantTokens {
  const raw = usage.raw
  const opencode = isRecord(raw?.opencode) ? raw.opencode.tokens : undefined
  if (isRecord(opencode) && typeof opencode.input === 'number' && typeof opencode.output === 'number') {
    return {
      input: tokenCount(opencode.input) + tokenCount(opencode.cache_write_5m) + tokenCount(opencode.cache_write_1h),
      cachedInput: tokenCount(opencode.cache_read),
      output: tokenCount(opencode.output),
    }
  }
  if (typeof raw?.prompt_cache_hit_tokens === 'number') {
    const cachedInput = tokenCount(raw.prompt_cache_hit_tokens)
    return {
      input: tokenCount(raw.prompt_cache_miss_tokens ?? tokenCount(raw.prompt_tokens) - cachedInput),
      cachedInput,
      output: tokenCount(raw.completion_tokens),
    }
  }
  const details = usage.inputTokenDetails
  const cachedInput = tokenCount(details.cacheReadTokens)
  return {
    // `noCacheTokens` leaves out cache writes; `inputTokens` includes them.
    input: details.noCacheTokens === undefined
      ? tokenCount(tokenCount(usage.inputTokens) - cachedInput)
      : tokenCount(details.noCacheTokens) + tokenCount(details.cacheWriteTokens),
    cachedInput,
    output: tokenCount(usage.outputTokens),
  }
}

export function addTokens(a: AssistantTokens, b: AssistantTokens): AssistantTokens {
  return { input: a.input + b.input, cachedInput: a.cachedInput + b.cachedInput, output: a.output + b.output }
}

export interface AssistantUsageRecord {
  /** One per turn or title call; recording the same id again replaces its counts. */
  id: string
  userId: string
  conversationId: string
  kind: 'chat' | 'title'
  model: string
  tokens: AssistantTokens
}

function isForeignKeyError(error: unknown): boolean {
  const code = (value: unknown) => isRecord(value) ? value.code : undefined
  return [error, isRecord(error) ? error.cause : undefined].some(value => code(value) === 'SQLITE_CONSTRAINT_FOREIGNKEY')
}

/**
 * Stores a turn's or title call's tokens and their cost. Never throws: a
 * failure is logged, and the turn goes on. Nothing reported = no row. A
 * conversation deleted meanwhile still counts, without its id.
 */
export function recordAssistantUsage(db: Db, record: AssistantUsageRecord): void {
  const { tokens } = record
  if (tokens.input + tokens.cachedInput + tokens.output === 0) {
    return
  }
  try {
    const counts = {
      inputTokens: tokens.input,
      cachedInputTokens: tokens.cachedInput,
      outputTokens: tokens.output,
      costMicros: costMicros(tokens, getAssistantPrice(record.model)),
    }
    const store = (conversationId: string | null) => db
      .insert(assistantUsage)
      .values({
        id: record.id,
        userId: record.userId,
        conversationId,
        kind: record.kind,
        model: record.model,
        ...counts,
        createdAt: new Date(),
      })
      .onConflictDoUpdate({ target: assistantUsage.id, set: counts })
      .run()
    try {
      store(record.conversationId)
    }
    catch (error) {
      if (!isForeignKeyError(error)) {
        throw error
      }
      store(null)
    }
  }
  catch (error) {
    console.error('[assistant] could not record usage:', error)
  }
}
