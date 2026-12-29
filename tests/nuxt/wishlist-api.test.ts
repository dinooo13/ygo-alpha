import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import Database from 'better-sqlite3'
import { beforeEach, describe, expect, it } from 'vitest'
import * as schema from '../../server/db/schema'
import { addOwnedCard, validateInventoryInput } from '../../server/utils/inventory'
import {
  addMissingToWishlist,
  addWishlistItem,
  canViewWishlist,
  listPublicWishlist,
  listWishlist,
  listWishlistWants,
  MAX_WISHLIST_MISSING_CARDS,
  MAX_WISHLIST_QUANTITY,
  removeWishlistItem,
  removeWishlistItemByCard,
  updateWishlistItem,
  validateWishlistInput,
  validateWishlistMissingInput,
  wishlistCardStates,
} from '../../server/utils/wishlist'
import { seedGermanNames } from './fixtures/german-names'

const CARD = {
  darkMagician: 46986414,
  potOfGreed: 55144522,
} as const

function createTestDb() {
  const sqlite = new Database(':memory:')
  const db = drizzle(sqlite, { schema })
  migrate(db, { migrationsFolder: './server/db/migrations' })
  return db
}

type TestDb = ReturnType<typeof createTestDb>

function seedUsersAndCatalog(db: TestDb) {
  const now = new Date()

  db.insert(schema.user).values([
    { id: 'user-a', name: 'User A', email: 'a@example.com', emailVerified: false, createdAt: now, updatedAt: now },
    { id: 'user-b', name: 'User B', email: 'b@example.com', emailVerified: false, createdAt: now, updatedAt: now },
  ]).run()

  db.insert(schema.catalogCard).values([
    { id: CARD.darkMagician, name: 'Dark Magician', type: 'Normal Monster', desc: 'The ultimate wizard.', syncedAt: now },
    { id: CARD.potOfGreed, name: 'Pot of Greed', type: 'Spell Card', desc: 'Draw two cards.', syncedAt: now },
  ]).run()
}

describe('validateWishlistInput', () => {
  it('accepts catalog_card_id and catalogCardId, defaulting quantity/note', () => {
    expect(validateWishlistInput({ catalog_card_id: CARD.darkMagician })).toEqual({
      catalogCardId: CARD.darkMagician,
      quantity: 1,
      note: null,
    })
    expect(validateWishlistInput({ catalogCardId: CARD.darkMagician, quantity: 2, note: 'DE 1st ed.' })).toEqual({
      catalogCardId: CARD.darkMagician,
      quantity: 2,
      note: 'DE 1st ed.',
    })
  })

  it('rejects quantity 0 and 100', () => {
    expect(() => validateWishlistInput({ catalogCardId: CARD.darkMagician, quantity: 0 }))
      .toThrow(expect.objectContaining({ statusCode: 400 }))
    expect(() => validateWishlistInput({ catalogCardId: CARD.darkMagician, quantity: MAX_WISHLIST_QUANTITY + 1 }))
      .toThrow(expect.objectContaining({ statusCode: 400 }))
  })

  it('rejects a note over 200 characters', () => {
    expect(() => validateWishlistInput({ catalogCardId: CARD.darkMagician, note: 'a'.repeat(201) }))
      .toThrow(expect.objectContaining({ statusCode: 400 }))
  })

  it('rejects a missing catalog_card_id', () => {
    expect(() => validateWishlistInput({})).toThrow(expect.objectContaining({ statusCode: 400 }))
    expect(() => validateWishlistInput({ catalogCardId: 0 })).toThrow(expect.objectContaining({ statusCode: 400 }))
  })
})

describe('addWishlistItem', () => {
  let db: TestDb

  beforeEach(() => {
    db = createTestDb()
    seedUsersAndCatalog(db)
  })

  it('rejects an unknown catalog card id', () => {
    expect(() => addWishlistItem(db, 'user-a', validateWishlistInput({ catalogCardId: 999999999 })))
      .toThrow(expect.objectContaining({ statusCode: 400 }))
  })

  it('upserts on (userId, catalogCardId): a second add replaces, does not sum, quantity', () => {
    addWishlistItem(db, 'user-a', validateWishlistInput({ catalogCardId: CARD.darkMagician, quantity: 1 }))
    const second = addWishlistItem(db, 'user-a', validateWishlistInput({ catalogCardId: CARD.darkMagician, quantity: 2 }))

    expect(second.quantity).toBe(2)
    const rows = db.select().from(schema.wishlistItem).all()
    expect(rows).toHaveLength(1)
  })
})

