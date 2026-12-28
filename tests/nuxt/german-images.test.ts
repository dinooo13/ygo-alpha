// The drawn German list images on the server (ADR 0042): which file is taken,
// what the script is told, and that every list hands out the image of the
// artwork it shows.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { eq } from 'drizzle-orm'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as schema from '../../server/db/schema'
import { suggestCatalogMatches } from '../../server/utils/card-entry'
import { parseCardListQuery } from '../../server/utils/catalog-query'
import { getCatalogCardDetail, searchCatalog } from '../../server/utils/catalog-search'
import { syncCatalog } from '../../server/utils/catalog-sync'
import { createDeck, getDeckDetail, loadDeckCovers } from '../../server/utils/decks'
import { parseEntryLine } from '../../server/utils/entry-line'
import { deleteGermanImage, isCatalogImage, isGermanImage, listGermanImageCards, saveGermanImage } from '../../server/utils/german-images'
import { addOwnedCard, listOwnedCards, searchCatalogCards, validateInventoryInput } from '../../server/utils/inventory'
import { loadInventoryCardDisplay, loadMostOwnedArtworks } from '../../server/utils/inventory-search'
import { buildSharedDeckView, listSharedInventory } from '../../server/utils/shared-views'
import { addWishlistItem, listPublicWishlist, listWishlist } from '../../server/utils/wishlist'
import type { YgoproCard } from '../../server/utils/ygoprodeck'
import { darkMagicianFixture, oddEyesFixture } from './fixtures/ygoprodeck-cards'

const CARD = darkMagicianFixture.id
const ALTERNATE = 46986421
const OTHER_CARD = oddEyesFixture.id
const USER = 'user-a'

const image = (id: number) => ({ id, image_url: `https://img/large/${id}.jpg`, image_url_small: `https://img/small/${id}.jpg` })
const darkMagician: YgoproCard = { ...darkMagicianFixture, card_images: [image(CARD), image(ALTERNATE)] }

/** A WebP file with the header of a lossy picture; the picture itself is zeros. */
function webp({ width = 336, height = 490, extra = 0, fourcc = 'VP8 ' } = {}): Buffer {
  const picture = Buffer.alloc(100)
  picture.set([0x10, 0, 0, 0x9D, 0x01, 0x2A])
  picture.writeUInt16LE(width, 6)
  picture.writeUInt16LE(height, 8)
  const file = Buffer.concat([Buffer.from(`RIFF\0\0\0\0WEBP${fourcc}\0\0\0\0`, 'latin1'), picture, Buffer.alloc(extra)])
  file.writeUInt32LE(file.length - 8, 4)
  file.writeUInt32LE(picture.length, 16)
  return file
}

let db: ReturnType<typeof createTestDb>
let dir: string

function createTestDb() {
  const sqlite = new Database(':memory:')
  sqlite.pragma('foreign_keys = ON')
  const testDb = drizzle(sqlite, { schema })
  migrate(testDb, { migrationsFolder: './server/db/migrations' })
  return testDb
}

const sync = () => syncCatalog(db, { fetchAllCards: async () => [darkMagician, oddEyesFixture] })
const listCards = (options: Partial<Parameters<typeof listGermanImageCards>[1]> = {}) =>
  listGermanImageCards(db, { imageDir: dir, artworkIds: new Set(), after: 0, limit: 500, ...options })
const keys = () => Object.fromEntries(listCards().cards.flatMap(card => card.images.map(({ id, key }) => [id, key])))
const save = (id: number, key: string) => saveGermanImage(db, dir, { id, key, image: webp() })

beforeEach(async () => {
  dir = join(mkdtempSync(join(tmpdir(), 'ygo-german-')), 'card-images-de')
  db = createTestDb()
  await sync()
  const at = new Date()
  db.insert(schema.user).values({ id: USER, name: USER, email: 'a@example.com', emailVerified: false, createdAt: at, updatedAt: at }).run()
  db.insert(schema.catalogCardTranslation).values({ cardId: CARD, locale: 'de', name: 'Dunkler Magier', nameSearch: 'dunklermagier', desc: 'Hexer.', source: 'ygoresources-git', syncedAt: at }).run()
})

