import Database from 'better-sqlite3'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { beforeEach, describe, expect, it } from 'vitest'
import * as schema from '../../server/db/schema'
import { loadStackPrices, stackCentsSql } from '../../server/utils/card-prices'
import { listOwnedCards, parseInventoryListQuery } from '../../server/utils/inventory'
import { buildInventorySearchWhere, inventorySearchOrderBy, loadInventorySearchFacets, parseInventorySearchQuery } from '../../server/utils/inventory-search'
import { parseEuros } from '../../shared/card-price'

// The sorts and filters of #239, on the real queries.

const [ASH, BLAZE, COMET, DUSK] = [1, 2, 3, 4]

function createDb() {
  const sqlite = new Database(':memory:')
  sqlite.pragma('foreign_keys = ON')
  const db = drizzle(sqlite, { schema })
  migrate(db, { migrationsFolder: './server/db/migrations' })
  const now = new Date()
  db.insert(schema.user).values(['anna', 'ben'].map(id => ({ id, name: id, email: `${id}@example.com`, createdAt: now, updatedAt: now }))).run()
  db.insert(schema.collection).values({ id: 'binder', userId: 'anna', name: 'binder', createdAt: now, updatedAt: now }).run()
  db.insert(schema.catalogCard).values([[ASH, 'Ash'], [BLAZE, 'Blaze'], [COMET, 'Comet'], [DUSK, 'Dusk']]
    .map(([id, name]) => ({ id: id as number, name: name as string, type: 'Effect Monster', desc: '', syncedAt: now }))).run()
  db.insert(schema.cardmarketCandidate).values([
    { cardId: ASH, setCode: 'AAA-002', rarity: 'ur', productId: 10 },
    { cardId: ASH, setCode: 'AAA-001', rarity: 'c', productId: 11 },
    // A range: 20 or 21.
    { cardId: BLAZE, setCode: 'BBB-001', rarity: 'sr', productId: 20 },
    { cardId: BLAZE, setCode: 'BBB-001', rarity: 'sr', productId: 21 },
    // Without a price today.
    { cardId: COMET, setCode: 'CCC-001', rarity: 'c', productId: 30 },
  ]).run()
  db.insert(schema.cardmarketPrice).values([
    { productId: 10, trendCents: 1000 },
    { productId: 11, trendCents: 10 },
    { productId: 20, trendCents: 300 },
    { productId: 21, trendCents: 9000 },
  ]).run()

  const own = (id: string, stack: Partial<typeof schema.ownedCard.$inferInsert>) =>
    db.insert(schema.ownedCard).values({ id, userId: 'anna', catalogCardId: ASH, createdAt: now, updatedAt: now, ...stack }).run()
  // Unit price / value: ash-ur 10.00 / 10.00, ash-c 0.10 / 0.40,
  // blaze 3.00 / 15.00, blaze-picked 90.00 / 90.00, comet and dusk none.
  own('ash-ur', { setCode: 'AAA-002', rarity: 'ur', quantity: 1 })
  own('ash-c', { setCode: 'AAA-001', rarity: 'c', quantity: 4, collectionId: 'binder', note: 'Leicht geknickt 100%' })
  own('blaze', { catalogCardId: BLAZE, setCode: 'BBB-001', rarity: 'sr', quantity: 5 })
  own('blaze-picked', { catalogCardId: BLAZE, setCode: 'BBB-001', rarity: 'sr', productId: 21, quantity: 1 })
  own('comet', { catalogCardId: COMET, setCode: 'CCC-001', rarity: 'c', quantity: 3 })
  own('dusk', { catalogCardId: DUSK, quantity: 1 })
  own('ben-dusk', { userId: 'ben', catalogCardId: DUSK, quantity: 9, rarity: 'gr', note: 'Bens' })
  return db
}

