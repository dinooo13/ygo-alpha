import { and, asc, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm'
import type { CardPrice } from '../../shared/card-price'
import { DASHBOARD_CARDS, DASHBOARD_DECKS } from '../../shared/dashboard'
import type { DashboardMissingCard, DashboardResponse, DashboardTopCard, DashboardTournament } from '../../shared/dashboard'
import { cardAvailability } from '../../shared/deck-availability'
import { evaluateDeck } from '../../shared/rule-formats'
import type { DeckCardEntry } from '../../shared/rule-formats'
import type { useDb } from '../db'
import { catalogCard, deck, deckCard, ownedCard, tournamentParticipant, wishlistItem } from '../db/schema'
import { ownedImageUrlSql, primaryImageUrlSql } from './card-image-sql'
import { cardPricesSetting, loadInventoryValue, loadLowestCardPrices, loadStackPrices, shownPriceDate } from './card-prices'
import { cardNameDeSql } from './card-translation-sql'
import { loadCardDataForValidation } from './deck-validation'
import { listDecks } from './decks'
import { ownedQuantitiesByCard } from './inventory'
import { ruleFormatsById } from './rule-formats'
import { listTournaments } from './tournaments'

type Db = ReturnType<typeof useDb>

/** The dashboard of one user (ADR 0050). Only they see it: it has prices (ADR 0043). */
export function loadDashboard(db: Db, userId: string, priceSetting = cardPricesSetting()): DashboardResponse {
  const priceDate = shownPriceDate(db, priceSetting)
  // Worked out once, for the value and for the most expensive cards.
  const prices = priceDate === null ? null : loadStackPrices(db, userId)
  const { summary, missing } = summarizeDecks(db, userId)

  return {
    priceDate,
    inventory: {
      count: db.select({ copies: sql<number>`coalesce(sum(${ownedCard.quantity}), 0)` })
        .from(ownedCard).where(eq(ownedCard.userId, userId)).get()?.copies ?? 0,
      value: prices && loadInventoryValue(db, userId, prices).all,
    },
    decks: {
      ...summary,
      recent: listDecks(db, userId, { sort: 'updated', pageSize: DASHBOARD_DECKS }).items.map(item => ({
        id: item.id,
        name: item.name,
        formatId: item.formatId,
        formatName: item.formatName,
        legal: item.legal,
        physical: item.physical,
        cardCount: item.cardCount,
        complete: item.complete,
        missingCount: item.missingCount,
        inOtherDecksCount: item.inOtherDecksCount,
      })),
    },
    missing: {
      copies: missing.reduce((sum, card) => sum + card.missing, 0),
      cards: missing.length,
      items: loadMissingCards(db, userId, missing.slice(0, DASHBOARD_CARDS), priceDate !== null),
    },
    topCards: prices ? loadTopCards(db, userId, prices) : [],
    tournaments: loadTournaments(db, userId),
  }
}

type Shortage = Pick<DashboardMissingCard, 'catalogCardId' | 'missing' | 'decks'>

/**
 * All of a user's decks in numbers, and the cards their physical decks lack.
 *
 * A deck is incomplete by the deck page's own rule: copies in other physical
 * decks aren't free (ADR 0036). Over several decks those shortfalls overlap: of
 * 3 owned copies that two decks play 3 times each, both decks miss 3, but 3
 * more copies serve both. So a card's shortage is what all physical decks need
 * together minus what is owned. It is never less than what one of the decks
 * misses, and the same where only one deck plays the card.
 */
function summarizeDecks(db: Db, userId: string) {
  const decks = db
    .select({ id: deck.id, name: deck.name, physical: deck.physical, formatId: deck.formatId })
    .from(deck)
    .where(eq(deck.userId, userId))
    .orderBy(desc(deck.updatedAt), asc(deck.name))
    .all()
  const cardRows = db
    .select({ deckId: deckCard.deckId, catalogCardId: deckCard.catalogCardId, section: deckCard.section, quantity: deckCard.quantity })
    .from(deckCard)
    .innerJoin(deck, eq(deck.id, deckCard.deckId))
    .where(eq(deck.userId, userId))
    .orderBy(asc(deckCard.createdAt), asc(deckCard.catalogCardId))
    .all()
  const cardsByDeck = new Map<string, DeckCardEntry[]>()
  for (const { deckId, ...entry } of cardRows) {
    const cards = cardsByDeck.get(deckId) ?? []
    cards.push(entry)
    cardsByDeck.set(deckId, cards)
  }

  const formats = ruleFormatsById(db, userId, [...new Set(decks.flatMap(({ formatId }) => formatId ?? []))])
  const withFormat = decks.filter(({ formatId }) => formatId && formats.has(formatId))
  const cardData = loadCardDataForValidation(db, withFormat.flatMap(({ id }) => (cardsByDeck.get(id) ?? []).map(card => card.catalogCardId)))
  const legal = withFormat.filter(({ id, formatId }) => evaluateDeck(formats.get(formatId!)!.rules, cardsByDeck.get(id) ?? [], cardData).legal)

  // Copies per card in each physical deck, and in all of them.
  const physical = decks.filter(row => row.physical && cardsByDeck.has(row.id)).map((row) => {
    const used = new Map<number, number>()
    for (const { catalogCardId, quantity } of cardsByDeck.get(row.id)!) {
      used.set(catalogCardId, (used.get(catalogCardId) ?? 0) + quantity)
    }
    return { name: row.name, used }
  })
  const needed = new Map<number, { copies: number, decks: string[] }>()
  for (const { name, used } of physical) {
    for (const [catalogCardId, copies] of used) {
      const card = needed.get(catalogCardId) ?? { copies: 0, decks: [] }
      card.copies += copies
      card.decks.push(name)
      needed.set(catalogCardId, card)
    }
  }
  const owned = ownedQuantitiesByCard(db, userId, [...needed.keys()])
  const shortOf = (catalogCardId: number, copies: number) => cardAvailability(
    copies,
    owned.get(catalogCardId) ?? 0,
    needed.get(catalogCardId)!.copies - copies,
  ).missing

  // The last updated deck's cards first, as `needed` was filled in that order.
  const missing: Shortage[] = [...needed]
    .map(([catalogCardId, { copies, decks }]) => ({ catalogCardId, decks, missing: shortOf(catalogCardId, copies) }))
    .filter(card => card.missing > 0)

  return {
    summary: {
      total: decks.length,
      withFormat: withFormat.length,
      legal: legal.length,
      physical: physical.length,
      incomplete: physical.filter(({ used }) => [...used].some(([catalogCardId, copies]) => shortOf(catalogCardId, copies) > 0)).length,
    },
    missing,
  }
}

function loadMissingCards(db: Db, userId: string, shortages: Shortage[], withPrices: boolean): DashboardMissingCard[] {
  const ids = shortages.map(({ catalogCardId }) => catalogCardId)
  if (ids.length === 0) {
    return []
  }
  const cards = new Map(db
    .select({
      id: catalogCard.id,
      name: catalogCard.name,
      nameDe: cardNameDeSql(),
      imageSmall: primaryImageUrlSql('imageUrlSmall'),
      imageDe: primaryImageUrlSql('imageDe'),
    })
    .from(catalogCard)
    .where(inArray(catalogCard.id, ids))
    .all()
    .map(({ id, ...card }) => [id, card]))
  const wishlisted = new Set(db
    .select({ id: wishlistItem.catalogCardId })
    .from(wishlistItem)
    .where(and(eq(wishlistItem.userId, userId), inArray(wishlistItem.catalogCardId, ids)))
    .all()
    .map(({ id }) => id))
  const prices = withPrices ? loadLowestCardPrices(db, ids) : new Map<number, CardPrice>()

  return shortages.map(shortage => ({
    ...shortage,
    ...cards.get(shortage.catalogCardId)!,
    price: prices.get(shortage.catalogCardId) ?? null,
    wishlisted: wishlisted.has(shortage.catalogCardId),
  }))
}

/**
 * The most expensive printings among the stacks with a price. Stacks of one
 * printing that look and cost the same, for example in two collections, are
 * one entry.
 */
function loadTopCards(db: Db, userId: string, prices: Map<string, CardPrice>): DashboardTopCard[] {
  if (prices.size === 0) {
    return []
  }
  const stacks = db
    .select({
      id: ownedCard.id,
      catalogCardId: ownedCard.catalogCardId,
      setCode: ownedCard.setCode,
      rarity: ownedCard.rarity,
      artworkId: ownedCard.artworkId,
    })
    .from(ownedCard)
    .where(and(eq(ownedCard.userId, userId), isNotNull(ownedCard.setCode)))
    .orderBy(asc(ownedCard.catalogCardId), asc(ownedCard.setCode), asc(ownedCard.rarity), asc(ownedCard.id))
    .all()
    .flatMap(({ id, ...printing }) => {
      const price = prices.get(id)
      return price ? [{ id, price, key: JSON.stringify([printing, price]) }] : []
    })
    .sort((a, b) => b.price.cents - a.price.cents)

  const top = new Map<string, typeof stacks[number]>()
  for (const stack of stacks) {
    if (top.size === DASHBOARD_CARDS) {
      break
    }
    if (!top.has(stack.key)) {
      top.set(stack.key, stack)
    }
  }

  const cards = new Map(db
    .select({
      id: ownedCard.id,
      catalogCardId: ownedCard.catalogCardId,
      name: catalogCard.name,
      nameDe: cardNameDeSql(),
      imageSmall: ownedImageUrlSql('imageUrlSmall'),
      imageDe: ownedImageUrlSql('imageDe'),
      setCode: sql<string>`${ownedCard.setCode}`,
      rarity: ownedCard.rarity,
    })
    .from(ownedCard)
    .innerJoin(catalogCard, eq(catalogCard.id, ownedCard.catalogCardId))
    .where(inArray(ownedCard.id, [...top.values()].map(({ id }) => id)))
    .all()
    .map(({ id, ...card }) => [id, card]))
  return [...top.values()].map(({ id, price }) => ({ ...cards.get(id)!, price }))
}

/** The tournament list's first entry is the newest one that isn't finished, if there is any. */
function loadTournaments(db: Db, userId: string): DashboardResponse['tournaments'] {
  const { items: [first], total } = listTournaments(db, userId, { pageSize: 1 })
  if (!first || first.status === 'finished') {
    return { total, current: null }
  }
  const participant = db
    .select({ deck: tournamentParticipant.deckSnapshot })
    .from(tournamentParticipant)
    .where(and(eq(tournamentParticipant.tournamentId, first.id), eq(tournamentParticipant.userId, userId)))
    .get()
  const current: DashboardTournament = {
    id: first.id,
    name: first.name,
    status: first.status,
    round: first.roundCount,
    plannedRounds: first.plannedRounds,
    deckName: participant?.deck?.name ?? null,
  }
  return { total, current }
}