afterEach(() => {
  rmSync(join(dir, '..'), { recursive: true, force: true })
})

describe('isGermanImage', () => {
  it('takes a complete picture of the right size', () => {
    expect(isGermanImage(webp())).toBe(true)
  })

  it.each<[string, Buffer]>([
    ['nothing', Buffer.alloc(0)],
    ['a header only', webp().subarray(0, 30)],
    ['a cut off file', webp().subarray(0, 90)],
    ['bytes after the file', Buffer.concat([webp(), Buffer.from('<script>')])],
    ['bytes after the picture', webp({ extra: 8 })],
    ['a byte after the picture', webp({ extra: 1 })],
    ['another width', webp({ width: 337 })],
    ['another height', webp({ height: 4900 })],
    ['a lossless picture', webp({ fourcc: 'VP8L' })],
    ['metadata or an animation', webp({ fourcc: 'VP8X' })],
    ['a JPEG', Buffer.concat([Buffer.from('ffd8ffe0', 'hex'), Buffer.alloc(200)])],
    ['HTML', Buffer.from(`<html>${'x'.repeat(200)}</html>`)],
  ])('refuses %s', (_name, file) => {
    expect(isGermanImage(file)).toBe(false)
  })
})

describe('what the script is told', () => {
  it('has everything that is drawn, the artworks with the standard one first, and what is there', async () => {
    await save(ALTERNATE, '1-abc')

    const { cards, next } = listCards({ artworkIds: new Set([CARD]) })
    expect(next).toBeNull()
    expect(cards.map(({ card }) => card.id)).toEqual([OTHER_CARD, CARD].sort((a, b) => a - b))
    expect(cards.find(({ card }) => card.id === CARD)).toMatchObject({
      card: { name: 'Dark Magician', nameDe: 'Dunkler Magier', descDe: 'Hexer.', atk: 2500, def: 2100, level: 7 },
      images: [
        { id: CARD, key: null, stored: false, artworkStored: true },
        { id: ALTERNATE, key: '1-abc', stored: true, artworkStored: false },
      ],
    })
    expect(cards.find(({ card }) => card.id === OTHER_CARD)!.card.nameDe).toBeNull()
  })

  it('comes in pages', () => {
    const first = listCards({ limit: 1 })
    const second = listCards({ limit: 1, after: first.next! })
    expect([...first.cards, ...second.cards].map(({ card }) => card.id)).toEqual(listCards().cards.map(({ card }) => card.id))
    expect(listCards({ limit: 1, after: second.next! })).toEqual({ cards: [], next: null })
  })

  it('says when the file of an image is gone', async () => {
    await save(CARD, '1-abc')
    rmSync(join(dir, `${CARD}.webp`))
    expect(listCards().cards.find(({ card }) => card.id === CARD)!.images[0]).toMatchObject({ key: '1-abc', stored: false })
  })
})

describe('storing and deleting', () => {
  it('replaces the file and its key, and leaves nothing else behind', async () => {
    await save(CARD, '1-old')
    writeFileSync(join(dir, `${CARD}.webp`), 'outdated')
    await save(CARD, '1-new')

    expect(keys()).toMatchObject({ [CARD]: '1-new', [ALTERNATE]: null })
    expect(readdirSync(dir)).toEqual([`${CARD}.webp`])
    expect(readFileSync(join(dir, `${CARD}.webp`)).equals(webp())).toBe(true)

    await deleteGermanImage(db, dir, CARD)
    expect(existsSync(join(dir, `${CARD}.webp`))).toBe(false)
    expect(db.select().from(schema.catalogCardImage).where(eq(schema.catalogCardImage.id, CARD)).get()?.germanImageKey).toBeNull()
    await deleteGermanImage(db, dir, CARD)
  })

  it('survives a catalog update', async () => {
    await save(CARD, '1-abc')
    await sync()
    expect(keys()[CARD]).toBe('1-abc')
  })

  it('knows only artworks of the catalog', () => {
    expect([CARD, ALTERNATE, 0, 999].map(id => isCatalogImage(db, id))).toEqual([true, true, false, false])
  })
})