describe('inventory sorts and filters (#239)', () => {
  let db: ReturnType<typeof createDb>
  beforeEach(() => {
    db = createDb()
  })

  const list = (query: Record<string, unknown>, prices = true) =>
    listOwnedCards(db, 'anna', parseInventoryListQuery(query, prices)).items.map(item => item.id)

  /** The gallery's cards in order, as `GET /api/inventory/search` asks for them. */
  function gallery(query: Record<string, unknown>, prices = true) {
    const filters = parseInventorySearchQuery(query, prices)
    return db.select({ name: schema.catalogCard.name }).from(schema.ownedCard)
      .innerJoin(schema.catalogCard, eq(schema.ownedCard.catalogCardId, schema.catalogCard.id))
      .where(buildInventorySearchWhere('anna', filters))
      .groupBy(schema.ownedCard.catalogCardId)
      .orderBy(...inventorySearchOrderBy(filters.sort, 'en'))
      .limit(filters.pageSize).offset((filters.page - 1) * filters.pageSize)
      .all().map(row => row.name)
  }

  it('sorts by the very price that is shown', () => {
    const shown = loadStackPrices(db, 'anna')
    const sorted = db.select({ id: schema.ownedCard.id, cents: stackCentsSql() }).from(schema.ownedCard)
      .innerJoin(schema.catalogCard, eq(schema.ownedCard.catalogCardId, schema.catalogCard.id))
      .where(eq(schema.ownedCard.userId, 'anna')).all()
    expect(sorted).toHaveLength(6)
    for (const { id, cents } of sorted) {
      expect([id, cents]).toEqual([id, shown.get(id)?.cents ?? null])
    }
  })

  it('sorts the list by price and value, without a price last both ways', () => {
    expect(list({ sort: '-price' })).toEqual(['blaze-picked', 'ash-ur', 'blaze', 'ash-c', 'comet', 'dusk'])
    expect(list({ sort: 'price' })).toEqual(['ash-c', 'blaze', 'ash-ur', 'blaze-picked', 'comet', 'dusk'])
    expect(list({ sort: '-value' })).toEqual(['blaze-picked', 'blaze', 'ash-ur', 'ash-c', 'comet', 'dusk'])
    expect(list({ sort: 'value' })).toEqual(['ash-c', 'ash-ur', 'blaze', 'blaze-picked', 'comet', 'dusk'])
  })

  it('is one order across the pages', () => {
    const page = (number: number) => list({ sort: 'price', page: String(number), pageSize: '2' })
    expect([...page(1), ...page(2), ...page(3)]).toEqual(list({ sort: 'price' }))
  })

  it('sorts the list by quantity and by set code, unknown ones last', () => {
    expect(list({ sort: 'quantity' })).toEqual(['blaze', 'ash-c', 'comet', 'ash-ur', 'blaze-picked', 'dusk'])
    expect(list({ sort: 'quantity-asc' })).toEqual(['ash-ur', 'blaze-picked', 'dusk', 'comet', 'ash-c', 'blaze'])
    expect(list({ sort: 'set-code' })).toEqual(['ash-c', 'ash-ur', 'blaze', 'blaze-picked', 'comet', 'dusk'])
  })

  it('sorts the gallery by a card\'s dearest or cheapest copy and by the value of all', () => {
    expect(gallery({ sort: '-price' })).toEqual(['Blaze', 'Ash', 'Comet', 'Dusk'])
    expect(gallery({ sort: 'price' })).toEqual(['Ash', 'Blaze', 'Comet', 'Dusk'])
    expect(gallery({ sort: '-value' })).toEqual(['Blaze', 'Ash', 'Comet', 'Dusk'])
    expect(gallery({ sort: 'value' })).toEqual(['Ash', 'Blaze', 'Comet', 'Dusk'])
    expect(gallery({ sort: 'quantity-asc' })).toEqual(['Dusk', 'Comet', 'Ash', 'Blaze'])
    expect(gallery({ sort: 'set-code' })).toEqual(['Ash', 'Blaze', 'Comet', 'Dusk'])
    expect(gallery({ sort: 'price', page: '2', pageSize: '3' })).toEqual(['Dusk'])
  })

  it('filters by rarity, also the unknown one', () => {
    expect(list({ rarity: 'ur,sr', sort: 'name' })).toEqual(['ash-ur', 'blaze', 'blaze-picked'])
    expect(list({ rarity: '__unknown__' })).toEqual(['dusk'])
    expect(list({ rarity: 'c,__unknown__', sort: 'name' })).toEqual(['ash-c', 'comet', 'dusk'])
    expect(gallery({ rarity: 'c' })).toEqual(['Ash', 'Comet'])
  })

  it('counts all copies of a card for duplicates and singletons, not the ones left by other filters', () => {
    // Ash 1 + 4, Blaze 5 + 1, Comet exactly a playset, Dusk 1 (and nine of Ben's).
    expect(list({ copies: 'duplicates', sort: 'name' })).toEqual(['ash-c', 'ash-ur', 'blaze', 'blaze-picked'])
    expect(list({ copies: 'singletons' })).toEqual(['dusk'])
    expect(list({ copies: 'duplicates', rarity: 'ur' })).toEqual(['ash-ur'])
    expect(list({ copies: 'singletons', rarity: 'ur' })).toEqual([])
    expect(gallery({ copies: 'duplicates' })).toEqual(['Ash', 'Blaze'])
    expect(gallery({ copies: 'singletons' })).toEqual(['Dusk'])
    expect(list({ copies: 'some' })).toHaveLength(6)
  })

  it('filters by price, both ends included, and by no price', () => {
    expect(list({ priceMin: '3', priceMax: '10', sort: 'name' })).toEqual(['ash-ur', 'blaze'])
    expect(list({ priceMin: '3.01' })).toHaveLength(2)
    expect(list({ priceMax: '0,10' })).toEqual(['ash-c'])
    expect(list({ noPrice: '1', sort: 'name' })).toEqual(['comet', 'dusk'])
    expect(gallery({ noPrice: '1' })).toEqual(['Comet', 'Dusk'])
    expect(gallery({ priceMin: '50' })).toEqual(['Blaze'])
    expect(list({ priceMin: 'x' })).toHaveLength(6)
  })

  it('tells nothing about prices while they are off', () => {
    const plain = list({}, false)
    for (const query of [{ sort: '-price' }, { sort: 'value' }, { noPrice: '1' }, { priceMin: '5' }]) {
      expect(list(query, false)).toEqual(plain)
      expect(gallery(query, false)).toEqual(gallery({}, false))
    }
  })

  it('filters by note, and searches the notes only when asked to', () => {
    expect(list({ notes: '1' })).toEqual(['ash-c'])
    expect(list({ q: 'geknickt' })).toEqual([])
    expect(list({ q: 'geknickt', inNotes: '1' })).toEqual(['ash-c'])
    expect(gallery({ q: '100%', inNotes: '1' })).toEqual(['Ash'])
    // The name still counts, and `_` is no wildcard.
    expect(list({ q: 'dusk', inNotes: '1' })).toEqual(['dusk'])
    expect(list({ q: '_', inNotes: '1' })).toEqual([])
  })

  it('combines with the cards without a collection', () => {
    expect(list({ rarity: 'c', collectionId: '__none__' })).toEqual(['comet'])
  })

  it('in a collection, wants a copy in there that matches, and still counts the others', () => {
    // In "binder": ash-c, for 0.10 with a note. ash-ur is in no collection.
    for (const query of [{ rarity: 'ur' }, { priceMin: '5' }, { noPrice: '1' }, { q: 'x', inNotes: '1' }]) {
      expect(list({ ...query, collectionId: 'binder' })).toEqual([])
      expect(gallery({ ...query, collectionId: 'binder' })).toEqual([])
    }
    expect(gallery({ rarity: 'c', collectionId: 'binder' })).toEqual(['Ash'])
    expect(gallery({ notes: '1', collectionId: 'binder' })).toEqual(['Ash'])

    const where = buildInventorySearchWhere('anna', parseInventorySearchQuery({ collectionId: 'binder' }))
    expect(db.select({ id: schema.ownedCard.id }).from(schema.ownedCard)
      .innerJoin(schema.catalogCard, eq(schema.ownedCard.catalogCardId, schema.catalogCard.id))
      .where(where).all().map(row => row.id).sort()).toEqual(['ash-c', 'ash-ur'])
  })

  it('offers the rarities the user owns, in their usual order', () => {
    expect(loadInventorySearchFacets(db, 'anna')).toMatchObject({ rarities: ['c', 'sr', 'ur'], hasUnknownRarity: true })
    expect(loadInventorySearchFacets(db, 'ben')).toMatchObject({ rarities: ['gr'], hasUnknownRarity: false })
  })
})

describe('parseEuros', () => {
  it.each([['5', 500], ['0', 0], [' 1,5 ', 150], ['0.78', 78], ['19.99', 1999]])('reads %j', (text, cents) => {
    expect(parseEuros(text)).toBe(cents)
  })
  it.each(['', 'x', '-1', '1.234', '1,', '1e3', '12345678'])('refuses %j', (text) => {
    expect(parseEuros(text)).toBeNull()
  })
})
