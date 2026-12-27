// Migration 0022 (#180, ADR 0038): `catalog_card.type_line`, a nullable ADD
// COLUMN. Cards that exist keep their data and have no type line until the
// next catalog sync.

import { readFileSync } from 'node:fs'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'

const MIGRATIONS = './server/db/migrations'
const TYPE_LINE_MIGRATION = 22

const journal = (JSON.parse(readFileSync(`${MIGRATIONS}/meta/_journal.json`, 'utf8')) as { entries: Array<{ idx: number, tag: string }> }).entries

function apply(sqlite: Database.Database, include: (idx: number) => boolean) {
  for (const { tag } of journal.filter(entry => include(entry.idx))) {
    sqlite.exec(readFileSync(`${MIGRATIONS}/${tag}.sql`, 'utf8'))
  }
}

describe('migration 0022: monster type line (ADR 0038)', () => {
  it('leaves existing cards as they are, without a type line', () => {
    const sqlite = new Database(':memory:')
    apply(sqlite, idx => idx < TYPE_LINE_MIGRATION)
    sqlite.prepare('INSERT INTO catalog_card (id, name, type, desc, synced_at) VALUES (?, ?, ?, ?, ?)')
      .run(46986414, 'Dark Magician', 'Normal Monster', 'The ultimate wizard.', 0)

    apply(sqlite, idx => idx === TYPE_LINE_MIGRATION)

    expect(sqlite.prepare('SELECT id, name, type_line FROM catalog_card').all())
      .toEqual([{ id: 46986414, name: 'Dark Magician', type_line: null }])
  })
})
