// What a model call costs (server/utils/assistant-pricing.ts, #203): the
// prices from NUXT_ASSISTANT_PRICES, the built-in ones, the fallback, and the
// rounding to whole micro-dollars.

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  BUILTIN_ASSISTANT_PRICES,
  BUILTIN_FALLBACK_PRICE,
  costMicros,
  parseAssistantPrices,
  resolveAssistantPrice,
} from '../../server/utils/assistant-pricing'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('parseAssistantPrices', () => {
  const PRICES = { 'my-model': { input: 1, cachedInput: 0.25, output: 2 }, '*': { input: 3, output: 4 } }

  it('reads an object (as Nitro parses the variable) and a JSON string alike; cachedInput defaults to input', () => {
    const expected = new Map([
      ['my-model', { input: 1, cachedInput: 0.25, output: 2 }],
      ['*', { input: 3, cachedInput: 3, output: 4 }],
    ])
    expect(parseAssistantPrices(PRICES)).toEqual(expected)
    expect(parseAssistantPrices(JSON.stringify(PRICES))).toEqual(expected)
  })

  it.each([undefined, null, '', '  '])('has no prices for %j, silently', (raw) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(parseAssistantPrices(raw).size).toBe(0)
    expect(warn).not.toHaveBeenCalled()
  })

  it('ignores a value that isn\'t a JSON object, and logs it once', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    for (const raw of ['{"a":', '[1]', [1], 5, true]) {
      expect(parseAssistantPrices(raw).size).toBe(0)
    }
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('ignores an invalid entry, logs it once and keeps the others; 0 is a price', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const raw = {
      'negative': { input: -1, output: 1 },
      'nan': { input: Number.NaN, output: 1 },
      'text': { input: '1', output: 1 },
      'no-output': { input: 1 },
      'bad-cached': { input: 1, cachedInput: null, output: 1 },
      'not-an-object': 3,
      'free': { input: 0, output: 0 },
    }
    expect([...parseAssistantPrices(raw).keys()]).toEqual(['free'])
    parseAssistantPrices(raw)
    expect(warn).toHaveBeenCalledTimes(6)
  })
})

describe('resolveAssistantPrice', () => {
  const own = { input: 9, cachedInput: 9, output: 9 }
  const fallback = { input: 7, cachedInput: 7, output: 7 }

  it('takes the configured price, then the built-in one, then the configured fallback', () => {
    const configured = new Map([['glm-5.3-flash', own], ['*', fallback]])
    expect(resolveAssistantPrice('glm-5.3-flash', configured)).toEqual(own)
    expect(resolveAssistantPrice('deepseek-v4.1-flash', configured)).toEqual(BUILTIN_ASSISTANT_PRICES['deepseek-v4.1-flash'])
    expect(resolveAssistantPrice('unknown', configured)).toEqual(fallback)
  })

  it('never counts an unpriced model as free', () => {
    for (const model of ['unknown', 'constructor', '']) {
      expect(resolveAssistantPrice(model, new Map())).toEqual(BUILTIN_FALLBACK_PRICE)
    }
    expect(costMicros({ input: 1, cachedInput: 0, output: 0 }, BUILTIN_FALLBACK_PRICE)).toBeGreaterThan(0)
  })
})

describe('costMicros', () => {
  it('prices input, cached input and output separately', () => {
    const million = 1_000_000
    expect(costMicros({ input: million, cachedInput: million, output: million }, BUILTIN_ASSISTANT_PRICES['deepseek-v4.1-flash']!)).toBe(150_000 + 3_000 + 600_000)
  })

  it('rounds up once per row, and only when there is a fraction', () => {
    const price = { input: 0.15, cachedInput: 0.003, output: 0.6 }
    expect(costMicros({ input: 0, cachedInput: 0, output: 0 }, price)).toBe(0)
    expect(costMicros({ input: 0, cachedInput: 1, output: 0 }, price)).toBe(1)
    // 0.15 + 0.003 + 0.6
    expect(costMicros({ input: 1, cachedInput: 1, output: 1 }, price)).toBe(1)
    // Exactly 3 micro-dollars: 20 × 0.15.
    expect(costMicros({ input: 20, cachedInput: 0, output: 0 }, price)).toBe(3)
  })

  it('stays exact where floating point would not (0.1 + 0.2)', () => {
    expect(costMicros({ input: 10, cachedInput: 10, output: 0 }, { input: 0.1, cachedInput: 0.2, output: 0 })).toBe(3)
  })
})
