import Database from 'better-sqlite3'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { beforeEach, describe, expect, it } from 'vitest'
import * as schema from '../../server/db/schema'
import { loadInventoryValue, loadStackPrices, shownPriceDate } from '../../server/utils/card-prices'

const ON = '05:00'
const DM = 1
const KURIBOH = 2

function createDb() {
  const sqlite = new Database(':memory:')
  sqlite.pragma('foreign_keys = ON')
  const db = drizzle(sqlite, { schema })
  migrate(db, { migrationsFolder: './server/db/migrations' })
  const now = new Date()
  db.insert(schema.user).values(['anna', 'ben'].map(id => ({ id, name: id, email: `${id}@example.com`, createdAt: now, updatedAt: now }))).run()
  db.insert(schema.collection).values(['binder', 'empty'].map(id => ({ id, userId: 'anna', name: id, createdAt: now, updatedAt: now }))).run()
  db.insert(schema.catalogCard).values([DM, KURIBOH].map(id => ({ id, name: `Card ${id}`, type: 'Effect Monster', desc: '', syncedAt: now }))).run()
  // SET-001: Ultra Rare = 10, Starlight = 11 (no price today), any other
  // rarity one of the two. SET-002: Common = one of 20, 21, 22.
  db.insert(schema.cardmarketCandidate).values([
    { cardId: DM, setCode: 'SET-001', rarity: 'ur', productId: 10 },
    { cardId: DM, setCode: 'SET-001', rarity: 'str', productId: 11 },
    { cardId: DM, setCode: 'SET-001', rarity: '', productId: 10 },
    { cardId: DM, setCode: 'SET-001', rarity: '', productId: 11 },
    ...[20, 21, 22].map(productId => ({ cardId: KURIBOH, setCode: 'SET-002', rarity: 'c', productId })),
    { cardId: KURIBOH, setCode: 'SET-003', rarity: 'c', productId: 30 },
  ]).run()
  db.insert(schema.cardmarketPrice).values([
    { productId: 10, trendCents: 250 },
    { productId: 20, trendCents: 90 },
    { productId: 21, trendCents: 78 },
    { productId: 30, trendCents: 5 },
  ]).run()
  return db
}

describe('the prices of owned copies', () => {
  let db: ReturnType<typeof createDb>
  let nextId = 0
  beforeEach(() => {
    db = createDb()
  })

  function own(stack: Partial<typeof schema.ownedCard.$inferInsert>): string {
    const id = `stack-${nextId++}`
    db.insert(schema.ownedCard).values({ id, userId: 'anna', catalogCardId: DM, createdAt: new Date(), updatedAt: new Date(), ...stack }).run()
    return id
  }
  const price = (stack: Parameters<typeof own>[0]) => {
    const id = own(stack)
    return loadStackPrices(db, 'anna', [id]).get(id)
  }

  it('is exact where one product fits the rarity', () => {
    expect(price({ setCode: 'SET-001', rarity: 'ur' })).toEqual({ cents: 250, from: false })
  })

  it('is the lowest of several', () => {
    expect(price({ catalogCardId: KURIBOH, setCode: 'SET-002', rarity: 'c' })).toEqual({ cents: 78, from: true })
  })

  it('covers all products of the set code without a rarity', () => {
    expect(price({ setCode: 'SET-001' })).toEqual({ cents: 250, from: true })
    // … and is exact where there is only one.
    expect(price({ catalogCardId: KURIBOH, setCode: 'SET-003' })).toEqual({ cents: 5, from: false })
  })

  it('takes a short print as a common', () => {
    expect(price({ catalogCardId: KURIBOH, setCode: 'SET-003', rarity: 'sp' })).toEqual({ cents: 5, from: false })
  })

  it('takes the open products for a rarity the catalog doesn\'t list, if there are any', () => {
    expect(price({ setCode: 'SET-001', rarity: 'cr' })).toEqual({ cents: 250, from: true })
    expect(price({ catalogCardId: KURIBOH, setCode: 'SET-003', rarity: 'cr' })).toBeUndefined()
  })

  it('is missing without a set code, without a product and without a price at Cardmarket', () => {
    expect(price({ rarity: 'ur' })).toBeUndefined()
    expect(price({ setCode: 'SET-999', rarity: 'ur' })).toBeUndefined()
    // Never the Ultra Rare's price instead.
    expect(price({ setCode: 'SET-001', rarity: 'str' })).toBeUndefined()
  })

  it('is only looked up for the user\'s own copies', () => {
    const id = own({ userId: 'ben', setCode: 'SET-001', rarity: 'ur' })
    expect(loadStackPrices(db, 'anna', [id]).size).toBe(0)
  })

  it('adds up per collection and for the inventory: every copy, ranges with their lowest price, the rest counted', () => {
    own({ collectionId: 'binder', setCode: 'SET-001', rarity: 'ur', quantity: 3 })
    own({ collectionId: 'binder', quantity: 2 })
    own({ catalogCardId: KURIBOH, setCode: 'SET-002', rarity: 'c', quantity: 2 })
    own({ catalogCardId: KURIBOH, setCode: 'SET-003', rarity: 'c' })
    own({ setCode: 'SET-001', rarity: 'str', quantity: 4 })
    own({ userId: 'ben', setCode: 'SET-001', rarity: 'ur', quantity: 100 })

    const value = loadInventoryValue(db, 'anna')
    expect(value.byCollection.get('binder')).toEqual({ cents: 750, from: false, unpriced: 2 })
    expect(value.byCollection.get(null)).toEqual({ cents: 2 * 78 + 5, from: true, unpriced: 4 })
    expect(value.byCollection.get('empty')).toBeUndefined()
    expect(value.all).toEqual({ cents: 750 + 2 * 78 + 5, from: true, unpriced: 6 })
  })

  it('is nothing for an empty inventory', () => {
    expect(loadInventoryValue(db, 'anna')).toEqual({ all: { cents: 0, from: false, unpriced: 0 }, byCollection: new Map() })
  })
})

describe('shownPriceDate', () => {
  it('is the day of the last update that worked', () => {
    const db = createDb()
    expect(shownPriceDate(db, ON)).toBeNull()
    db.insert(schema.cardPriceUpdate).values([
      { startedAt: new Date(), status: 'success', priceDate: '2026-12-27' },
      { startedAt: new Date(), status: 'success', priceDate: '2026-12-28' },
      { startedAt: new Date(), status: 'error', error: 'HTTP 503' },
    ]).run()
    expect(shownPriceDate(db, ON)).toBe('2026-12-28')
    db.delete(schema.cardPriceUpdate).where(eq(schema.cardPriceUpdate.priceDate, '2026-12-28')).run()
    expect(shownPriceDate(db, ON)).toBe('2026-12-27')
  })

  it.each(['', ' ', '25:00', 'on'])('hides the stored prices with the setting %j', (setting) => {
    const db = createDb()
    db.insert(schema.cardPriceUpdate).values({ startedAt: new Date(), status: 'success', priceDate: '2026-12-28' }).run()
    expect(shownPriceDate(db, setting)).toBeNull()
  })
})
