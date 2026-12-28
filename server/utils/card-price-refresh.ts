import { setImmediate } from 'node:timers/promises'
import { and, asc, desc, eq, gt, inArray, or, sql } from 'drizzle-orm'
import type { useDb } from '../db'
import { cardmarketCandidate, cardmarketPrice, cardPriceUpdate, catalogCard, catalogPrinting, catalogSet } from '../db/schema'
import { downloadCardmarket, type CardmarketData, type FetchFile } from './cardmarket-download'
import { matchCardmarketProducts, type MatchPrinting, type PriceCandidate } from './cardmarket-match'
import { chunkRows } from './catalog-sync'
import { withUpdateLock } from './update-lock'

type Db = ReturnType<typeof useDb>

/** Rows per read or write; the server answers other requests in between (ADR 0040). */
const CHUNK_SIZE = 500
const READ_CHUNK_SIZE = 2000

export interface PriceLimits {
  singles: number
  sealed: number
  /** Share of the products that have a price. */
  priced: number
  /** Share of the last download's products there have to be again. */
  ofLast: number
}

/**
 * What a download must at least hold; in December 2026 it is 88,482 singles,
 * 2,439 sealed products and a price for 97 % of the singles.
 */
export const PRICE_LIMITS: PriceLimits = { singles: 50_000, sealed: 1000, priced: 0.5, ofLast: 0.9 }

export interface CardPriceRefreshOptions {
  fetchFile?: FetchFile
  limits?: PriceLimits
}

export interface CardPriceRefreshResult {
  priceDate: string
  /** Products with a price that may be a printing of ours. */
  prices: number
  /** Set codes with at least one such product. */
  setCodes: number
}

/**
 * Downloads Cardmarket's product and price lists, finds the products of our
 * printings (cardmarket-match.ts) and stores both (ADR 0043). One download for
 * all users. A download that fails, is cut short or looks wrong throws before
 * anything is written, so the old prices stay. One update runs at a time.
 */
export async function refreshCardPrices(db: Db, options: CardPriceRefreshOptions = {}): Promise<CardPriceRefreshResult> {
  return await withUpdateLock(db, {
    suffix: '.price-lock',
    code: 'price_update_running',
    message: 'A price update is already running',
  }, () => loggedRefresh(db, options))
}

async function loggedRefresh(db: Db, options: CardPriceRefreshOptions): Promise<CardPriceRefreshResult> {
  const run = db.insert(cardPriceUpdate).values({ startedAt: new Date(), status: 'running' }).returning().get()
  const finish = (values: Partial<typeof cardPriceUpdate.$inferInsert>) =>
    db.update(cardPriceUpdate).set({ ...values, finishedAt: new Date() }).where(eq(cardPriceUpdate.id, run.id)).run()
  try {
    const data = await downloadCardmarket(options.fetchFile)
    assertPlausible(data, options.limits ?? PRICE_LIMITS, lastSuccess(db))
    const result = await matchAndStore(db, data)
    finish({ status: 'success', priceDate: data.priceDate, productCount: data.products.length })
    return result
  }
  catch (error) {
    finish({ status: 'error', error: error instanceof Error ? error.message : String(error) })
    throw error
  }
}

function lastSuccess(db: Db) {
  return db.select().from(cardPriceUpdate)
    .where(eq(cardPriceUpdate.status, 'success'))
    .orderBy(desc(cardPriceUpdate.id)).limit(1).get()
}

function assertPlausible(
  { products, sealed, trendCents, priceDate }: CardmarketData,
  limits: PriceLimits,
  last: ReturnType<typeof lastSuccess>,
) {
  const refuse = (reason: string) => {
    throw new Error(`The download looks wrong, the old prices stay: ${reason}`)
  }
  if (products.length < Math.max(limits.singles, limits.ofLast * (last?.productCount ?? 0))) {
    refuse(`only ${products.length} singles${last?.productCount ? `, ${last.productCount} last time` : ''}`)
  }
  if (sealed.length < limits.sealed) {
    refuse(`only ${sealed.length} sealed products`)
  }
  const priced = products.filter(({ id }) => trendCents.has(id)).length
  if (priced < limits.priced * products.length) {
    refuse(`only ${priced} of ${products.length} singles have a price`)
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(priceDate)) {
    refuse(`"${priceDate}" is not a date`)
  }
  if (last?.priceDate && priceDate < last.priceDate) {
    refuse(`the prices are from ${priceDate}, older than the ones from ${last.priceDate}`)
  }
}

async function matchAndStore(db: Db, data: CardmarketData): Promise<CardPriceRefreshResult> {
  const { candidates } = await matchCardmarketProducts(await loadPrintings(db), data.products, data.sealed)
  const prices = await storePrices(db, candidates, data.trendCents)
  await storeCandidates(db, candidates)
  return { priceDate: data.priceDate, prices, setCodes: new Set(candidates.map(({ setCode }) => setCode)).size }
}