describe('validateWishlistMissingInput', () => {
  it('reads the cards and the note, and counts a card listed twice once', () => {
    expect(validateWishlistMissingInput({
      cards: [
        { catalogCardId: CARD.darkMagician, quantity: 1 },
        { catalogCardId: CARD.potOfGreed, quantity: 2 },
        { catalogCardId: CARD.darkMagician, quantity: 3 },
      ],
      note: '  Needed for Test  ',
    })).toEqual({
      cards: [{ catalogCardId: CARD.darkMagician, quantity: 3 }, { catalogCardId: CARD.potOfGreed, quantity: 2 }],
      note: 'Needed for Test',
    })
  })

  it.each([
    ['no cards', { cards: [] }],
    ['cards that are no list', { cards: 'all' }],
    ['a card without an id', { cards: [{ quantity: 1 }] }],
    ['a quantity of 0', { cards: [{ catalogCardId: CARD.darkMagician, quantity: 0 }] }],
    ['a quantity over the cap', { cards: [{ catalogCardId: CARD.darkMagician, quantity: MAX_WISHLIST_QUANTITY + 1 }] }],
    ['a note that is too long', { cards: [{ catalogCardId: CARD.darkMagician }], note: 'a'.repeat(201) }],
    ['too many cards', { cards: Array.from({ length: MAX_WISHLIST_MISSING_CARDS + 1 }, (_, i) => ({ catalogCardId: i + 1 })) }],
  ])('rejects %s', (_, body) => {
    expect(() => validateWishlistMissingInput(body)).toThrow(expect.objectContaining({ statusCode: 400 }))
  })
})

describe('addMissingToWishlist (#241)', () => {
  let db: TestDb

  beforeEach(() => {
    db = createTestDb()
    seedUsersAndCatalog(db)
  })

  const missing = (darkMagician: number, potOfGreed: number) => ({
    cards: [
      { catalogCardId: CARD.darkMagician, quantity: darkMagician },
      { catalogCardId: CARD.potOfGreed, quantity: potOfGreed },
    ],
    note: 'Needed for Test',
  })

  function entries(userId = 'user-a') {
    return Object.fromEntries(listWishlist(db, userId).items.map(item => [item.catalogCardId, [item.quantity, item.note]]))
  }

  it('adds new entries with the note', () => {
    expect(addMissingToWishlist(db, 'user-a', missing(2, 1))).toEqual({
      added: [CARD.darkMagician, CARD.potOfGreed],
      raised: [],
      copies: 3,
    })
    expect(entries()).toEqual({ [CARD.darkMagician]: [2, 'Needed for Test'], [CARD.potOfGreed]: [1, 'Needed for Test'] })
  })

  it('raises a lower quantity, never lowers a higher one, and leaves every existing note alone', () => {
    addWishlistItem(db, 'user-a', { catalogCardId: CARD.darkMagician, quantity: 1, note: null })
    addWishlistItem(db, 'user-a', { catalogCardId: CARD.potOfGreed, quantity: 4, note: 'Ultra Rare only' })

    expect(addMissingToWishlist(db, 'user-a', missing(3, 2))).toEqual({ added: [], raised: [CARD.darkMagician], copies: 2 })
    expect(entries()).toEqual({ [CARD.darkMagician]: [3, null], [CARD.potOfGreed]: [4, 'Ultra Rare only'] })
  })

  it('changes nothing the second time', () => {
    addMissingToWishlist(db, 'user-a', missing(2, 1))
    const before = listWishlist(db, 'user-a').items

    expect(addMissingToWishlist(db, 'user-a', { ...missing(2, 1), note: 'Needed for Other' })).toEqual({ added: [], raised: [], copies: 0 })
    expect(listWishlist(db, 'user-a').items).toEqual(before)
  })

  it('never touches another user\'s wishlist', () => {
    addWishlistItem(db, 'user-b', { catalogCardId: CARD.darkMagician, quantity: 1, note: 'Mine' })
    addMissingToWishlist(db, 'user-a', missing(3, 1))
    expect(entries('user-b')).toEqual({ [CARD.darkMagician]: [1, 'Mine'] })
  })

  it('changes nothing at all when one card is unknown', () => {
    addWishlistItem(db, 'user-a', { catalogCardId: CARD.darkMagician, quantity: 1, note: null })
    const input = { cards: [{ catalogCardId: CARD.darkMagician, quantity: 3 }, { catalogCardId: 1, quantity: 1 }], note: null }
    expect(() => addMissingToWishlist(db, 'user-a', input)).toThrow(expect.objectContaining({ statusCode: 400 }))
    expect(entries()).toEqual({ [CARD.darkMagician]: [1, null] })
  })
})

