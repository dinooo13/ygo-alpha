import { afterEach, describe, expect, it, vi } from 'vitest'
import { cryptoRandomInt, dealHand, drawOne, expandCopies, HAND_SIZE, shuffle } from '~/utils/test-hand'

afterEach(() => {
  vi.restoreAllMocks()
})

/** A small seeded generator (mulberry32), so the distribution test never flakes. */
function seededRandomInt(seed: number) {
  let a = seed
  return (max: number) => {
    a = (a + 0x6D2B79F5) | 0
    let x = Math.imul(a ^ (a >>> 15), 1 | a)
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
    return Math.floor(((x ^ (x >>> 14)) >>> 0) / 2 ** 32 * max)
  }
}

/** Swaps every card with itself: the deck keeps its order. */
const keepOrder = (max: number) => max - 1

const rows = [
  { id: 'a', quantity: 3 },
  { id: 'b', quantity: 2 },
  { id: 'c', quantity: 4 },
]

function ids(cards: Array<{ id: string }>) {
  return cards.map(card => card.id).join('')
}

describe('expandCopies', () => {
  it('returns one entry per copy and leaves the rows alone', () => {
    const before = structuredClone(rows)
    expect(ids(expandCopies(rows))).toBe('aaabbcccc')
    expect(rows).toEqual(before)
  })

  it('skips rows without copies', () => {
    expect(ids(expandCopies([{ id: 'a', quantity: 0 }, { id: 'b', quantity: 1 }, { id: 'c', quantity: -1 }]))).toBe('b')
  })
})

describe('shuffle', () => {
  it('runs Fisher–Yates with the given random source', () => {
    const items = ['a', 'b', 'c', 'd']
    const randomInt = vi.fn(() => 0)

    expect(shuffle(items, randomInt)).toEqual(['b', 'c', 'd', 'a'])
    // Each step picks among the cards not placed yet, the card itself included.
    expect(randomInt.mock.calls).toEqual([[4], [3], [2]])
    expect(items).toEqual(['a', 'b', 'c', 'd'])
  })

  it('keeps every card with the real random source', () => {
    const deck = Array.from({ length: 60 }, (_, index) => index)
    expect(shuffle(deck).sort((a, b) => a - b)).toEqual(deck)
  })

  it('gives every order the same chance', () => {
    const randomInt = seededRandomInt(195)
    const seen: Record<string, number> = {}
    for (let run = 0; run < 6000; run++) {
      const order = shuffle(['a', 'b', 'c'], randomInt).join('')
      seen[order] = (seen[order] ?? 0) + 1
    }

    expect(Object.keys(seen).sort()).toEqual(['abc', 'acb', 'bac', 'bca', 'cab', 'cba'])
    for (const [order, times] of Object.entries(seen)) {
      expect(times, order).toBeGreaterThan(850)
      expect(times, order).toBeLessThan(1150)
    }
  })
})

describe('cryptoRandomInt', () => {
  it('redraws a value past the last full multiple instead of skewing the low numbers', () => {
    const values = [0xFFFFFFFF, 7]
    const getRandomValues = vi.spyOn(crypto, 'getRandomValues').mockImplementation((array) => {
      (array as unknown as Uint32Array)[0] = values.shift()!
      return array
    })

    expect(cryptoRandomInt(10)).toBe(7)
    expect(getRandomValues).toHaveBeenCalledTimes(2)
  })

  it('stays in range', () => {
    const drawn = new Set(Array.from({ length: 500 }, () => cryptoRandomInt(3)))
    expect([...drawn].sort()).toEqual([0, 1, 2])
    expect(cryptoRandomInt(1)).toBe(0)
  })
})

describe('dealHand', () => {
  it('deals 5 cards going first and 6 going second; the rest is the library', () => {
    expect(HAND_SIZE).toEqual({ first: 5, second: 6 })
    for (const size of [5, 6]) {
      const { hand, library } = dealHand(rows, size)
      expect(hand).toHaveLength(size)
      expect(library).toHaveLength(9 - size)
      expect([...ids([...hand, ...library])].sort().join('')).toBe('aaabbcccc')
    }
  })

  it('deals the whole deck when it is smaller than the hand', () => {
    const { hand, library } = dealHand([{ id: 'a', quantity: 3 }], 5)
    expect(ids(hand)).toBe('aaa')
    expect(library).toEqual([])
    expect(dealHand([], 5)).toEqual({ hand: [], library: [] })
  })
})

describe('drawOne', () => {
  it('takes the next card of the same shuffle to the end of the hand', () => {
    const state = dealHand(rows, 5, keepOrder)
    const next = drawOne(state)

    expect(ids(next.hand)).toBe('aaabbc')
    expect(ids(next.library)).toBe('ccc')
    expect(ids(state.hand)).toBe('aaabb')
    expect(ids(state.library)).toBe('cccc')
  })

  it('changes nothing on an empty library', () => {
    const state = dealHand([{ id: 'a', quantity: 1 }], 5)
    expect(drawOne(state)).toBe(state)
  })
})