describe('the lists', () => {
  const url = (id: number, key: string) => `/api/catalog/german-images/${id}?v=${key}`

  /** `imageDe` of Dark Magician in every list. */
  function everyList(deckId: string) {
    const deckRow = db.select().from(schema.deck).where(eq(schema.deck.id, deckId)).get()!
    const owner = { handle: 'a', displayName: 'A', bio: null }
    const inCard = (row: { catalogCardId: number }) => row.catalogCardId === CARD
    return searchCatalog(db, parseCardListQuery({ q: 'Dark Magician' })).then(catalog => ({
      catalog: catalog.items[0]!.imageDe,
      picker: searchCatalogCards(db, 'Dark Magician')[0]!.imageDe,
      entry: suggestCatalogMatches(db, parseEntryLine('Dark Magician')!)[0]!.imageDe,
      deck: getDeckDetail(db, USER, deckId).sections.main.find(inCard)!.imageDe,
      cover: loadDeckCovers(db, [deckId]).get(deckId)!.imageDe,
      sharedDeck: buildSharedDeckView(db, deckRow, owner).sections.main.find(inCard)!.imageDe,
      wishlist: listWishlist(db, USER).items[0]!.imageDe,
      publicWishlist: listPublicWishlist(db, USER).items[0]!.imageDe,
      gallery: loadInventoryCardDisplay(db, [CARD]).get(CARD)!.imageDe,
      inventory: listOwnedCards(db, USER).items[0]!.imageDe,
      sharedInventory: listSharedInventory(db, USER, {}).items[0]!.imageDe,
    }))
  }

  it('all have the German image of the standard artwork, or null', async () => {
    addWishlistItem(db, USER, { catalogCardId: CARD, quantity: 1, note: null })
    await addOwnedCard(db, USER, validateInventoryInput({ catalog_card_id: CARD }))
    const { id } = createDeck(db, USER, { name: 'Deck', description: null }, [{ catalogCardId: CARD, section: 'main', quantity: 1 }])

    expect(new Set(Object.values(await everyList(id)))).toEqual(new Set([null]))
    await save(ALTERNATE, '1-alternate')
    expect(new Set(Object.values(await everyList(id)))).toEqual(new Set([null]))
    await save(CARD, '1-standard')
    expect(new Set(Object.values(await everyList(id)))).toEqual(new Set([url(CARD, '1-standard')]))
  })

  it('and the card detail has each artwork\'s, for its large image', async () => {
    await save(ALTERNATE, '1-alternate')
    const images = async () => Object.fromEntries((await getCatalogCardDetail(db, CARD))!.images.map(({ id, imageDe }) => [id, imageDe]))
    expect(await images()).toEqual({ [CARD]: null, [ALTERNATE]: url(ALTERNATE, '1-alternate') })
  })

  it('show a picked artwork in German, and its scan while it has no German image', async () => {
    await addOwnedCard(db, USER, validateInventoryInput({ catalog_card_id: CARD, artwork_id: ALTERNATE }))
    await save(CARD, '1-standard')
    const shown = () => ({
      list: listOwnedCards(db, USER).items[0]!.imageDe,
      tile: loadMostOwnedArtworks(db, eq(schema.ownedCard.userId, USER), [CARD]).get(CARD)!.imageDe,
      shared: listSharedInventory(db, USER, {}).items[0]!.imageDe,
    })

    expect(shown()).toEqual({ list: null, tile: null, shared: null })
    await save(ALTERNATE, '1-alternate')
    const alternate = url(ALTERNATE, '1-alternate')
    expect(shown()).toEqual({ list: alternate, tile: alternate, shared: alternate })
  })
})
