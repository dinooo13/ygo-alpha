import Database from 'better-sqlite3'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { beforeEach, describe, expect, it } from 'vitest'
import * as schema from '../../server/db/schema'
import { loadDashboard } from '../../server/utils/dashboard'
import { createDeck, getDeckDetail, listDecks } from '../../server/utils/decks'
import type { DeckCardInput } from '../../server/utils/decks'
import { createRuleFormat } from '../../server/utils/rule-formats'
import { addParticipant, createTournament, registerParticipantDeck } from '../../server/utils/tournaments'
import { addWishlistItem } from '../../server/utils/wishlist'
import { missingCards } from '../../app/utils/deck-shortfall'

const ON = '05:00'
const [DM, KURIBOH, RAIGEKI, VEILER, GREED, SKULL] = [1, 2, 3, 4, 5, 6] as const

function createDb() {
  const sqlite = new Database(':memory:')
  sqlite.pragma('foreign_keys = ON')
  const db = drizzle(sqlite, { schema })
  migrate(db, { migrationsFolder: './server/db/migrations' })
  const now = new Date()
  db.insert(schema.user).values(['anna', 'ben'].map(id => ({ id, name: id, email: `${id}@example.com`, createdAt: now, updatedAt: now }))).run()
  db.insert(schema.catalogCard).values([DM, KURIBOH, RAIGEKI, VEILER, GREED, SKULL].map(id => ({
    id, name: `Card ${id}`, type: 'Effect Monster', desc: '', syncedAt: now,
  }))).run()
  // DM: 9.00 or 2.50 €. Kuriboh: 0.05 €. Raigeki: a product without a price.
  // Greed: 1.00 €, and a second product without a price.
  db.insert(schema.cardmarketCandidate).values([
    { cardId: DM, setCode: 'A-001', rarity: 'ur', productId: 10 },
    { cardId: DM, setCode: 'B-001', rarity: 'c', productId: 11 },
    { cardId: KURIBOH, setCode: 'A-002', rarity: 'c', productId: 20 },
    { cardId: RAIGEKI, setCode: 'A-003', rarity: 'ur', productId: 30 },
    { cardId: GREED, setCode: 'A-005', rarity: 'r', productId: 50 },
    { cardId: GREED, setCode: 'A-005', rarity: 'r', productId: 51 },
  ]).run()
  db.insert(schema.cardmarketPrice).values([
    { productId: 10, trendCents: 900 },
    { productId: 11, trendCents: 250 },
    { productId: 20, trendCents: 5 },
    { productId: 50, trendCents: 100 },
  ]).run()
  db.insert(schema.cardPriceUpdate).values({ startedAt: now, status: 'success', priceDate: '2026-12-01' }).run()
  return db
}

