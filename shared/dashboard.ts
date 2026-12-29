import type { CardPrice, CopiesValue } from './card-price'
import type { TournamentStatus } from './tournaments'

// What the dashboard shows (#240, ADR 0050): `GET /api/dashboard`.

/** The cards the lists show at most. */
export const DASHBOARD_CARDS = 5
/** The recently updated decks shown. */
export const DASHBOARD_DECKS = 3

/** A deck row: the fields of the deck list's item (`/api/decks`) that it needs, with the same numbers. */
export interface DashboardDeck {
  id: string
  name: string
  formatId: string | null
  formatName: string | null
  /** null = no format, so no statement. */
  legal: boolean | null
  physical: boolean
  cardCount: number
  /** Every copy is owned and free; never for an empty or a virtual deck. */
  complete: boolean
  /** Copies not owned at all. */
  missingCount: number
  /** Copies owned, but held by other physical decks. */
  inOtherDecksCount: number
}

interface DashboardCard {
  catalogCardId: number
  name: string
  nameDe: string | null
  imageSmall: string | null
  imageDe: string | null
  /** What one copy costs (ADR 0043); null = no price, or prices are off. */
  price: CardPrice | null
}

/** A card the physical decks together need more copies of than the user owns. */
export interface DashboardMissingCard extends DashboardCard {
  /** Copies short over all physical decks: each one counts once, however many decks wait for it. */
  missing: number
  /** The names of the physical decks that play it, the last updated first. */
  decks: string[]
  wishlisted: boolean
}

/** One of the most expensive printings the user owns. */
export interface DashboardTopCard extends DashboardCard {
  setCode: string
  rarity: string | null
  price: CardPrice
}

export interface DashboardTournament {
  id: string
  name: string
  status: Exclude<TournamentStatus, 'finished'>
  /** Rounds paired so far. */
  round: number
  plannedRounds: number | null
  /** The deck the user registered; null = none, or not playing. */
  deckName: string | null
}

export interface DashboardResponse {
  /** The day of the prices (`YYYY-MM-DD`); null while prices are off. */
  priceDate: string | null
  inventory: {
    /** Copies in stock. */
    count: number
    /** null while prices are off. */
    value: CopiesValue | null
  }
  decks: {
    total: number
    /** Decks with a format, and those of them that are legal in it. */
    withFormat: number
    legal: number
    /** Physical decks with cards in them, and those of them that lack a copy. */
    physical: number
    incomplete: number
    recent: DashboardDeck[]
  }
  missing: {
    /** Over all cards, also the ones not in `items`. */
    copies: number
    cards: number
    items: DashboardMissingCard[]
  }
  /** Empty while prices are off. */
  topCards: DashboardTopCard[]
  tournaments: {
    total: number
    /** One that takes registrations or runs. */
    current: DashboardTournament | null
  }
}
