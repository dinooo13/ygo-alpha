import Database from 'better-sqlite3'
import { asc } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as schema from '../../server/db/schema'
import { refreshCardPrices, type PriceLimits } from '../../server/utils/card-price-refresh'
import { CARDMARKET_FILES } from '../../server/utils/cardmarket-download'

const CARDS = ['Dark Magician', 'Kuriboh', 'Mirror Force', 'Raigeki', 'Summoned Skull', 'Pot of Greed']
const LIMITS: PriceLimits = { singles: 6, sealed: 1, priced: 0.5, ofLast: 0.8 }

interface Files {
  date?: string
  /** Trend price per product, in the order of `CARDS`; the ids start at 100. */
  prices?: Array<number | null>
  extra?: Array<{ id: number, name: string, price: number }>
  /** How many products the lists have. */
  count?: number
  sealed?: number
}

function files({ date = '2026-12-28', prices = [1, 2, 3, 4, 5, 6], extra = [], count = 6, sealed = 2 }: Files = {}) {
  const createdAt = `${date}T02:41:41+0100`
  const rows = [...CARDS.slice(0, count).map((name, i) => ({ id: 100 + i, name, price: prices[i]! })), ...extra]
  const contents: Record<string, object> = {
    [CARDMARKET_FILES.singles]: {
      createdAt,
      products: rows.map(({ id, name }) => ({ idProduct: id, name, idExpansion: 1, dateAdded: '2019-01-01 00:00:00' })),
    },
    [CARDMARKET_FILES.sealed]: { createdAt, products: ['Test Set Booster', 'Other Booster'].slice(0, sealed).map((name, i) => ({ idProduct: i, name, idExpansion: i + 1 })) },
    [CARDMARKET_FILES.prices]: { createdAt, priceGuides: rows.map(({ id, price }) => ({ idProduct: id, trend: price, avg30: price })) },
  }
  return async (url: string) => Response.json(contents[url])
}

function openDb(path = ':memory:') {
  const sqlite = new Database(path)
  sqlite.pragma('foreign_keys = ON')
  return drizzle(sqlite, { schema })
}

function seedCatalog(db: ReturnType<typeof openDb>) {
  migrate(db, { migrationsFolder: './server/db/migrations' })
  const syncedAt = new Date()
  db.insert(schema.catalogSet).values({ id: 'test', name: 'Test Set' }).run()
  db.insert(schema.catalogCard).values(CARDS.map((name, i) => ({ id: i + 1, name, type: 'Effect Monster', desc: name, syncedAt }))).run()
  db.insert(schema.catalogPrinting).values(CARDS.map((_, i) => ({
    id: `${i + 1}|TEST-EN00${i + 1}|c`,
    cardId: i + 1,
    setId: 'test',
    setCode: `TEST-EN00${i + 1}`,
    rarityKey: 'c',
  }))).run()
}

