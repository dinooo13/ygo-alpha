import { and, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm'
import { COMMON_RARITIES, type CardPrice, type CopiesValue } from '../../shared/card-price'
import type { useDb } from '../db'
import { cardmarketCandidate, cardmarketPrice, cardPriceUpdate, ownedCard } from '../db/schema'
import { parseTimeOfDay } from './daily-update'

type Db = ReturnType<typeof useDb>

/** NUXT_CARD_PRICES_TIME as set. Nitro turns an env value that looks like a number ("4") into one. */
export function cardPricesSetting(): string {
  return String(useRuntimeConfig().cardPricesTime ?? '')
}

/**
 * The day the shown prices are from, or `null` when there are none to show:
 * never downloaded, or switched off. The setting is both the time of the
 * update and the switch: without a valid one no price leaves the server, even
 * with prices in the database (ADR 0043).
 */
export function shownPriceDate(db: Db, setting = cardPricesSetting()): string | null {
  if (!parseTimeOfDay(setting)) {
    return null
  }
  return db.select({ date: cardPriceUpdate.priceDate }).from(cardPriceUpdate)
    .where(eq(cardPriceUpdate.status, 'success'))
    .orderBy(desc(cardPriceUpdate.id)).limit(1).get()?.date ?? null
}

/**
 * The price of each of a user's stacks that has one, by `owned_card.id`; with
 * `ids` only of those. A stack without a set code has none. With a rarity its
 * own products count, else the ones for a rarity the catalog doesn't list;
 * without one, all products of its set code.
 */
function stackPrices(db: Db, userId: string, ids?: string[]) {
  const rarity = sql`CASE WHEN ${inArray(ownedCard.rarity, COMMON_RARITIES)} THEN 'c' ELSE ${ownedCard.rarity} END`
  const candidate = cardmarketCandidate
  const listed = sql`EXISTS (
    SELECT 1 FROM ${candidate} AS listed
    WHERE listed.card_id = ${ownedCard.catalogCardId} AND listed.set_code = ${ownedCard.setCode} AND listed.rarity = ${rarity}
  )`
  return db
    .select({
      id: ownedCard.id,
      cents: sql<number>`min(${cardmarketPrice.trendCents})`,
      products: sql<number>`count(DISTINCT ${candidate.productId})`,
    })
    .from(ownedCard)
    .innerJoin(candidate, and(
      eq(candidate.cardId, ownedCard.catalogCardId),
      eq(candidate.setCode, ownedCard.setCode),
      sql`(${ownedCard.rarity} IS NULL OR ${candidate.rarity} = CASE WHEN ${listed} THEN ${rarity} ELSE '' END)`,
    ))
    .leftJoin(cardmarketPrice, eq(cardmarketPrice.productId, candidate.productId))
    .where(and(eq(ownedCard.userId, userId), isNotNull(ownedCard.setCode), ids && inArray(ownedCard.id, ids)))
    .groupBy(ownedCard.id)
    .having(sql`min(${cardmarketPrice.trendCents}) IS NOT NULL`)
    .all()
}

/** The prices of these stacks, by `owned_card.id`; a stack without a price is missing. */
export function loadStackPrices(db: Db, userId: string, ids: string[]): Map<string, CardPrice> {
  return new Map(stackPrices(db, userId, ids).map(({ id, cents, products }) => [id, { cents, from: products > 1 }]))
}

export interface InventoryValue {
  all: CopiesValue
  /** By collection id; `null` = the copies in no collection. */
  byCollection: Map<string | null, CopiesValue>
}

/** What a user's inventory and each collection with copies in it are worth, counting every copy. */
export function loadInventoryValue(db: Db, userId: string): InventoryValue {
  const prices = new Map(stackPrices(db, userId).map(({ id, ...price }) => [id, price]))
  const none = (): CopiesValue => ({ cents: 0, from: false, unpriced: 0 })
  const all = none()
  const byCollection = new Map<string | null, CopiesValue>()
  const stacks = db
    .select({ id: ownedCard.id, collectionId: ownedCard.collectionId, quantity: ownedCard.quantity })
    .from(ownedCard)
    .where(eq(ownedCard.userId, userId))
    .all()
  for (const { id, collectionId, quantity } of stacks) {
    const inCollection = byCollection.get(collectionId) ?? none()
    byCollection.set(collectionId, inCollection)
    const price = prices.get(id)
    for (const value of [all, inCollection]) {
      if (price) {
        value.cents += price.cents * quantity
        value.from ||= price.products > 1
      }
      else {
        value.unpriced += quantity
      }
    }
  }
  return { all, byCollection }
}
