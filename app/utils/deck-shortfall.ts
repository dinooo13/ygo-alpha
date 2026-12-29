import { cardAvailability } from '~~/shared/deck-availability'
import { DECK_SECTIONS } from '~~/shared/deck-sections'
import type { DeckSection } from '~~/shared/deck-sections'
import { MAX_WISHLIST_QUANTITY } from '~~/shared/sharing'

/**
 * What a deck row needs for the shortfall: the card, its copies here, the
 * owned total and the copies the user's other physical decks hold (#184;
 * older fixtures lack it).
 */
export interface ShortfallRow {
  catalogCardId: number
  name: string
  nameDe?: string | null
  quantity: number
  owned: number
  heldElsewhere?: number
}

/** A card the deck is short of, over Main + Extra + Side. */
export interface MissingCard {
  catalogCardId: number
  name: string
  nameDe: string | null
  /** Copies in the whole deck minus the free copies; always > 0. */
  missing: number
  wishlisted: boolean
}

/**
 * The cards a physical deck needs more free copies of than the user has
 * (#178, #184): copies are summed over all sections, the owned total and the
 * copies held by other physical decks are the card's (every row of a card
 * carries the same ones), so a copy sleeved in another physical deck counts
 * as missing (ADR 0036). In deck order, Main first; `isWishlisted` marks the
 * cards already on the wishlist. A virtual deck misses nothing.
 */
export function missingCards(
  sections: Record<DeckSection, readonly ShortfallRow[]>,
  isWishlisted: (catalogCardId: number) => boolean = () => false,
  physical = true,
): MissingCard[] {
  if (!physical) {
    return []
  }
  const byCard = new Map<number, { row: ShortfallRow, used: number }>()
  for (const section of DECK_SECTIONS) {
    for (const row of sections[section]) {
      const entry = byCard.get(row.catalogCardId)
      if (entry) {
        entry.used += row.quantity
      }
      else {
        byCard.set(row.catalogCardId, { row, used: row.quantity })
      }
    }
  }

  const missing: MissingCard[] = []
  for (const { row, used } of byCard.values()) {
    const short = cardAvailability(used, row.owned, row.heldElsewhere ?? 0).missing
    if (short > 0) {
      missing.push({
        catalogCardId: row.catalogCardId,
        name: row.name,
        nameDe: row.nameDe ?? null,
        missing: short,
        wishlisted: isWishlisted(row.catalogCardId),
      })
    }
  }
  return missing
}

/** The quantity to wish for: the shortfall, at least 1, at most the wishlist's cap. */
export function wishlistQuantity(shortfall: number): number {
  return Math.min(MAX_WISHLIST_QUANTITY, Math.max(1, shortfall))
}

/**
 * What putting a missing card on the wishlist does (#241): the wish goes up
 * to the shortfall and never down. `wished` is the quantity already there;
 * without it, a wished card counts as one copy, the least a wish can hold.
 */
export function wishedCopies(card: MissingCard, wished?: number): { from: number, to: number, toAdd: number } {
  const from = card.wishlisted ? Math.max(1, wished ?? 1) : 0
  const to = Math.max(from, wishlistQuantity(card.missing))
  return { from, to, toAdd: to - from }
}