describe('listWishlistWants (#241)', () => {
  let db: TestDb

  beforeEach(() => {
    db = createTestDb()
    seedUsersAndCatalog(db)
    seedGermanNames(db, { [CARD.darkMagician]: 'Dunkler Magier' })
    addWishlistItem(db, 'user-a', { catalogCardId: CARD.darkMagician, quantity: 3, note: 'x' })
    addWishlistItem(db, 'user-a', { catalogCardId: CARD.potOfGreed, quantity: 1, note: null })
    addWishlistItem(db, 'user-b', { catalogCardId: CARD.potOfGreed, quantity: 9, note: null })
  })

  it('lists the caller\'s entries by their English name, also in German', () => {
    expect(listWishlistWants(db, 'user-a', { cardLocale: 'de' })).toEqual(expect.arrayContaining([
      { quantity: 3, name: 'Dark Magician' },
      { quantity: 1, name: 'Pot of Greed' },
    ]))
    expect(listWishlistWants(db, 'user-a')).toHaveLength(2)
  })

  it('keeps to the search, which finds the German name too', () => {
    expect(listWishlistWants(db, 'user-a', { q: 'Dunkler' })).toEqual([{ quantity: 3, name: 'Dark Magician' }])
    expect(listWishlistWants(db, 'user-a', { q: 'nothing' })).toEqual([])
  })

  it('is not cut at a page', () => {
    const now = new Date()
    const ids = Array.from({ length: 130 }, (_, i) => 1000 + i)
    db.insert(schema.catalogCard).values(ids.map(id => ({ id, name: `Card ${id}`, type: 'Spell Card', desc: '', syncedAt: now }))).run()
    for (const id of ids) {
      addWishlistItem(db, 'user-a', { catalogCardId: id, quantity: 1, note: null })
    }
    expect(listWishlistWants(db, 'user-a')).toHaveLength(132)
  })
})

describe('listWishlist / listPublicWishlist', () => {
  let db: TestDb

  beforeEach(async () => {
    db = createTestDb()
    seedUsersAndCatalog(db)
    addWishlistItem(db, 'user-a', validateWishlistInput({
      catalogCardId: CARD.darkMagician,
      quantity: 3,
      note: 'Bitte 1st edition',
    }))
    await addOwnedCard(db, 'user-a', validateInventoryInput({ catalog_card_id: CARD.darkMagician, quantity: 1 }))
  })

  it('listWishlist includes owned copies from the inventory', () => {
    const page = listWishlist(db, 'user-a')
    expect(page.items[0]).toMatchObject({ catalogCardId: CARD.darkMagician, quantity: 3, owned: 1 })
  })

  it('listWishlist finds items by their German name (ADR 0015)', () => {
    seedGermanNames(db, { [CARD.darkMagician]: 'Dunkler Magier' })

    expect(listWishlist(db, 'user-a', { q: 'dunkler mag' }).items.map(item => item.catalogCardId))
      .toEqual([CARD.darkMagician])
    expect(listWishlist(db, 'user-a', { q: 'Topf' }).items).toEqual([])
  })

  it('still lists a retired card, flagged, in every view (ADR 0019)', () => {
    expect(listWishlist(db, 'user-a').items[0]).toMatchObject({ retired: false })
    db.update(schema.catalogCard).set({ retiredAt: new Date() }).run()

    const item = listWishlist(db, 'user-a').items[0]!
    expect(item).toMatchObject({ catalogCardId: CARD.darkMagician, retired: true })
    expect(item).not.toHaveProperty('retiredAt')
    expect(listPublicWishlist(db, 'user-a').items[0]).toMatchObject({ retired: true })
    expect(updateWishlistItem(db, 'user-a', item.id, { quantity: 2 })).toMatchObject({ quantity: 2, retired: true })
    expect(addWishlistItem(db, 'user-a', validateWishlistInput({ catalogCardId: CARD.darkMagician }))).toMatchObject({ retired: true })
  })

  it('listPublicWishlist omits owned but keeps note', () => {
    const page = listPublicWishlist(db, 'user-a')
    expect(page.items[0]).not.toHaveProperty('owned')
    expect(page.items[0]!.note).toBe('Bitte 1st edition')
  })
})

