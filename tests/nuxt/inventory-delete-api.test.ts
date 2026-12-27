import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { beforeEach, describe, expect, it } from 'vitest'
import { CATALOG_FIXTURE_IDS, seedCatalogFixture } from '../../server/db/fixtures/catalog-fixture'
import * as schema from '../../server/db/schema'
import {
  INVENTORY_DELETE_MAX_ITEMS,
  addOwnedCard,
  deleteOwnedCards,
  validateInventoryDeleteInput,
  validateInventoryInput,
} from '../../server/utils/inventory'

// `POST /api/inventory/delete` (#217): whole rows, all or nothing.

const { darkMagician, potOfGreed, mirrorForce } = CATALOG_FIXTURE_IDS

function createTestDb() {
  const sqlite = new Database(':memory:')
  sqlite.pragma('foreign_keys = ON')
  const db = drizzle(sqlite, { schema })
  migrate(db, { migrationsFolder: './server/db/migrations' })
  return db
}

let db: ReturnType<typeof createTestDb>

beforeEach(() => {
  db = createTestDb()
  const now = new Date()
  db.insert(schema.user).values([
    { id: 'user-a', name: 'User A', email: 'a@example.com', emailVerified: false, createdAt: now, updatedAt: now },
    { id: 'user-b', name: 'User B', email: 'b@example.com', emailVerified: false, createdAt: now, updatedAt: now },
  ]).run()
  seedCatalogFixture(db)
})

async function own(userId: string, catalogCardId: number, quantity: number): Promise<string> {
  return (await addOwnedCard(db, userId, validateInventoryInput({ catalogCardId, quantity }))).id
}

function rowIds(): string[] {
  return db.select({ id: schema.ownedCard.id }).from(schema.ownedCard).all().map(row => row.id).sort()
}

describe('deleteOwnedCards', () => {
  it('deletes the given rows with all their copies and says how many', async () => {
    const first = await own('user-a', darkMagician, 3)
    const second = await own('user-a', potOfGreed, 1)
    const kept = await own('user-a', mirrorForce, 2)

    expect(deleteOwnedCards(db, 'user-a', [first, second])).toEqual({ entries: 2, copies: 4 })
    expect(rowIds()).toEqual([kept])
  })

  it('deletes nothing when one row belongs to another user', async () => {
    const mine = await own('user-a', darkMagician, 3)
    const foreign = await own('user-b', darkMagician, 2)

    expect(() => deleteOwnedCards(db, 'user-a', [mine, foreign]))
      .toThrow(expect.objectContaining({ statusCode: 404, data: { code: 'owned_cards_not_found', params: { ids: [foreign] } } }))
    expect(rowIds()).toEqual([mine, foreign].sort())
  })

  it('deletes nothing when one row is gone already', async () => {
    const mine = await own('user-a', darkMagician, 3)

    expect(() => deleteOwnedCards(db, 'user-a', [mine, 'gone'])).toThrow(expect.objectContaining({ statusCode: 404 }))
    expect(rowIds()).toEqual([mine])
  })
})

describe('validateInventoryDeleteInput', () => {
  it('trims ids and counts one given twice once', () => {
    expect(validateInventoryDeleteInput({ ownedCardIds: ['a', ' b ', 'a'] })).toEqual(['a', 'b'])
  })

  it.each([null, {}, { ownedCardIds: 'a' }, { ownedCardIds: [] }, { ownedCardIds: ['a', 1] }, { ownedCardIds: [' '] }])('rejects %j', (body) => {
    expect(() => validateInventoryDeleteInput(body)).toThrow(expect.objectContaining({ statusCode: 400 }))
  })

  it('takes up to 200 rows', () => {
    const ids = Array.from({ length: INVENTORY_DELETE_MAX_ITEMS + 1 }, (_, index) => `row-${index}`)

    expect(validateInventoryDeleteInput({ ownedCardIds: ids.slice(1) })).toHaveLength(200)
    expect(() => validateInventoryDeleteInput({ ownedCardIds: ids }))
      .toThrow(expect.objectContaining({ statusCode: 400, data: { code: 'too_many_entries_to_delete', params: { max: 200 } } }))
  })
})
