// What a model call costs (#203): the prices per model, from
// `NUXT_ASSISTANT_PRICES` (`runtimeConfig.assistant.prices`) on top of the
// built-in ones, and the cost of a call's tokens in whole micro-dollars.
//
// Nitro parses the variable with `destr`: valid JSON arrives as an object,
// anything else as the string it was.

import { warnOnce } from './warn-once'

/** US dollars per 1M tokens. */
export interface AssistantPrice {
  input: number
  cachedInput: number
  output: number
}

export interface AssistantTokens {
  /** Input the provider didn't have cached. */
  input: number
  cachedInput: number
  /** Includes the model's reasoning. */
  output: number
}

/** The key whose price counts for every model without one of its own. */
const FALLBACK_KEY = '*'

/**
 * The default chat and title model as OpenCode Go lists them
 * (https://opencode.ai/zen/go/v1/models). DeepSeek's are the off-peak
 * prices: Go doubles them on weekdays 01:00–04:00 and 06:00–10:00 UTC, which
 * isn't modelled here.
 */
export const BUILTIN_ASSISTANT_PRICES: Record<string, AssistantPrice> = {
  'deepseek-v4.1-flash': { input: 0.15, cachedInput: 0.003, output: 0.6 },
  'glm-5.3-flash': { input: 0.15, cachedInput: 0.03, output: 0.5 },
}

/** High on purpose: a model nobody priced must not count as (nearly) free. */
export const BUILTIN_FALLBACK_PRICE: AssistantPrice = { input: 1, cachedInput: 0.1, output: 4 }

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function isPrice(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

/**
 * The configured prices by model id: `{"<model id>": {"input": 0.15,
 * "cachedInput": 0.003, "output": 0.6}, "*": {…}}`. Without `cachedInput`,
 * cached input costs as much as input. An invalid entry (or an invalid
 * value as a whole) is logged once and ignored.
 */
export function parseAssistantPrices(raw: unknown): Map<string, AssistantPrice> {
  const prices = new Map<string, AssistantPrice>()
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) {
    return prices
  }
  let value = raw
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw)
    }
    catch {
      // Not JSON: reported below.
    }
  }
  if (!isRecord(value)) {
    warnOnce('[assistant] NUXT_ASSISTANT_PRICES is not a JSON object, ignoring it')
    return prices
  }
  for (const [model, entry] of Object.entries(value)) {
    if (!isRecord(entry) || !isPrice(entry.input) || !isPrice(entry.output)
      || (entry.cachedInput !== undefined && !isPrice(entry.cachedInput))) {
      warnOnce(`[assistant] NUXT_ASSISTANT_PRICES: ignoring the invalid price of "${model}"`)
      continue
    }
    prices.set(model, { input: entry.input, cachedInput: entry.cachedInput ?? entry.input, output: entry.output })
  }
  return prices
}

/** The model's price: configured, else built in, else the fallback (configured as `*`, else built in) — never free by omission. */
export function resolveAssistantPrice(model: string, configured: Map<string, AssistantPrice>): AssistantPrice {
  return configured.get(model)
    ?? (Object.hasOwn(BUILTIN_ASSISTANT_PRICES, model) ? BUILTIN_ASSISTANT_PRICES[model] : undefined)
    ?? configured.get(FALLBACK_KEY)
    ?? BUILTIN_FALLBACK_PRICE
}

export function getAssistantPrice(model: string): AssistantPrice {
  const config = useRuntimeConfig().assistant as { prices?: unknown } | undefined
  return resolveAssistantPrice(model, parseAssistantPrices(config?.prices))
}

/**
 * The tokens' cost in micro-dollars, rounded up once. A price per 1M tokens
 * is itself a whole number of micro-dollars here, so the sum is exact.
 */
export function costMicros(tokens: AssistantTokens, price: AssistantPrice): number {
  const micros = (count: number, usdPerMillion: number) => BigInt(count) * BigInt(Math.round(usdPerMillion * 1_000_000))
  const total = micros(tokens.input, price.input) + micros(tokens.cachedInput, price.cachedInput) + micros(tokens.output, price.output)
  return Number((total + BigInt(999_999)) / BigInt(1_000_000))
}
