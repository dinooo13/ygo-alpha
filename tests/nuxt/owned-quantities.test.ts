import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { beforeEach, describe, expect, it } from 'vitest'
import { CATALOG_FIXTURE_IDS, seedCatalogFixture } from '../../server/db/fixtures/catalog-fixture'
import * as schema from '../../server/db/schema'
import { createCollection } from '../../server/utils/collections'
import { addOwnedCard, listOwnedPrintings, ownedQuantitiesByCard, validateInventoryInput } from '../../server/utils/inventory'

// The catalog's "Besitz: x" (#187) shows the deck builder's owned totals:
// every copy of a card, across printings and collections, for one user.

const { darkMagician, potOfGreed, mirrorForce } = CATALOG_FIXTURE_IDS

function createTestDb() {
  const sqlite = new Database(':memory:')
  sqlite.pragma('foreign_keys = ON')
  const db = drizzle(sqlite, { schema })
  migrate(db, { migrationsFolder: './server/db/migrations' })
  return db
}

type TestDb = ReturnType<typeof createTestDb>

const ME = 'user-a'
const OTHER = 'user-b'

async function own(db: TestDb, userId: string, catalogCardId: number, quantity: number, extra: { collectionId?: string | null, setCode?: string } = {}) {
  return addOwnedCard(db, userId, validateInventoryInput({
    catalog_card_id: catalogCardId,
    quantity,
    collection_id: extra.collectionId ?? null,
    set_code: extra.setCode,
  }))
}

describe('owned totals for the catalog (#187)', () => {
  let db: TestDb

  beforeEach(() => {
    db = createTestDb()
    const now = new Date()
    db.insert(schema.user).values([
      { id: ME, name: 'A', email: 'a@example.com', emailVerified: false, createdAt: now, updatedAt: now },
      { id: OTHER, name: 'B', email: 'b@example.com', emailVerified: false, createdAt: now, updatedAt: now },
    ]).run()
    seedCatalogFixture(db)
  })

  it('lists the known printings, the one with the most copies across collections first', async () => {
    const box = (await createCollection(db, ME, { name: 'Box', description: null })).id
    await own(db, ME, darkMagician, 9)
    await own(db, ME, darkMagician, 3, { setCode: 'LOB-005' })
    await own(db, ME, darkMagician, 2, { setCode: 'SDY-006' })
    await own(db, ME, darkMagician, 2, { collectionId: box, setCode: 'SDY-006' })
    await own(db, OTHER, darkMagician, 50, { setCode: 'LOB-005' })

    expect(listOwnedPrintings(db, ME, darkMagician)).toEqual([
      { setCode: 'SDY-006', rarity: null, artworkId: null },
      { setCode: 'LOB-005', rarity: null, artworkId: null },
    ])
    expect(listOwnedPrintings(db, ME, potOfGreed)).toEqual([])
  })

  it('sums every copy across collections, "ohne Sammlung" and printings', async () => {
    const box = (await createCollection(db, ME, { name: 'Box', description: null })).id
    const binder = (await createCollection(db, ME, { name: 'Binder', description: null })).id
    await own(db, ME, darkMagician, 2, { collectionId: box })
    await own(db, ME, darkMagician, 1, { collectionId: binder })
    await own(db, ME, darkMagician, 1)
    await own(db, ME, darkMagician, 2, { setCode: 'SDY-006' })
    await own(db, ME, darkMagician, 3, { collectionId: box, setCode: 'LOB-005' })

    expect(db.select().from(schema.ownedCard).all().filter(row => row.catalogCardId === darkMagician)).toHaveLength(5)
    expect(ownedQuantitiesByCard(db, ME, [darkMagician])).toEqual(new Map([[darkMagician, 9]]))
  })

  it('counts only the user\'s own copies and leaves unowned cards out', async () => {
    await own(db, ME, darkMagician, 1)
    await own(db, OTHER, darkMagician, 5)
    await own(db, OTHER, potOfGreed, 2)

    const owned = ownedQuantitiesByCard(db, ME, [darkMagician, potOfGreed, mirrorForce])
    expect(owned).toEqual(new Map([[darkMagician, 1]]))
    expect(owned.has(potOfGreed)).toBe(false)
    expect(owned.has(mirrorForce)).toBe(false)
  })

  it('answers an empty id list with an empty map', async () => {
    await own(db, ME, darkMagician, 1)

    expect(ownedQuantitiesByCard(db, ME, [])).toEqual(new Map())
  })
})
