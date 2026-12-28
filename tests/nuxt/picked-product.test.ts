// The Cardmarket product the user picked for their copies (#229, ADR 0044):
// part of a stack's identity, and a price only while the product fits.
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { and, eq } from 'drizzle-orm'
import Database from 'better-sqlite3'
import { beforeEach, describe, expect, it } from 'vitest'
import * as schema from '../../server/db/schema'
import { PRICE_FIXTURE_DATE } from '../../server/db/fixtures/catalog-fixture'
import { applyAction } from '../../server/utils/assistant-tools'
import { assertProductsShown, loadInventoryValue, productsOfPrinting, withPrices } from '../../server/utils/card-prices'
import { syncCatalog } from '../../server/utils/catalog-sync'
import {
  addOwnedCard,
  addOwnedCardsBulk,
  deleteOwnedCards,
  listOwnedCards,
  moveOwnedCards,
  updateOwnedCard,
  validateInventoryBulkInput,
  validateInventoryInput,
  validateInventoryUpdateInput,
} from '../../server/utils/inventory'
import { listSharedCollection, listSharedInventory } from '../../server/utils/shared-views'
import type { YgoproCard } from '../../server/utils/ygoprodeck'
import { darkMagicianFixture, darkMagicianRenumberedFixture, oddEyesFixture } from './fixtures/ygoprodeck-cards'

const ON = '05:00'
const USER = 'user-a'
const CARD = darkMagicianFixture.id
const RENUMBERED = darkMagicianRenumberedFixture.id
const SDY = { set_code: 'SDY-006', rarity: 'ur' }
const REFUSED = { statusCode: 400, data: { code: 'product_not_found' } }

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
  addOwnedCard(db, user, validateInventoryInput({ catalog_card_id: CARD, ...SDY, ...body }))
const patch = (id: string, body: Record<string, unknown>, user = USER) =>
  updateOwnedCard(db, user, id, validateInventoryUpdateInput(body))
const stacks = () => db.select().from(schema.ownedCard).all()
  .map(({ productId, setCode, rarity, collectionId, quantity }) => ({ productId, setCode, rarity, collectionId, quantity }))
const priced = (setting = ON) => withPrices(db, USER, listOwnedCards(db, USER, { sort: 'name' }).items, { products: true, setting })
const row = (id: string) => priced().items.find(item => item.id === id)! as {
  price: { cents: number, from: boolean } | null, productId: number | null, products: { id: number }[]
}
const offered = (id: string) => row(id).products.map(product => product.id)

function candidates(setCode: string, rarity: string, productIds: number[], cardId = CARD) {
  db.delete(schema.cardmarketCandidate).where(and(
    eq(schema.cardmarketCandidate.cardId, cardId),
    eq(schema.cardmarketCandidate.setCode, setCode),
    eq(schema.cardmarketCandidate.rarity, rarity),
  )).run()
  productIds.forEach(productId => db.insert(schema.cardmarketCandidate).values({ cardId, setCode, rarity, productId }).run())
}

beforeEach(async () => {
  db = createTestDb()
  await sync([darkMagicianFixture, oddEyesFixture])
  const at = new Date()
  db.insert(schema.user).values(['user-a', 'user-b'].map(id => ({ id, name: id, email: `${id}@example.com`, emailVerified: false, createdAt: at, updatedAt: at }))).run()
  db.insert(schema.collection).values(['box-1', 'box-2'].map(id => ({ id, userId: USER, name: id, description: null, createdAt: at, updatedAt: at }))).run()
  db.insert(schema.cardPriceUpdate).values({ startedAt: at, status: 'success', priceDate: PRICE_FIXTURE_DATE }).run()
  // SDY-006: Ultra Rare = 10, 11, 12 (no price today) or 13; Common = 10 or 20;
  // Secret Rare = 30 alone.
  candidates('SDY-006', 'ur', [10, 11, 12, 13])
  candidates('SDY-006', 'c', [10, 20])
  candidates('SDY-006', 'scr', [30])
  db.insert(schema.cardmarketPrice).values([[10, 14619], [11, 92131], [13, 21658], [20, 5], [30, 700]].map(([productId, trendCents]) =>
    ({ productId: productId!, trendCents: trendCents! }))).run()
})