async function loadPrintings(db: Db): Promise<MatchPrinting[]> {
  const printings: MatchPrinting[] = []
  for (let last = ''; ;) {
    const rows = db
      .select({
        id: catalogPrinting.id,
        cardId: catalogPrinting.cardId,
        cardName: catalogCard.name,
        setName: catalogSet.name,
        setCode: catalogPrinting.setCode,
        rarityKey: catalogPrinting.rarityKey,
      })
      .from(catalogPrinting)
      .innerJoin(catalogCard, eq(catalogPrinting.cardId, catalogCard.id))
      .innerJoin(catalogSet, eq(catalogPrinting.setId, catalogSet.id))
      .where(gt(catalogPrinting.id, last))
      .orderBy(asc(catalogPrinting.id))
      .limit(READ_CHUNK_SIZE)
      .all()
    if (rows.length === 0) {
      return printings
    }
    last = rows.at(-1)!.id
    rows.forEach(({ id: _id, ...printing }) => printings.push(printing))
    await setImmediate()
  }
}

/** Writes the prices that changed and drops the ones that are gone. Returns how many there are. */
async function storePrices(db: Db, candidates: PriceCandidate[], trendCents: Map<number, number>): Promise<number> {
  const current = new Map<number, number>()
  for (const { productId } of candidates) {
    const cents = trendCents.get(productId)
    if (cents !== undefined) {
      current.set(productId, cents)
    }
  }

  const stored = new Map<number, number>()
  for (let last = 0; ;) {
    const rows = db.select().from(cardmarketPrice)
      .where(gt(cardmarketPrice.productId, last))
      .orderBy(asc(cardmarketPrice.productId)).limit(READ_CHUNK_SIZE).all()
    if (rows.length === 0) {
      break
    }
    last = rows.at(-1)!.productId
    rows.forEach(row => stored.set(row.productId, row.trendCents))
    await setImmediate()
  }

  const changed = [...current].filter(([id, cents]) => stored.get(id) !== cents).map(([productId, cents]) => ({ productId, trendCents: cents }))
  for (const chunk of chunkRows(changed, CHUNK_SIZE)) {
    db.insert(cardmarketPrice).values(chunk).onConflictDoUpdate({
      target: cardmarketPrice.productId,
      set: { trendCents: sql`excluded.trend_cents` },
    }).run()
    await setImmediate()
  }
  for (const chunk of chunkRows([...stored.keys()].filter(id => !current.has(id)), CHUNK_SIZE)) {
    db.delete(cardmarketPrice).where(inArray(cardmarketPrice.productId, chunk)).run()
    await setImmediate()
  }
  return current.size
}

/**
 * Writes the difference to what is stored, after most updates almost nothing.
 * The rows of one card change in one transaction: a request in between sees
 * the old products or the new ones, never both.
 */
async function storeCandidates(db: Db, candidates: PriceCandidate[]) {
  type Row = typeof cardmarketCandidate.$inferInsert
  const keyOf = ({ setCode, rarity, productId }: Row) => `${setCode}|${rarity}|${productId}`
  const wanted = new Map<number, Map<string, Row>>()
  for (const { cardId, setCode, rarity, productId } of candidates) {
    const row = { cardId, setCode, rarity, productId }
    wanted.set(cardId, (wanted.get(cardId) ?? new Map<string, Row>()).set(keyOf(row), row))
  }

  const cardIds = new Set([
    ...wanted.keys(),
    ...db.selectDistinct({ cardId: cardmarketCandidate.cardId }).from(cardmarketCandidate).all().map(row => row.cardId),
  ])
  await setImmediate()
  for (const ids of chunkRows([...cardIds].sort((a, b) => a - b), 200)) {
    db.transaction((tx) => {
      const gone: Row[] = []
      const added = new Map(ids.flatMap(id => [...wanted.get(id) ?? []].map(([key, row]) => [`${id}|${key}`, row] as const)))
      for (const row of tx.select().from(cardmarketCandidate).where(inArray(cardmarketCandidate.cardId, ids)).all()) {
        if (!added.delete(`${row.cardId}|${keyOf(row)}`)) {
          gone.push(row)
        }
      }
      for (const chunk of chunkRows(gone, 100)) {
        tx.delete(cardmarketCandidate).where(or(...chunk.map(row => and(
          eq(cardmarketCandidate.cardId, row.cardId),
          eq(cardmarketCandidate.setCode, row.setCode),
          eq(cardmarketCandidate.rarity, row.rarity),
          eq(cardmarketCandidate.productId, row.productId),
        )))).run()
      }
      for (const chunk of chunkRows([...added.values()], CHUNK_SIZE)) {
        tx.insert(cardmarketCandidate).values(chunk).run()
      }
    })
    await setImmediate()
  }
}

/** One line for the log and for `sync-prices`. */
export function describeCardPriceRefresh({ priceDate, prices, setCodes }: CardPriceRefreshResult): string {
  return `${prices} prices of ${priceDate} for ${setCodes} set codes`
}
