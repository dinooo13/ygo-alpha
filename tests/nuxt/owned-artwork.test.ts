// The artwork of owned copies (#226, ADR 0041): part of a stack's identity,
// shown in every list of the inventory, and safe from catalog updates.
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { eq } from 'drizzle-orm'
import Database from 'better-sqlite3'
import { beforeEach, describe, expect, it } from 'vitest'
import * as schema from '../../server/db/schema'
import { artworkForNewCopies } from '../../shared/artwork'
import type { ArtworkStack } from '../../shared/artwork'
import { listCardArtworks } from '../../server/utils/catalog-search'
import { syncCatalog } from '../../server/utils/catalog-sync'
import {
  addOwnedCard,
  addOwnedCardsBulk,
  listOwnedCards,
  listOwnedPrintings,
  moveOwnedCards,
  updateOwnedCard,
  validateInventoryBulkInput,
  validateInventoryInput,
  validateInventoryUpdateInput,
} from '../../server/utils/inventory'
import { loadMostOwnedArtworks } from '../../server/utils/inventory-search'
import { listSharedCollection, listSharedInventory } from '../../server/utils/shared-views'
import type { YgoproCard } from '../../server/utils/ygoprodeck'
import { darkMagicianFixture, darkMagicianRenumberedFixture, oddEyesFixture } from './fixtures/ygoprodeck-cards'

const CARD = darkMagicianFixture.id
const RENUMBERED = darkMagicianRenumberedFixture.id
const LOWER = 36996508
const HIGHER = 46986421
const OTHER_CARD = oddEyesFixture.id
const USER = 'user-a'
const SDY = { set_code: 'SDY-006', rarity: 'ur' }

const image = (id: number) => ({
  id,
  image_url: `https://img/large/${id}.jpg`,
  image_url_small: `https://img/small/${id}.jpg`,
})
const small = (id: number) => `https://img/small/${id}.jpg`

/** Dark Magician with three artworks; the lowest id is not the standard one. */
const darkMagician: YgoproCard = { ...darkMagicianFixture, card_images: [image(LOWER), image(CARD), image(HIGHER)] }

function createTestDb() {
  const sqlite = new Database(':memory:')
  sqlite.pragma('foreign_keys = ON')
  const db = drizzle(sqlite, { schema })
  migrate(db, { migrationsFolder: './server/db/migrations' })
  return db
}

let db: ReturnType<typeof createTestDb>

const sync = (cards: YgoproCard[]) => syncCatalog(db, { fetchAllCards: async () => cards })
const add = (body: Record<string, unknown> = {}, user = USER) =>
  addOwnedCard(db, user, validateInventoryInput({ catalog_card_id: CARD, ...body }))
const patch = (id: string, body: Record<string, unknown>) => updateOwnedCard(db, USER, id, validateInventoryUpdateInput(body))
const stacks = () => db.select().from(schema.ownedCard).all()
  .map(({ artworkId, setCode, collectionId, quantity }) => ({ artworkId, setCode, collectionId, quantity }))
const list = () => listOwnedCards(db, USER, { sort: 'name' }).items
const tile = (user = USER, cardId = CARD) => loadMostOwnedArtworks(db, eq(schema.ownedCard.userId, user), [cardId]).get(cardId)?.id ?? null

beforeEach(async () => {
  db = createTestDb()
  await sync([darkMagician, oddEyesFixture])
  const at = new Date()
  db.insert(schema.user).values(['user-a', 'user-b'].map(id => ({ id, name: id, email: `${id}@example.com`, emailVerified: false, createdAt: at, updatedAt: at }))).run()
  db.insert(schema.collection).values(['box-1', 'box-2'].map(id => ({ id, userId: USER, name: id, description: null, createdAt: at, updatedAt: at }))).run()
})