describe('picking a product', () => {
  it('gives the copies its exact price, in the row and in the totals, until it is undone', async () => {
    const { id } = await add({ quantity: 2, collection_id: 'box-1' })
    expect(row(id)).toMatchObject({ price: { cents: 14619, from: true }, productId: null })
    // The cheapest first, without a price last.
    expect(offered(id)).toEqual([10, 13, 11, 12])

    expect(await patch(id, { productId: 11 })).toMatchObject({ id, quantity: 2 })
    expect(row(id)).toMatchObject({ price: { cents: 92131, from: false }, productId: 11 })
    expect(offered(id)).toEqual([10, 13, 11, 12])
    const exact = { cents: 2 * 92131, from: false, unpriced: 0 }
    expect(loadInventoryValue(db, USER)).toEqual({ all: exact, byCollection: new Map([['box-1', exact]]) })

    await patch(id, { productId: null })
    expect(row(id)).toMatchObject({ price: { cents: 14619, from: true }, productId: null })
    expect(loadInventoryValue(db, USER).all).toEqual({ cents: 2 * 14619, from: true, unpriced: 0 })
  })

  it('is only offered where the price is a range', async () => {
    expect(offered((await add({ rarity: 'scr' })).id)).toEqual([])
    expect(offered((await add({ set_code: null })).id)).toEqual([])
    // Without a rarity every product of the set code fits, each once.
    expect(offered((await add({ rarity: null })).id)).toEqual([20, 30, 10, 13, 11, 12])
    // The list doesn't need them.
    expect(withPrices(db, USER, listOwnedCards(db, USER).items, { products: false, setting: ON }).items
      .every(item => 'products' in item && item.products.length === 0)).toBe(true)
  })

  it('tells what Cardmarket says about each product', () => {
    db.update(schema.cardmarketCandidate).set({ addedOn: '2023-04-14', anniversary: true }).where(eq(schema.cardmarketCandidate.productId, 11)).run()
    expect(productsOfPrinting(db, { catalogCardId: CARD, setCode: 'SDY-006', rarity: 'ur' })).toContainEqual(
      { id: 11, cents: 92131, addedOn: '2023-04-14', anniversary: true })
  })

  it.each([['another rarity\'s', 20], ['an unknown', 999]])('refuses %s product and changes nothing', async (_, productId) => {
    const { id } = await add()
    await expect(patch(id, { productId })).rejects.toMatchObject(REFUSED)
    const known = await add({ set_code: null })
    await expect(patch(known.id, { productId: 10 })).rejects.toMatchObject(REFUSED)
    expect(stacks().map(stack => stack.productId)).toEqual([null, null])
  })

  it.each(['x', 1.5, -1, 0, {}])('refuses %j as an id', (productId) => {
    expect(() => validateInventoryUpdateInput({ productId })).toThrow(expect.objectContaining({ statusCode: 400 }))
  })

  it('refuses another user\'s entry', async () => {
    const { id } = await add()
    await expect(patch(id, { productId: 10 }, 'user-b')).rejects.toMatchObject({ statusCode: 404 })
    expect(stacks()[0]!.productId).toBeNull()
  })

  it('can be for some of the copies: they become an entry of their own, and join again', async () => {
    const { id } = await add({ quantity: 3, note: 'Ordner' })
    const picked = await patch(id, { productId: 11, copies: 1 })
    expect(picked).toMatchObject({ quantity: 1, note: null })
    expect(picked.id).not.toBe(id)
    expect(row(id)).toMatchObject({ quantity: 2, note: 'Ordner', productId: null, price: { from: true } })

    expect((await patch(id, { productId: 11, copies: 1 })).id).toBe(picked.id)
    // All of what is left joins, with its note.
    expect(await patch(id, { productId: 11, copies: 1 })).toMatchObject({ id: picked.id, quantity: 3, note: 'Ordner' })
    expect(stacks()).toHaveLength(1)
  })

  it('refuses more copies than there are, and copies next to a quantity or a note', async () => {
    const { id } = await add({ quantity: 2 })
    await expect(patch(id, { productId: 11, copies: 3 })).rejects.toMatchObject({ data: { code: 'move_quantity_exceeds', params: { max: 2 } } })
    expect(() => validateInventoryUpdateInput({ productId: 11, copies: 1, quantity: 1 })).toThrow(expect.objectContaining({ statusCode: 400 }))
    expect(() => validateInventoryUpdateInput({ productId: 11, copies: 1, note: 'signiert' })).toThrow(expect.objectContaining({ statusCode: 400 }))
    expect(() => validateInventoryUpdateInput({ copies: 0 })).toThrow(expect.objectContaining({ statusCode: 400 }))
    expect(stacks()).toHaveLength(1)
  })
})