describe('removeWishlistItem / removeWishlistItemByCard', () => {
  let db: TestDb

  beforeEach(() => {
    db = createTestDb()
    seedUsersAndCatalog(db)
  })

  it('404s on a foreign or unknown row', () => {
    const item = addWishlistItem(db, 'user-a', validateWishlistInput({ catalogCardId: CARD.darkMagician }))

    expect(() => removeWishlistItem(db, 'user-b', item.id)).toThrow(expect.objectContaining({ statusCode: 404 }))
    expect(() => removeWishlistItem(db, 'user-a', 'nonexistent'))
      .toThrow(expect.objectContaining({ statusCode: 404, data: { code: 'wishlist_item_not_found' } }))
    expect(() => removeWishlistItemByCard(db, 'user-b', CARD.darkMagician)).toThrow(expect.objectContaining({ statusCode: 404 }))
    expect(() => removeWishlistItemByCard(db, 'user-a', CARD.potOfGreed)).toThrow(expect.objectContaining({ statusCode: 404 }))
  })

  it('removes the row', () => {
    const item = addWishlistItem(db, 'user-a', validateWishlistInput({ catalogCardId: CARD.darkMagician }))
    removeWishlistItem(db, 'user-a', item.id)

    expect(listWishlist(db, 'user-a').items).toEqual([])
  })
})

describe('wishlistCardStates', () => {
  it('returns exactly the caller\'s ids, with the wished copies', () => {
    const db = createTestDb()
    seedUsersAndCatalog(db)
    addWishlistItem(db, 'user-a', validateWishlistInput({ catalogCardId: CARD.darkMagician, quantity: 2 }))
    addWishlistItem(db, 'user-b', validateWishlistInput({ catalogCardId: CARD.potOfGreed }))

    expect(wishlistCardStates(db, 'user-a')).toEqual({ ids: [CARD.darkMagician], quantities: { [CARD.darkMagician]: 2 } })
    expect(wishlistCardStates(db, 'user-b')).toEqual({ ids: [CARD.potOfGreed], quantities: { [CARD.potOfGreed]: 1 } })
  })
})

// This is the exact gate GET /api/profiles/:handle/wishlist (and the profile
// page's teaser count) run before returning anything to a non-owner — pinned
// here at the util level since it is what stands between a private wishlist
// and a 404 for a stranger.
describe('canViewWishlist', () => {
  it('lets the owner see their own wishlist regardless of visibility', () => {
    expect(canViewWishlist('user-a', 'private', 'user-a')).toBe(true)
    expect(canViewWishlist('user-a', 'public', 'user-a')).toBe(true)
  })

  it('404s (returns false) for anyone else while private, including anonymous', () => {
    expect(canViewWishlist('user-a', 'private', 'user-b')).toBe(false)
    expect(canViewWishlist('user-a', 'private', null)).toBe(false)
  })

  it('lets anyone see a public wishlist, including anonymous', () => {
    expect(canViewWishlist('user-a', 'public', 'user-b')).toBe(true)
    expect(canViewWishlist('user-a', 'public', null)).toBe(true)
  })
})