describe('picking an artwork', () => {
  it('keeps entries that differ only in the artwork apart, each with its own image', async () => {
    await add({ quantity: 2 })
    await add({ artwork_id: LOWER })
    await add({ artworkId: HIGHER })
    await add({ artwork_id: HIGHER })

    expect(list().map(row => [row.artworkId, row.artworkNumber, row.imageUrlSmall, row.quantity])).toEqual([
      [null, null, small(CARD), 2],
      [LOWER, 2, small(LOWER), 1],
      [HIGHER, 3, small(HIGHER), 2],
    ])
    expect(listCardArtworks(db, CARD)).toEqual([CARD, LOWER, HIGHER].map(id => ({ id, imageUrlSmall: small(id) })))
  })

  it('stores the standard artwork as none, so there is one way to say it', async () => {
    await add()
    await add({ artwork_id: CARD })
    await add({ artwork_id: null })
    expect(stacks()).toEqual([{ artworkId: null, setCode: null, collectionId: null, quantity: 3 }])
  })

  it.each([[OTHER_CARD], [999]])('refuses %i, not an artwork of the card, and writes nothing', async (artworkId) => {
    const error = { statusCode: 400, data: { code: 'artwork_not_found' } }
    await expect(add({ artwork_id: artworkId })).rejects.toMatchObject(error)
    expect(stacks()).toEqual([])

    const { id } = await add()
    await expect(patch(id, { artworkId })).rejects.toMatchObject(error)
    expect(stacks()).toMatchObject([{ artworkId: null }])

    const bulk = { items: [{ catalogCardId: CARD, quantity: 1 }, { catalogCardId: CARD, quantity: 1, artworkId }] }
    expect(() => validateInventoryBulkInput(db, USER, bulk)).toThrow(expect.objectContaining({
      data: { code: 'items_invalid', errors: [expect.objectContaining({ index: 1, code: 'artwork_not_found' })] },
    }))
    // A stored assistant action drops it instead.
    expect(validateInventoryBulkInput(db, USER, bulk, { unknownPrinting: 'drop' })[1]!.artworkId).toBeUndefined()
  })

  it.each(['x', 1.5, -1, 0, {}])('refuses %j as an id', (artworkId) => {
    expect(() => validateInventoryInput({ catalog_card_id: CARD, artworkId })).toThrow(expect.objectContaining({ statusCode: 400 }))
  })

  it('tells "not named" from "the standard one" in both spellings', () => {
    expect(validateInventoryInput({ catalog_card_id: CARD }).artworkId).toBeUndefined()
    expect(validateInventoryInput({ catalog_card_id: CARD, artwork_id: null }).artworkId).toBeNull()
    expect(validateInventoryInput({ catalog_card_id: CARD, artworkId: '' }).artworkId).toBeNull()
    expect(validateInventoryUpdateInput({ quantity: 1 })).toEqual({ quantity: 1 })
    expect(validateInventoryUpdateInput({ artwork_id: null })).toEqual({ artworkId: null })
  })

  it('edits it: a free artwork stays an entry, one the collection has merges', async () => {
    const standard = await add({ quantity: 2, note: 'Ordner' })
    const alternate = await add({ artwork_id: LOWER, quantity: 3 })

    expect(await patch(standard.id, { artworkId: HIGHER })).toMatchObject({ id: standard.id, artworkId: HIGHER })
    expect(await patch(standard.id, { quantity: 5 })).toMatchObject({ artworkId: HIGHER })
    expect(await patch(standard.id, { artworkId: LOWER })).toMatchObject({ id: alternate.id, quantity: 8, note: 'Ordner' })
    expect(await patch(alternate.id, { artworkId: null })).toMatchObject({ id: alternate.id, artworkId: null })
    expect(stacks()).toHaveLength(1)
  })

  it('forgets it when the entry becomes another card', async () => {
    const { id } = await add({ artwork_id: LOWER })
    expect(await patch(id, { catalogCardId: OTHER_CARD })).toMatchObject({ catalogCardId: OTHER_CARD, artworkId: null })
  })

  it('moves with the copies, split or whole, and only joins its own artwork', async () => {
    const { id } = await add({ artwork_id: LOWER, quantity: 3 })
    await add({ collection_id: 'box-1' })

    const { items } = moveOwnedCards(db, USER, [{ ownedCardId: id, quantity: 1, toCollectionId: 'box-1' }])
    expect(items).toMatchObject([{ artworkId: LOWER, remaining: 2 }])
    moveOwnedCards(db, USER, [{ ownedCardId: id, quantity: null, toCollectionId: 'box-1' }])

    expect(stacks()).toEqual([
      { artworkId: null, setCode: null, collectionId: 'box-1', quantity: 1 },
      { artworkId: LOWER, setCode: null, collectionId: 'box-1', quantity: 3 },
    ])
  })

  it('a split keeps the standard artwork, even where the printing has a picked one', async () => {
    await add({ ...SDY, collection_id: 'box-1', artwork_id: LOWER })
    const { id } = await add({ ...SDY, artwork_id: null, quantity: 2 })

    moveOwnedCards(db, USER, [{ ownedCardId: id, quantity: 1, toCollectionId: 'box-1' }])
    expect(stacks()).toContainEqual({ artworkId: null, setCode: 'SDY-006', collectionId: 'box-1', quantity: 1 })
  })
})