describe('entries that differ only in the product', () => {
  it('stay apart, and merge when they get the same one', async () => {
    const first = await add({ quantity: 2 })
    await patch(first.id, { productId: 11 })
    const second = await add({ quantity: 3 })
    await patch(second.id, { productId: 13 })
    expect(stacks()).toHaveLength(2)
    expect(await patch(second.id, { productId: 11 })).toMatchObject({ id: first.id, quantity: 5 })
    expect(stacks()).toMatchObject([{ productId: 11, quantity: 5 }])
  })

  it('move with their pick, split or whole, and only join their own', async () => {
    const { id } = await add({ quantity: 3 })
    await patch(id, { productId: 11 })
    await add({ collection_id: 'box-1' })

    moveOwnedCards(db, USER, [{ ownedCardId: id, quantity: 1, toCollectionId: 'box-1' }])
    moveOwnedCards(db, USER, [{ ownedCardId: id, quantity: null, toCollectionId: 'box-1' }])
    expect(stacks().map(stack => [stack.collectionId, stack.productId, stack.quantity])).toEqual([['box-1', null, 1], ['box-1', 11, 3]])
  })

  it('are deleted one by one', async () => {
    const { id } = await add()
    await patch(id, { productId: 11 })
    await add()
    deleteOwnedCards(db, USER, [id])
    expect(stacks()).toMatchObject([{ productId: null }])
  })
})

describe('new copies of a printing with a pick', () => {
  it('are not picked, whichever way they come: nobody looked at them', async () => {
    const { id } = await add({ quantity: 2 })
    await patch(id, { productId: 11 })

    // A named product is ignored, too.
    await add({ product_id: 11, productId: 11 })
    const items = [{ catalogCardId: CARD, setCode: 'SDY-006', rarity: 'ur', quantity: 1, productId: 11 }]
    await addOwnedCardsBulk(db, USER, validateInventoryBulkInput(db, USER, { items }))
    db.insert(schema.assistantConversation).values({ id: 'chat', userId: USER, title: '', createdAt: new Date(), updatedAt: new Date() }).run()
    db.insert(schema.assistantMessage).values({ id: 'message', conversationId: 'chat', role: 'assistant', content: '', createdAt: new Date() }).run()
    db.insert(schema.assistantAction).values({
      id: 'action', userId: USER, conversationId: 'chat', messageId: 'message', kind: 'add_to_inventory', payload: { items }, summary: '', status: 'pending', createdAt: new Date(),
    }).run()
    expect(await applyAction(db, USER, 'action')).toMatchObject({ status: 'applied' })

    expect(stacks().map(stack => [stack.productId, stack.quantity])).toEqual([[11, 2], [null, 3]])
  })

  it('from the entry\'s own stepper are', async () => {
    const { id } = await add()
    await patch(id, { productId: 11 })
    await patch(id, { quantity: 4 })
    expect(stacks()).toMatchObject([{ productId: 11, quantity: 4 }])
  })
})

describe('price updates', () => {
  it('that drop the product or its price show the range, keep the pick, and bring it back', async () => {
    const { id } = await add()
    await patch(id, { productId: 11 })

    candidates('SDY-006', 'ur', [10, 13])
    expect(row(id)).toMatchObject({ price: { cents: 14619, from: true }, productId: 11 })
    expect(offered(id)).toEqual([10, 13])
    // Other edits leave the pick alone meanwhile.
    await patch(id, { quantity: 2, note: 'x', setCode: 'SDY-006', rarity: 'ur' })
    expect(row(id).productId).toBe(11)

    candidates('SDY-006', 'ur', [10, 11, 13])
    db.delete(schema.cardmarketPrice).where(eq(schema.cardmarketPrice.productId, 11)).run()
    expect(row(id)).toMatchObject({ price: { cents: 14619, from: true }, productId: 11 })

    db.insert(schema.cardmarketPrice).values({ productId: 11, trendCents: 90000 }).run()
    expect(row(id).price).toEqual({ cents: 90000, from: false })
  })

  it('that leave one other product don\'t show its price as the exact one', async () => {
    const { id } = await add()
    await patch(id, { productId: 11 })
    candidates('SDY-006', 'ur', [10])
    expect(row(id)).toMatchObject({ price: { cents: 14619, from: true }, productId: 11 })
    expect(offered(id)).toEqual([10])
    expect(loadInventoryValue(db, USER).all.from).toBe(true)

    candidates('SDY-006', 'ur', [])
    candidates('SDY-006', '', [])
    expect(row(id)).toMatchObject({ price: null, productId: 11, products: [] })
    await patch(id, { productId: null })
    expect(row(id).productId).toBeNull()
  })
})

