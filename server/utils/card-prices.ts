import { and, asc, desc, eq, inArray, isNotNull, sql, type SQL, type SQLWrapper } from 'drizzle-orm'
import { createError } from 'h3'
import { COMMON_RARITIES, type CardPrice, type CardProduct, type CopiesValue } from '../../shared/card-price'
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
 * The rows of `cardmarket_candidate` that count for a printing, given as
 * columns or as values. With a rarity its own products count, else the ones for
 * a rarity the catalog doesn't list; without one, all products of its set code.
 */
function fittingCandidates(cardId: SQLWrapper | number, setCode: SQLWrapper | string, rarity: SQLWrapper | string | null): SQL {
  const candidate = cardmarketCandidate
  const key = sql`CASE WHEN ${rarity} IN ${COMMON_RARITIES} THEN 'c' ELSE ${rarity} END`
  const listed = sql`EXISTS (
    SELECT 1 FROM ${candidate} AS listed
    WHERE listed.card_id = ${cardId} AND listed.set_code = ${setCode} AND listed.rarity = ${key}
  )`
  return and(
    eq(candidate.cardId, cardId),
    eq(candidate.setCode, setCode),
    sql`(${rarity} IS NULL OR ${candidate.rarity} = CASE WHEN ${listed} THEN ${key} ELSE '' END)`,
  )!
}

const { productId: candidateId } = cardmarketCandidate
/** Of the products that fit a stack: the price of the picked one, and the lowest. */
const pickedCentsSql = sql<number | null>`max(CASE WHEN ${candidateId} = ${ownedCard.productId} THEN ${cardmarketPrice.trendCents} END)`
const lowestCentsSql = sql<number>`min(${cardmarketPrice.trendCents})`

/**
 * The cents of `loadStackPrices` for the `owned_card` row of the outer query,
 * NULL without a price: to sort and filter by the price that is shown.
 */
export function stackCentsSql(): SQL<number | null> {
  return sql<number | null>`(
    SELECT coalesce(${pickedCentsSql}, ${lowestCentsSql}) FROM ${cardmarketCandidate}
    LEFT JOIN ${cardmarketPrice} ON ${cardmarketPrice.productId} = ${candidateId}
    WHERE ${fittingCandidates(ownedCard.catalogCardId, ownedCard.setCode, ownedCard.rarity)}
  )`
}

/**
 * The price of each of a user's stacks that has one, by `owned_card.id`; with
 * `ids` only of those. A stack without a set code has none. A picked product
 * (ADR 0044) gives its own price while it fits the stack and has one. Else the
 * price is the lowest of the products that fit, and never an exact one for a
 * stack with a pick: the user said it is another product.
 */
export function loadStackPrices(db: Db, userId: string, ids?: string[]): Map<string, CardPrice> {
  const rows = db
    .select({
      id: ownedCard.id,
      picked: ownedCard.productId,
      pickedCents: pickedCentsSql,
      lowestCents: lowestCentsSql,
      products: sql<number>`count(DISTINCT ${candidateId})`,
    })
    .from(ownedCard)
    .innerJoin(cardmarketCandidate, fittingCandidates(ownedCard.catalogCardId, ownedCard.setCode, ownedCard.rarity))
    .leftJoin(cardmarketPrice, eq(cardmarketPrice.productId, candidateId))
    .where(and(eq(ownedCard.userId, userId), isNotNull(ownedCard.setCode), ids && inArray(ownedCard.id, ids)))
    .groupBy(ownedCard.id)
    .having(sql`${lowestCentsSql} IS NOT NULL`)
    .all()
  return new Map(rows.map(({ id, picked, pickedCents, lowestCents, products }) => [id, pickedCents !== null
    ? { cents: pickedCents, from: false }
    : { cents: lowestCents, from: products > 1 || picked !== null }]))
}

/**
 * What one copy of a card costs at least, whatever the printing: the lowest
 * trend price of all its products, for cards the user doesn't own (#240,
 * ADR 0050). Cards without a price are left out.
 */
