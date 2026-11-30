import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import * as schema from '../../server/db/schema'
import { evaluateDeck } from '../../shared/rule-formats'
import type { DeckCardEntry } from '../../shared/rule-formats'
import { loadCardDataForValidation } from '../../server/utils/deck-validation'
import { BUILTIN_FORMATS } from '../../server/utils/rule-formats'
import masterDuelBanlist from '../../server/utils/master-duel-banlist.json'

const POT_OF_GREED = 55144522
const MAXX_C = 23434538
const DROLL_AND_LOCK_BIRD = 94145021
const REASONING = 58577036
const DARK_MAGICIAN = 46986414

function createTestDb() {
  const sqlite = new Database(':memory:')
  const db = drizzle(sqlite, { schema })
  migrate(db, { migrationsFolder: './server/db/migrations' })
  const now = new Date()
  db.insert(schema.catalogCard).values([
    { id: POT_OF_GREED, name: 'Pot of Greed', type: 'Spell Card', frameType: 'spell', desc: 'Draw 2 cards.', banlistInfo: { ban_tcg: 'Forbidden' }, syncedAt: now },
    { id: MAXX_C, name: 'Maxx "C"', type: 'Effect Monster', frameType: 'effect', desc: 'Draw a card.', banlistInfo: { ban_tcg: 'Forbidden' }, syncedAt: now },
    { id: DROLL_AND_LOCK_BIRD, name: 'Droll & Lock Bird', type: 'Effect Monster', frameType: 'effect', desc: 'No more adding.', banlistInfo: { ban_tcg: 'Limited' }, syncedAt: now },
    { id: REASONING, name: 'Reasoning', type: 'Spell Card', frameType: 'spell', desc: 'Declare a Level.', banlistInfo: { ban_tcg: 'Limited' }, syncedAt: now },
    { id: DARK_MAGICIAN, name: 'Dark Magician', type: 'Normal Monster', frameType: 'normal', desc: 'The ultimate wizard.', syncedAt: now },
  ]).run()
  return db
}

describe('the Master Duel banlist (ADR 0037)', () => {
  it('is the list from 4 Dec 2026: 112 forbidden, 80 limited, 21 semi-limited', () => {
    expect(masterDuelBanlist.forbidden).toHaveLength(112)
    expect(masterDuelBanlist.limited).toHaveLength(80)
    expect(masterDuelBanlist.semiLimited).toHaveLength(21)

    const all = [...masterDuelBanlist.forbidden, ...masterDuelBanlist.limited, ...masterDuelBanlist.semiLimited]
    expect(new Set(all).size).toBe(all.length)
    expect(all.every(id => Number.isInteger(id) && id > 0)).toBe(true)
  })

  it('adds the Master Duel status to the catalog banlist info, keeping the official ones', () => {
    const cards = loadCardDataForValidation(createTestDb(), [POT_OF_GREED, MAXX_C, DROLL_AND_LOCK_BIRD, REASONING, DARK_MAGICIAN])

    // The Edison and Classic Plus lists add their own keys; only Master Duel's is under test.
    expect(cards.get(POT_OF_GREED)!.banlistInfo).toMatchObject({ ban_tcg: 'Forbidden', ban_master_duel: 'Forbidden' })
    expect(cards.get(MAXX_C)!.banlistInfo).toMatchObject({ ban_tcg: 'Forbidden', ban_master_duel: 'Limited' })
    expect(cards.get(DROLL_AND_LOCK_BIRD)!.banlistInfo).toMatchObject({ ban_tcg: 'Limited', ban_master_duel: 'Semi-Limited' })
    expect(cards.get(REASONING)!.banlistInfo).toMatchObject({ ban_tcg: 'Limited' })
    expect(cards.get(REASONING)!.banlistInfo!.ban_master_duel).toBeUndefined()
    expect(cards.get(DARK_MAGICIAN)!.banlistInfo).toBeNull()
  })

  it('caps copies by the Master Duel list, not the TCG list', () => {
    const rules = BUILTIN_FORMATS.find(format => format.id === 'master-duel')!.rules.rules
    const ids = [POT_OF_GREED, MAXX_C, DROLL_AND_LOCK_BIRD, REASONING]
    const deck: DeckCardEntry[] = ids.map(catalogCardId => ({ catalogCardId, section: 'main', quantity: 3 }))
    const result = evaluateDeck(rules, deck, loadCardDataForValidation(createTestDb(), ids))

    expect(result.cards[POT_OF_GREED]!.maxCopies).toBe(0)
    expect(result.cards[MAXX_C]!.maxCopies).toBe(1)
    expect(result.cards[DROLL_AND_LOCK_BIRD]!.maxCopies).toBe(2)
    expect(result.cards[REASONING]!.maxCopies).toBe(3)
    expect(result.cards[MAXX_C]!.reasons).toContainEqual({ kind: 'banlist', source: 'master-duel', raw: 'Limited' })
  })
})