describe('more copies of a printing whose artwork is known', () => {
  it('join its entry, from "Add card" and from quick entry', async () => {
    await add({ ...SDY, artwork_id: LOWER })
    await add(SDY)
    await addOwnedCardsBulk(db, USER, validateInventoryBulkInput(db, USER, { items: [
      { catalogCardId: CARD, setCode: 'SDY-006', rarity: 'ur', quantity: 2 },
      // Another printing, and none: nothing is known about those.
      { catalogCardId: CARD, setCode: 'SDY-006', rarity: 'c', quantity: 1 },
      { catalogCardId: CARD, quantity: 1 },
    ] }))

    expect(list().map(row => [row.setCode, row.rarity, row.artworkId, row.quantity])).toEqual([
      ['SDY-006', 'c', null, 1],
      ['SDY-006', 'ur', LOWER, 4],
      [null, null, null, 1],
    ])
  })

  it('have it in another collection too, but not for another user', async () => {
    await add({ ...SDY, artwork_id: LOWER })
    expect(await add({ ...SDY, collection_id: 'box-1' })).toMatchObject({ artworkId: LOWER })
    expect(await add(SDY, 'user-b')).toMatchObject({ artworkId: null })
  })

  it('get the standard one when it is named', async () => {
    await add({ ...SDY, artwork_id: LOWER })
    expect(await add({ ...SDY, artwork_id: null })).toMatchObject({ artworkId: null })
  })

  it('artworkForNewCopies: the own collection first, a picked one before the standard, then the most copies', () => {
    const stack = (artworkId: number | null, quantity = 1, collectionId: string | null = null): ArtworkStack =>
      ({ artworkId, quantity, collectionId, setCode: 'A', rarity: 'ur' })
    const copies = { collectionId: null, setCode: 'A', rarity: 'ur' }

    expect(artworkForNewCopies([], copies)).toBeNull()
    expect(artworkForNewCopies([stack(null, 9), stack(5)], copies)).toBe(5)
    expect(artworkForNewCopies([stack(5), stack(7, 2)], copies)).toBe(7)
    expect(artworkForNewCopies([stack(7), stack(5)], copies)).toBe(5)
    expect(artworkForNewCopies([stack(5, 9, 'box'), stack(7)], copies)).toBe(7)
    // They join the standard entry that is there instead of starting a second one.
    expect(artworkForNewCopies([stack(5, 9, 'box'), stack(null)], copies)).toBeNull()
    expect(artworkForNewCopies([stack(5, 1, 'box')], copies)).toBe(5)
    expect(artworkForNewCopies([{ ...stack(5), setCode: null }], { ...copies, setCode: null })).toBeNull()
    expect(artworkForNewCopies([{ ...stack(5), rarity: null }], copies)).toBeNull()
  })
})

describe('one image for all copies of a card', () => {
  it('is the artwork with the most copies, across entries; the standard one wins a tie', async () => {
    await add({ quantity: 2 })
    expect(tile()).toBeNull()
    await add({ ...SDY, artwork_id: LOWER })
    await add({ artwork_id: LOWER })
    expect(tile()).toBeNull()
    await add({ artwork_id: LOWER })
    expect(tile()).toBe(LOWER)
    await add({ catalog_card_id: OTHER_CARD })
    expect(tile(USER, OTHER_CARD)).toBeNull()
  })

  it('counts only the shared collection\'s copies in a shared view', async () => {
    await add({ artwork_id: LOWER, quantity: 3 })
    await add({ artwork_id: HIGHER, collection_id: 'box-1' })
    await add({ collection_id: 'box-2' })

    expect(listSharedInventory(db, USER, {}).items).toMatchObject([{ artworkId: LOWER, imageSmall: small(LOWER), imageLarge: `https://img/large/${LOWER}.jpg`, quantity: 5 }])
    expect(listSharedCollection(db, USER, 'box-1', {}).items).toMatchObject([{ artworkId: HIGHER, imageSmall: small(HIGHER) }])
    expect(listSharedCollection(db, USER, 'box-2', {}).items).toMatchObject([{ artworkId: null, imageSmall: small(CARD) }])
  })

  it('the card detail starts with that artwork, and with its known printing', async () => {
    await add({ quantity: 5 })
    await add({ ...SDY, quantity: 1, artwork_id: null })
    // Without a picked artwork, only the known printings, as before.
    expect(listOwnedPrintings(db, USER, CARD)).toEqual([{ setCode: 'SDY-006', rarity: 'ur', artworkId: null }])

    await add({ artwork_id: LOWER, quantity: 7 })
    expect(listOwnedPrintings(db, USER, CARD)).toEqual([
      { setCode: null, rarity: null, artworkId: LOWER },
      { setCode: 'SDY-006', rarity: 'ur', artworkId: null },
      { setCode: null, rarity: null, artworkId: null },
    ])
  })
})