export function loadLowestCardPrices(db: Db, cardIds: number[]): Map<number, CardPrice> {
  const { cardId, productId } = cardmarketCandidate
  const rows = db
    .select({
      cardId,
      cents: sql<number>`min(${cardmarketPrice.trendCents})`,
      products: sql<number>`count(DISTINCT ${productId})`,
    })
    .from(cardmarketCandidate)
    .leftJoin(cardmarketPrice, eq(cardmarketPrice.productId, productId))
    .where(inArray(cardId, cardIds))
    .groupBy(cardId)
    .having(sql`min(${cardmarketPrice.trendCents}) IS NOT NULL`)
    .all()
  return new Map(rows.map(({ cardId, cents, products }) => [cardId, { cents, from: products > 1 }]))
}

export interface CardPrinting {
  catalogCardId: number
  setCode: string | null
  rarity: string | null
}

/** The products the copies of a printing may be, the cheapest first, ones without a price last. */
export function productsOfPrinting(db: Db, { catalogCardId, setCode, rarity }: CardPrinting): CardProduct[] {
  if (setCode === null) {
    return []
  }
  const { productId: id, addedOn, anniversary } = cardmarketCandidate
  const cents = cardmarketPrice.trendCents
  return db
    .selectDistinct({ id, cents, addedOn, anniversary })
    .from(cardmarketCandidate)
    .leftJoin(cardmarketPrice, eq(cardmarketPrice.productId, id))
    .where(fittingCandidates(catalogCardId, setCode, rarity))
    .orderBy(sql`${cents} IS NULL`, asc(cents), asc(id))
    .all()
}

/**
 * A user's stacks with their price and picked product (ADR 0044), and the day
 * of the prices. With `products` also the ones to pick from, for a stack whose
 * price is a range or that has a pick. While prices are off, none of it.
 */
export function withPrices<T extends CardPrinting & { id: string }>(
  db: Db,
  userId: string,
  stacks: T[],
  options: { products: boolean, setting?: string },
) {
  const priceDate = shownPriceDate(db, options.setting)
  if (priceDate === null) {
    return { priceDate, items: stacks.map(stack => ({ ...stack, price: null })) }
  }
  const ids = stacks.map(({ id }) => id)
  const prices = loadStackPrices(db, userId, ids)
  const picks = new Map(db.select({ id: ownedCard.id, productId: ownedCard.productId }).from(ownedCard)
    .where(and(eq(ownedCard.userId, userId), inArray(ownedCard.id, ids), isNotNull(ownedCard.productId)))
    .all().map(({ id, productId }) => [id, productId]))
  return {
    priceDate,
    items: stacks.map((stack) => {
      const price = prices.get(stack.id) ?? null
      const productId = picks.get(stack.id) ?? null
      const products = options.products && (price?.from || productId !== null) ? productsOfPrinting(db, stack) : []
      return { ...stack, price, productId, products }
    }),
  }
}

/**
 * Refuses to pick or undo a product while prices are off: nothing about
 * products leaves the server then, not even which ones it knows.
 */
export function assertProductsShown(db: Db, setting?: string) {
  if (shownPriceDate(db, setting) === null) {
    productNotFound()
  }
}

/** A picked product must be one the copies may be. */
export function assertProductFits(db: Db, printing: CardPrinting, productId: number) {
  if (!productFits(db, printing, productId)) {
    productNotFound()
  }
}

export function productFits(db: Db, printing: CardPrinting, productId: number): boolean {
  return productsOfPrinting(db, printing).some(({ id }) => id === productId)
}

function productNotFound(): never {
  throw createError({
    statusCode: 400,
    statusMessage: 'product_id is not a product of this printing',
    data: { code: 'product_not_found' },
  })
}

export interface InventoryValue {
  all: CopiesValue
  /** By collection id; `null` = the copies in no collection. */
  byCollection: Map<string | null, CopiesValue>
}

/** What a user's inventory and each collection with copies in it are worth, counting every copy. */
export function loadInventoryValue(db: Db, userId: string, prices = loadStackPrices(db, userId)): InventoryValue {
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
        value.from ||= price.from
      }
      else {
        value.unpriced += quantity
      }
    }
  }
  return { all, byCollection }
}