describe('refreshCardPrices', () => {
  let db: ReturnType<typeof openDb>
  beforeEach(() => {
    db = openDb()
    seedCatalog(db)
  })

  const refresh = (given?: Files) => refreshCardPrices(db, { fetchFile: files(given), limits: LIMITS })
  const prices = () => Object.fromEntries(db.select().from(schema.cardmarketPrice)
    .orderBy(asc(schema.cardmarketPrice.productId)).all().map(row => [row.productId, row.trendCents]))
  const candidates = () => db.select().from(schema.cardmarketCandidate)
    .orderBy(asc(schema.cardmarketCandidate.cardId), asc(schema.cardmarketCandidate.productId)).all()
  const runs = () => db.select().from(schema.cardPriceUpdate).orderBy(asc(schema.cardPriceUpdate.id)).all()

  it('stores the products of our printings and their trend prices in cents', async () => {
    expect(await refresh()).toEqual({ priceDate: '2026-12-28', prices: 6, setCodes: 6 })
    expect(prices()).toEqual({ 100: 100, 101: 200, 102: 300, 103: 400, 104: 500, 105: 600 })
    expect(candidates()[0]).toEqual({ cardId: 1, setCode: 'TEST-EN001', rarity: 'c', productId: 100, addedOn: '2019-01-01', anniversary: false })
    expect(runs()).toMatchObject([{ status: 'success', priceDate: '2026-12-28', singleCount: 6, pricedCount: 6, sealedCount: 2, error: null }])
  })

  it('follows new prices, products that lost theirs and new products', async () => {
    await refresh()
    await refresh({ date: '2026-12-29', prices: [1.5, null, 3, 4, 5, 6], extra: [{ id: 200, name: 'Raigeki', price: 9 }] })
    expect(prices()).toEqual({ 100: 150, 102: 300, 103: 400, 104: 500, 105: 600, 200: 900 })
    expect(candidates().filter(row => row.cardId === 4 && row.rarity === 'c').map(row => row.productId)).toEqual([103, 200])
  })

  it('fills in what tells products apart for candidates from before migration 0026', async () => {
    await refresh()
    const complete = candidates()
    db.update(schema.cardmarketCandidate).set({ addedOn: null }).run()
    await refresh()
    expect(candidates()).toEqual(complete)
  })

  it('follows a change of the catalog', async () => {
    await refresh()
    db.delete(schema.catalogPrinting).run()
    db.insert(schema.catalogPrinting).values(CARDS.map((_, i) => ({
      id: `${i + 1}|TEST-EN00${i + 1}|ur`, cardId: i + 1, setId: 'test', setCode: `TEST-EN00${i + 1}`, rarityKey: 'ur',
    }))).run()
    await refresh()
    expect(new Set(candidates().map(row => row.rarity))).toEqual(new Set(['ur']))
    expect(candidates()).toHaveLength(6)
  })

  describe('keeps the old prices', () => {
    let before: { prices: object, candidates: object }
    beforeEach(async () => {
      await refresh()
      before = { prices: prices(), candidates: candidates() }
    })

    async function expectRefused(update: Promise<unknown>, reason: string) {
      await expect(update).rejects.toThrow(reason)
      expect({ prices: prices(), candidates: candidates() }).toEqual(before)
      expect(runs()).toHaveLength(2)
      expect(runs()[1]).toMatchObject({ status: 'error', error: expect.stringContaining(reason) })
    }

    it('when the download fails', async () => {
      await expectRefused(refreshCardPrices(db, {
        limits: LIMITS,
        fetchFile: async url => url === CARDMARKET_FILES.singles ? new Response('', { status: 503 }) : files({ prices: [9, 9, 9, 9, 9, 9] })(url),
      }), 'products_singles_3.json: HTTP 503')
    })

    it('when the connection breaks in the middle of a file', async () => {
      const text = await (await files({ prices: [9, 9, 9, 9, 9, 9] })(CARDMARKET_FILES.prices)).text()
      await expectRefused(refreshCardPrices(db, {
        limits: LIMITS,
        fetchFile: async url => url === CARDMARKET_FILES.prices ? new Response(text.slice(0, text.length / 2)) : files()(url),
      }), 'price_guide_3.json: the file is incomplete')
    })

    it('when there are too few products', async () => {
      await expectRefused(refresh({ count: 5 }), 'only 5 singles, 6 last time')
    })

    // Complete JSON, but only the first part of the rows.
    it.each([
      ['singles', { count: 4 }, 'only 4 singles, 6 last time'],
      ['prices', { prices: [9, 9, 9, 9, null, null] }, 'only 4 of 6 singles have a price, 6 last time'],
      ['sealed products', { sealed: 1 }, 'only 1 sealed products, 2 last time'],
    ])('when there are fewer %s than last time', async (_, given, reason) => {
      await expectRefused(refreshCardPrices(db, { fetchFile: files(given), limits: { ...LIMITS, singles: 1 } }), reason)
    })

    it('when hardly any product has a price', async () => {
      await expectRefused(refresh({ prices: [9, 9, 0, null, null, null] }), 'only 2 of 6 singles have a price')
    })

    it('when the prices are older than the ones it has', async () => {
      await expectRefused(refresh({ date: '2026-12-27', prices: [9, 9, 9, 9, 9, 9] }), 'older than the ones from 2026-12-28')
    })
  })
})

describe('two price updates at once', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ygo-price-lock-'))
  })
  afterEach(() => rmSync(dir, { recursive: true }))

  it('refuses the second, from any connection', async () => {
    const path = join(dir, 'app.db')
    const db = openDb(path)
    seedCatalog(db)
    let finish!: () => void
    const waiting = new Promise<void>(resolve => finish = resolve)
    const first = refreshCardPrices(db, {
      limits: LIMITS,
      fetchFile: async (url) => {
        await waiting
        return files()(url)
      },
    })
    await expect(refreshCardPrices(openDb(path), { limits: LIMITS, fetchFile: files() }))
      .rejects.toMatchObject({ statusCode: 409, data: { code: 'price_update_running' } })
    finish()
    await first
    await refreshCardPrices(openDb(path), { limits: LIMITS, fetchFile: files() })
  })
})