describe('catalog updates', () => {
  it('leave the entries alone', async () => {
    await add()
    await add({ artwork_id: LOWER })
    const before = list()
    await sync([darkMagician, oddEyesFixture])
    expect(list()).toEqual(before)
  })

  it('that drop a picked artwork keep the entry, with the standard image, until it is back', async () => {
    await add({ quantity: 1 })
    await add({ ...SDY, artwork_id: LOWER, quantity: 2 })

    await sync([{ ...darkMagician, card_images: [image(CARD), image(HIGHER)] }, oddEyesFixture])
    expect(list().map(row => [row.artworkId, row.artworkNumber, row.imageUrlSmall, row.quantity])).toEqual([
      [null, null, small(CARD), 2],
      [null, null, small(CARD), 1],
    ])
    expect(tile()).toBeNull()
    expect(listOwnedPrintings(db, USER, CARD)).toEqual([{ setCode: 'SDY-006', rarity: 'ur', artworkId: null }])
    // More copies of its printing still join it.
    await add(SDY)
    expect(stacks()).toHaveLength(2)

    await sync([darkMagician, oddEyesFixture])
    expect(list()[0]).toMatchObject({ artworkId: LOWER, imageUrlSmall: small(LOWER), quantity: 3 })
  })

  it('that drop a picked artwork let it go back to the standard one, and join that entry', async () => {
    await add({ quantity: 2 })
    const dropped = await add({ artwork_id: LOWER })
    await sync([{ ...darkMagician, card_images: [image(CARD)] }, oddEyesFixture])
    expect(list().map(row => [row.artworkId, row.artworkDropped])).toEqual([[null, false], [null, true]])

    await patch(dropped.id, { artwork_id: null })
    expect(stacks()).toEqual([{ artworkId: null, setCode: null, collectionId: null, quantity: 3 }])
  })

  it('that make a picked artwork the standard one count its copies as standard', async () => {
    await add({ quantity: 2 })
    await add({ quantity: 2, artwork_id: LOWER })
    await add({ quantity: 3, artwork_id: HIGHER })
    await sync([{ ...darkMagician, card_images: [image(LOWER), image(HIGHER)] }, oddEyesFixture])

    expect(list().map(row => [row.artworkId, row.artworkNumber, row.artworkDropped, row.imageUrlSmall])).toEqual([
      [null, null, false, small(LOWER)],
      [null, null, true, small(LOWER)],
      [HIGHER, 2, false, small(HIGHER)],
    ])
    expect(tile()).toBeNull()
  })

  it('that end a pick: new copies get what "Add card" shows, and join the entry in their own collection', async () => {
    await add({ ...SDY, quantity: 3, artwork_id: LOWER })
    await add({ ...SDY, artwork_id: HIGHER })
    await add({ ...SDY, collection_id: 'box-1', artwork_id: LOWER })
    await sync([{ ...darkMagician, card_images: [image(CARD), image(HIGHER)] }, oddEyesFixture])

    const shown = (collectionId: string | null) => artworkForNewCopies(list(), { collectionId, setCode: 'SDY-006', rarity: 'ur' })
    expect([shown(null), shown('box-1'), shown('box-2')]).toEqual([HIGHER, null, HIGHER])
    expect((await add(SDY)).artworkId).toBe(HIGHER)
    expect(await add({ ...SDY, collection_id: 'box-1' })).toMatchObject({ artworkId: LOWER, quantity: 2 })
    expect((await add({ ...SDY, collection_id: 'box-2' })).artworkId).toBe(HIGHER)
  })

  describe('that renumber the card, and so change its standard artwork', () => {
    const before = { ...darkMagician, card_images: [image(CARD), image(RENUMBERED), image(HIGHER)] }
    const after = { ...darkMagicianRenumberedFixture, card_images: [image(CARD), image(RENUMBERED), image(HIGHER)] }
    const pictures = () => list().map(row => [row.catalogCardId, row.imageUrlSmall, row.quantity])

    beforeEach(async () => {
      await sync([before, oddEyesFixture])
    })

    it('keep each entry\'s picture where the user told artworks apart', async () => {
      await add({ quantity: 1 })
      await add({ artwork_id: RENUMBERED, quantity: 2 })
      await add({ artwork_id: HIGHER, quantity: 3 })

      await sync([after, oddEyesFixture])
      const expected = [[RENUMBERED, small(RENUMBERED), 2], [RENUMBERED, small(CARD), 1], [RENUMBERED, small(HIGHER), 3]]
      expect(pictures()).toEqual(expected)
      expect(stacks().map(row => row.artworkId).sort()).toEqual([CARD, HIGHER, null])
      await sync([after, oddEyesFixture])
      expect(pictures()).toEqual(expected)
    })

    it('show the new standard artwork where nothing was picked, as before', async () => {
      await add({ quantity: 2 })
      await add({ artwork_id: HIGHER }, 'user-b')
      await sync([after, oddEyesFixture])
      expect(pictures()).toEqual([[RENUMBERED, small(RENUMBERED), 2]])
      expect(stacks()[0]!.artworkId).toBeNull()
    })
  })
})
