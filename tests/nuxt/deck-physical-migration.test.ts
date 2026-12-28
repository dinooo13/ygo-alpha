// Migration 0020 (#184, ADR 0036): `deck.physical`, NOT NULL DEFAULT true. A
// plain ADD COLUMN, so every deck that exists becomes physical. This runs
// 0000–0019 on an in-memory DB (production's state), seeds two decks that
// share a card, applies 0020 the way the migrator does (then the rest), and
// reads the decks back through the real readers: both are physical and hold
// their copies.

import { readFileSync } from 'node:fs'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { describe, expect, it } from 'vitest'
import * as schema from '../../server/db/schema'
import { getDeckDetail, listDecks } from '../../server/utils/decks'

const MIGRATIONS = './server/db/migrations'
const PHYSICAL_MIGRATION = 20
const DARK_MAGICIAN = 46986414

interface JournalEntry { idx: number, tag: string }

const journal = (JSON.parse(readFileSync(`${MIGRATIONS}/meta/_journal.json`, 'utf8')) as { entries: JournalEntry[] }).entries

function statements(entry: JournalEntry): string[] {
  return readFileSync(`${MIGRATIONS}/${entry.tag}.sql`, 'utf8')
    .split('--> statement-breakpoint')
    .map(statement => statement.trim())
    .filter(statement => statement !== '')
}

function applyMigrations(sqlite: Database.Database, include: (entry: JournalEntry) => boolean) {
  for (const entry of journal.filter(include)) {
    sqlite.exec('BEGIN')
    try {
      for (const statement of statements(entry)) {
        sqlite.prepare(statement).run()
      }
      sqlite.exec('COMMIT')
    }
    catch (error) {
      sqlite.exec('ROLLBACK')
      throw error
    }
  }
}

/** An in-memory DB at 0019 with two decks of user A holding 3 Dark Magician each, of 4 owned. */
function legacyDatabase() {
  const sqlite = new Database(':memory:')
  sqlite.pragma('foreign_keys = ON')
  applyMigrations(sqlite, entry => entry.idx < PHYSICAL_MIGRATION)

  const now = Date.now()
  sqlite.prepare('INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)').run('user-a', 'User A', 'a@example.com', now, now)
  sqlite.prepare('INSERT INTO catalog_card (id, name, type, desc, synced_at) VALUES (?, ?, ?, ?, ?)').run(DARK_MAGICIAN, 'Dark Magician', 'Normal Monster', 'The ultimate wizard.', now)
  sqlite.prepare('INSERT INTO owned_card (id, user_id, catalog_card_id, quantity, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run('owned-1', 'user-a', DARK_MAGICIAN, 4, now, now)
  const deck = sqlite.prepare('INSERT INTO deck (id, user_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
  const deckCard = sqlite.prepare('INSERT INTO deck_card (id, deck_id, catalog_card_id, section, quantity, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
  deck.run('deck-a', 'user-a', 'Deck A', now, now)
  deck.run('deck-b', 'user-a', 'Deck B', now, now)
  deckCard.run('dc-a', 'deck-a', DARK_MAGICIAN, 'main', 3, now, now)
  deckCard.run('dc-b', 'deck-b', DARK_MAGICIAN, 'main', 3, now, now)
  return sqlite
}

describe('migration 0020: physical and virtual decks (ADR 0036)', () => {
  it('is the generated ALTER TABLE, NOT NULL with default true', () => {
    const entry = journal.find(item => item.idx === PHYSICAL_MIGRATION)!
    expect(entry.tag).toBe('0020_deck_physical')
    const sql = statements(entry).map(statement => statement.split('\n').filter(line => !line.startsWith('--')).join('\n').trim())
    expect(sql).toEqual(['ALTER TABLE `deck` ADD `physical` integer DEFAULT true NOT NULL;'])
  })

  it('makes every existing deck physical, so overlapping decks hold their copies', () => {
    const sqlite = legacyDatabase()
    applyMigrations(sqlite, entry => entry.idx === PHYSICAL_MIGRATION)

    expect(sqlite.prepare('SELECT id, physical FROM deck ORDER BY id').all())
      .toEqual([{ id: 'deck-a', physical: 1 }, { id: 'deck-b', physical: 1 }])
    expect(sqlite.pragma('foreign_key_check')).toEqual([])

    // The readers are today's, so they need the later migrations as well.
    applyMigrations(sqlite, entry => entry.idx > PHYSICAL_MIGRATION)
    const db = drizzle(sqlite, { schema })
    const detail = getDeckDetail(db, 'user-a', 'deck-a')
    expect(detail.physical).toBe(true)
    expect(detail.sections.main[0]).toMatchObject({ owned: 4, heldElsewhere: 3, heldBy: [{ deckId: 'deck-b', name: 'Deck B', quantity: 3 }] })

    const list = listDecks(db, 'user-a')
    expect(list.items.map(item => ({ name: item.name, physical: item.physical, missingCount: item.missingCount, inOtherDecksCount: item.inOtherDecksCount })))
      .toEqual(expect.arrayContaining([
        { name: 'Deck A', physical: true, missingCount: 0, inOtherDecksCount: 2 },
        { name: 'Deck B', physical: true, missingCount: 0, inOtherDecksCount: 2 },
      ]))
  })

  it('gives decks created afterwards the default: physical', () => {
    const sqlite = legacyDatabase()
    applyMigrations(sqlite, entry => entry.idx === PHYSICAL_MIGRATION)
    const now = Date.now()
    sqlite.prepare('INSERT INTO deck (id, user_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run('deck-c', 'user-a', 'Deck C', now, now)

    expect(sqlite.prepare('SELECT physical FROM deck WHERE id = ?').get('deck-c')).toEqual({ physical: 1 })
  })
})