describe('the dashboard', () => {
  let db: ReturnType<typeof createDb>
  let nextId = 0
  let clock = 0
  beforeEach(() => {
    db = createDb()
    clock = 0
  })

  const load = (setting = ON) => loadDashboard(db, 'anna', setting)

  function own(catalogCardId: number, quantity: number, stack: Partial<typeof schema.ownedCard.$inferInsert> = {}) {
    db.insert(schema.ownedCard).values({
      id: `stack-${nextId++}`, userId: 'anna', catalogCardId, quantity, createdAt: new Date(), updatedAt: new Date(), ...stack,
    }).run()
  }

  /** A deck of `[card, copies]`; each call is a newer deck. */
  function build(name: string, cards: Array<[number, number, DeckCardInput['section']?]>, options: { physical?: boolean, formatId?: string, userId?: string } = {}) {
    const { userId = 'anna', ...rest } = options
    const { id } = createDeck(db, userId, { name, description: null, ...rest },
      cards.map(([catalogCardId, quantity, section = 'main']) => ({ catalogCardId, quantity, section })))
    db.update(schema.deck).set({ updatedAt: new Date(1_000_000 * ++clock) }).where(eq(schema.deck.id, id)).run()
    return id
  }

  it('is all zeros for a new account', () => {
    expect(load()).toEqual({
      priceDate: '2026-12-01',
      inventory: { count: 0, value: { cents: 0, from: false, unpriced: 0 } },
      decks: { total: 0, withFormat: 0, legal: 0, physical: 0, incomplete: 0, recent: [] },
      missing: { copies: 0, cards: 0, items: [] },
      topCards: [],
      tournaments: { total: 0, current: null },
    })
  })

  describe('missing cards', () => {
    /** What the deck page says a deck lacks, per card. */
    const onDeckPage = (deckId: string) => {
      const detail = getDeckDetail(db, 'anna', deckId)
      return Object.fromEntries(missingCards(detail.sections, () => false, detail.physical).map(card => [card.catalogCardId, card.missing]))
    }
    const missing = () => load().missing.items.map(({ catalogCardId, missing, decks }) => ({ catalogCardId, missing, decks }))

    it('is what the deck page says for a card only one deck plays, side deck included', () => {
      own(DM, 1)
      const id = build('Magier', [[DM, 3], [KURIBOH, 1], [KURIBOH, 1, 'side']])
      expect(onDeckPage(id)).toEqual({ [DM]: 2, [KURIBOH]: 2 })
      expect(missing()).toEqual([
        { catalogCardId: DM, missing: 2, decks: ['Magier'] },
        { catalogCardId: KURIBOH, missing: 2, decks: ['Magier'] },
      ])
      expect(load().missing).toMatchObject({ copies: 4, cards: 2 })
    })

    it('counts a shortage two decks share once, though both decks show it', () => {
      own(DM, 3)
      const old = build('Alt', [[DM, 3]])
      const recent = build('Neu', [[DM, 3]])
      expect(onDeckPage(old)).toEqual({ [DM]: 3 })
      expect(onDeckPage(recent)).toEqual({ [DM]: 3 })
      // Three more copies serve both, not six.
      expect(missing()).toEqual([{ catalogCardId: DM, missing: 3, decks: ['Neu', 'Alt'] }])
      expect(load().missing.copies).toBe(3)
      expect(load().decks).toMatchObject({ physical: 2, incomplete: 2 })
    })

    it('is never less than what one deck misses', () => {
      own(DM, 1)
      own(KURIBOH, 4)
      const decks = [
        build('A', [[DM, 3], [KURIBOH, 1]]),
        build('B', [[DM, 2], [KURIBOH, 3]]),
        build('C', [[DM, 1], [KURIBOH, 2]]),
      ]
      const total = new Map(missing().map(card => [card.catalogCardId, card.missing]))
      expect(total).toEqual(new Map([[KURIBOH, 2], [DM, 5]]))
      for (const id of decks) {
        for (const [card, copies] of Object.entries(onDeckPage(id))) {
          expect(total.get(Number(card))).toBeGreaterThanOrEqual(copies)
        }
      }
    })

    it('ignores virtual decks and other people\'s', () => {
      own(DM, 3)
      build('Virtuell', [[DM, 3], [RAIGEKI, 3]], { physical: false })
      build('Fremd', [[DM, 3], [RAIGEKI, 3]], { userId: 'ben' })
      build('Gebaut', [[DM, 3]])
      expect(load()).toMatchObject({
        decks: { total: 2, physical: 1, incomplete: 0 },
        missing: { copies: 0, cards: 0, items: [] },
      })
    })

    it('lists five at most, the last updated deck\'s first, and counts all', () => {
      build('Alt', [[DM, 1], [KURIBOH, 1], [RAIGEKI, 1], [VEILER, 1], [GREED, 1]])
      build('Neu', [[SKULL, 2]])
      const { missing } = load()
      expect(missing).toMatchObject({ copies: 7, cards: 6 })
      expect(missing.items).toHaveLength(5)
      expect(missing.items[0]).toMatchObject({ catalogCardId: SKULL, decks: ['Neu'] })
    })

    it('has the lowest price of the card\'s products, null without one, and what is on the wishlist', () => {
      build('Deck', [[DM, 1], [KURIBOH, 1], [RAIGEKI, 1], [VEILER, 1]])
      addWishlistItem(db, 'anna', { catalogCardId: RAIGEKI, quantity: 1, note: null })
      addWishlistItem(db, 'ben', { catalogCardId: DM, quantity: 1, note: null })
      expect(load().missing.items.map(({ catalogCardId, price, wishlisted }) => ({ catalogCardId, price, wishlisted }))).toEqual([
        { catalogCardId: DM, price: { cents: 250, from: true }, wishlisted: false },
        { catalogCardId: KURIBOH, price: { cents: 5, from: false }, wishlisted: false },
        { catalogCardId: RAIGEKI, price: null, wishlisted: true },
        { catalogCardId: VEILER, price: null, wishlisted: false },
      ])
    })

    it('has the price the card has in the inventory when one of its products has none', () => {
      own(GREED, 1, { setCode: 'A-005', rarity: 'r' })
      build('Deck', [[GREED, 3]])
      const { missing, topCards } = load()
      expect(missing.items[0]!.price).toEqual({ cents: 100, from: true })
      expect(topCards[0]!.price).toEqual(missing.items[0]!.price)
    })
  })

  it('has the last three decks with the deck list\'s numbers, and counts the legal ones', () => {
    own(DM, 3)
    const { id: formatId } = createRuleFormat(db, 'anna', {
      name: 'Klein', description: null, rules: { rules: [{ kind: 'copies', maxCopies: 3 }] },
    })
    build('Ältestes', [[DM, 1]])
    build('Legal', [[DM, 2]], { formatId })
    build('Zu viele', [[DM, 4]], { formatId })
    build('Leer', [])
    const { decks } = load()
    expect(decks).toMatchObject({ total: 4, withFormat: 2, legal: 1, physical: 3, incomplete: 3 })
    expect(decks.recent.map(deck => deck.name)).toEqual(['Leer', 'Zu viele', 'Legal'])
    const listed = new Map(listDecks(db, 'anna').items.map(item => [item.id, item]))
    for (const deck of decks.recent) {
      expect(listed.get(deck.id)).toMatchObject(deck)
    }
  })

  describe('prices', () => {
    beforeEach(() => {
      const now = new Date()
      db.insert(schema.collection).values({ id: 'binder', userId: 'anna', name: 'Ordner', createdAt: now, updatedAt: now }).run()
      own(DM, 2, { setCode: 'A-001', rarity: 'ur' })
      own(DM, 1, { setCode: 'A-001', rarity: 'ur', collectionId: 'binder' })
      own(DM, 1, { setCode: 'B-001', rarity: 'c' })
      own(KURIBOH, 10, { setCode: 'A-002', rarity: 'c' })
      own(RAIGEKI, 1, { setCode: 'A-003', rarity: 'ur' })
      own(VEILER, 1)
    })

    it('lists the most expensive printings, each once, without the ones that have no price', () => {
      expect(load().topCards.map(({ catalogCardId, setCode, rarity, price }) => [catalogCardId, setCode, rarity, price.cents])).toEqual([
        [DM, 'A-001', 'ur', 900],
        [DM, 'B-001', 'c', 250],
        [KURIBOH, 'A-002', 'c', 5],
      ])
    })

    it('has the value of all copies', () => {
      expect(load().inventory).toEqual({ count: 16, value: { cents: 3 * 900 + 250 + 10 * 5, from: false, unpriced: 2 } })
    })

    it('sends none while prices are off', () => {
      build('Deck', [[KURIBOH, 11]])
      const dashboard = load('')
      expect(dashboard).toMatchObject({ priceDate: null, inventory: { count: 16, value: null }, topCards: [] })
      expect(dashboard.missing.items).toMatchObject([{ catalogCardId: KURIBOH, missing: 1, price: null }])
    })
  })

  it('shows a tournament that isn\'t finished, with the user\'s deck', () => {
    const input = { description: null, formatId: null, pairingSystem: 'swiss', scoring: 'games', byeScoring: 'none', plannedRounds: null } as const
    const { id } = createTournament(db, 'ben', { ...input, name: 'Freitag', includeSelf: false })
    expect(load().tournaments).toEqual({ total: 0, current: null })

    const { participants } = addParticipant(db, 'ben', id, { email: 'anna@example.com', name: null })
    const current = { id, name: 'Freitag', status: 'registration', round: 0, plannedRounds: null, deckName: null }
    expect(load().tournaments).toEqual({ total: 1, current })

    registerParticipantDeck(db, 'anna', id, participants[0]!.id, build('Magier', [[DM, 3]]))
    expect(load().tournaments.current).toEqual({ ...current, deckName: 'Magier' })

    db.update(schema.tournament).set({ status: 'finished' }).run()
    expect(load().tournaments).toEqual({ total: 1, current: null })
  })
})
