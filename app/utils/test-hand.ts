// The deck editor's test hand (#195): shuffle the Main Deck, deal an opening
// hand, draw on from the same shuffle. Pure, with an injectable random source.

/** A uniform integer in `[0, max)`, `max` at least 1. */
export type RandomInt = (max: number) => number

export type TurnOrder = 'first' | 'second'

/** The opening hand; going second includes the first draw. */
export const HAND_SIZE: Record<TurnOrder, number> = { first: 5, second: 6 }

export interface HandState<T> {
  hand: T[]
  /** The rest of the shuffled deck, top card first. */
  library: T[]
}

const UINT32_RANGE = 2 ** 32

/**
 * `crypto` instead of `Math.random`, whose small state can't reach every order
 * of a 60-card deck. Values past the last full multiple of `max` are redrawn:
 * a plain modulo would favour the low numbers.
 */
export function cryptoRandomInt(max: number): number {
  const limit = UINT32_RANGE - (UINT32_RANGE % max)
  const buffer = new Uint32Array(1)
  let value: number
  do {
    value = crypto.getRandomValues(buffer)[0]!
  } while (value >= limit)
  return value % max
}

/** One entry per copy. The editor keeps a removed card's row at 0 for a moment; it has no copies. */
export function expandCopies<T extends { quantity: number }>(rows: readonly T[]): T[] {
  return rows.flatMap(row => Array.from({ length: Math.max(0, row.quantity) }, () => row))
}

/** Fisher–Yates on a copy: every order is equally likely. */
export function shuffle<T>(items: readonly T[], randomInt: RandomInt = cryptoRandomInt): T[] {
  const shuffled = [...items]
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    const swapped = shuffled[i]!
    shuffled[i] = shuffled[j]!
    shuffled[j] = swapped
  }
  return shuffled
}

/** Shuffles all copies and deals `size` cards, or the whole deck when it is smaller. */
export function dealHand<T extends { quantity: number }>(rows: readonly T[], size: number, randomInt?: RandomInt): HandState<T> {
  const deck = shuffle(expandCopies(rows), randomInt)
  return { hand: deck.slice(0, size), library: deck.slice(size) }
}

/** Moves the top card of the library to the end of the hand; an empty library changes nothing. */
export function drawOne<T>(state: HandState<T>): HandState<T> {
  const [card, ...library] = state.library
  return card === undefined ? state : { hand: [...state.hand, card], library }
}
