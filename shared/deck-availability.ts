/**
 * Physical and virtual decks (#184, ADR 0036).
 *
 * A physical deck holds on to its copies: a copy sleeved in one physical deck
 * is not free for another. A virtual deck ignores the inventory. Nothing is
 * stored or allocated; the holdings are summed on read, per catalog card, over
 * the user's other physical decks (main + extra + side). When the other decks
 * hold more copies than the user owns, every deck involved shows it.
 */

/** Another physical deck of the user that holds copies of a card. */
export interface DeckHolding {
  deckId: string
  name: string
  /** Its copies of the card over main, extra and side. */
  quantity: number
}

/**
 * - `ok`: enough free copies.
 * - `in_other_decks`: enough copies are owned, but some sit in other physical decks.
 * - `not_owned`: fewer copies are owned than the deck needs.
 */
export type CardAvailabilityState = 'ok' | 'in_other_decks' | 'not_owned'

export interface CardAvailability {
  /** Owned copies no other physical deck holds. */
  free: number
  /** Copies the deck needs beyond the owned ones: the shortfall of a deck before #184. */
  notOwned: number
  /** Copies the deck needs that are owned but held by other physical decks. */
  inOtherDecks: number
  /** `notOwned + inOtherDecks`: what the deck still lacks, the wishlist's quantity (#178). */
  missing: number
  state: CardAvailabilityState
}

/**
 * Availability of one card for a physical deck: it `needed` copies (over all
 * its sections), the user owns `owned`, and the other physical decks hold
 * `heldElsewhere`.
 */
export function cardAvailability(needed: number, owned: number, heldElsewhere: number): CardAvailability {
  const free = Math.max(0, owned - heldElsewhere)
  const notOwned = Math.max(0, needed - owned)
  const inOtherDecks = Math.max(0, Math.min(needed, owned) - free)
  const state: CardAvailabilityState = notOwned > 0 ? 'not_owned' : inOtherDecks > 0 ? 'in_other_decks' : 'ok'
  return { free, notOwned, inOtherDecks, missing: notOwned + inOtherDecks, state }
}