describe('another printing or card for a picked entry', () => {
  it('keeps the pick where it fits as well, and forgets it for good where it doesn\'t', async () => {
    const { id } = await add()
    await patch(id, { productId: 10 })
    await patch(id, { rarity: 'c' })
    expect(row(id)).toMatchObject({ productId: 10, price: { cents: 14619, from: false } })
    await patch(id, { rarity: 'scr' })
    expect(row(id)).toMatchObject({ productId: null, price: { cents: 700, from: false } })
    await patch(id, { rarity: 'ur' })
    expect(row(id)).toMatchObject({ productId: null, price: { from: true } })
  })

  it.each([['no set code', { setCode: null }], ['another card', { catalogCardId: oddEyesFixture.id }]])('forgets it with %s', async (_, body) => {
    const { id } = await add()
    await patch(id, { productId: 10 })
    await patch(id, body)
    expect(stacks()[0]!.productId).toBeNull()
  })

  it('takes a product of the new printing in the same edit, and only of that one', async () => {
    const { id } = await add()
    await expect(patch(id, { rarity: 'c', productId: 11 })).rejects.toMatchObject(REFUSED)
    await patch(id, { rarity: 'c', productId: 20 })
    expect(row(id).price).toEqual({ cents: 5, from: false })
  })

  it('joins the entry that is there once the pick is gone', async () => {
    const there = await add({ rarity: 'scr' })
    const { id } = await add()
    await patch(id, { productId: 11 })
    expect(await patch(id, { rarity: 'scr' })).toMatchObject({ id: there.id, quantity: 2 })
  })

  it('stays with a renumbered card, and has its price once the products of the new one are known', async () => {
    const { id } = await add()
    await patch(id, { productId: 11 })
    await sync([darkMagicianRenumberedFixture, oddEyesFixture])
    expect(row(id)).toMatchObject({ catalogCardId: RENUMBERED, setCode: 'SDY-006', productId: 11, price: null })
    candidates('SDY-006', 'ur', [10, 11], RENUMBERED)
    expect(row(id).price).toEqual({ cents: 92131, from: false })
  })
})

describe('who sees it', () => {
  it('nobody while prices are off, and the pick stays', async () => {
    const { id } = await add()
    await patch(id, { productId: 11 })
    const { priceDate, items } = priced('')
    expect(priceDate).toBeNull()
    expect(items[0]).toMatchObject({ id, price: null })
    expect(items[0]).not.toHaveProperty('productId')
    expect(items[0]).not.toHaveProperty('products')
    expect(() => assertProductsShown(db, '')).toThrow(expect.objectContaining(REFUSED))
    expect(() => assertProductsShown(db, ON)).not.toThrow()
    expect(row(id).productId).toBe(11)
  })

  it('no answer to a write', async () => {
    const { id, ...created } = await add({ quantity: 2 })
    const { items: moved } = moveOwnedCards(db, USER, [{ ownedCardId: id, quantity: 1, toCollectionId: 'box-1' }])
    const answers = [created, await patch(id, { productId: 11 }), moved, listOwnedCards(db, USER)]
    expect(JSON.stringify(answers)).not.toMatch(/product/i)
  })

  it('no visitor of a shared page', async () => {
    const { id } = await add({ collection_id: 'box-1' })
    await patch(id, { productId: 11 })
    await add({ collection_id: 'box-1' })
    const pages = [listSharedInventory(db, USER, {}), listSharedCollection(db, USER, 'box-1', {})]
    // One tile for all copies of the card, as before.
    expect(pages.map(page => page.items.map(item => item.quantity))).toEqual([[2], [2]])
    expect(JSON.stringify(pages)).not.toMatch(/product|cents|92131/i)
  })
})
