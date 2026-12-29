import Database from 'better-sqlite3'
import { eq, isNull } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  CATALOG_FIXTURE_ALIAS_ARTWORK_ID,
  CATALOG_FIXTURE_IDS,
  CATALOG_FIXTURE_RETIRED_IDS,
  seedCatalogFixture,
} from '../../server/db/fixtures/catalog-fixture'
import * as schema from '../../server/db/schema'
import { applyCatalogRetirement } from '../../server/utils/catalog-retire'
import {
  exportInventory,
  importInventory,
  parseImportRequestBody,
  parseImportText,
  planInventoryImport,
  readImportBody,
} from '../../server/utils/inventory-file'
import { CsvOpenQuoteError, csvCellText, INVENTORY_FILE_COLUMNS, INVENTORY_IMPORT_MAX_BYTES, INVENTORY_IMPORT_MAX_ROWS, readCsv, writeCsv } from '../../shared/inventory-file'
import { normalizeRarity, RARITIES } from '../../shared/rarity'

// The inventory as a CSV file (#238, ADR 0048).

const { darkMagician, blueEyesWhiteDragon, potOfGreed, mirrorForce } = CATALOG_FIXTURE_IDS

function createTestDb() {
  const sqlite = new Database(':memory:')
  sqlite.pragma('foreign_keys = ON')
  const db = drizzle(sqlite, { schema })
  migrate(db, { migrationsFolder: './server/db/migrations' })
  return db
}

let db: ReturnType<typeof createTestDb>

function addUser(id: string) {
  const now = new Date()
  db.insert(schema.user).values({ id, name: id, email: `${id}@example.com`, emailVerified: false, createdAt: now, updatedAt: now }).run()
}

function addCollection(userId: string, name: string): string {
  const id = `${userId}-${name}`
  db.insert(schema.collection).values({ id, userId, name, createdAt: new Date(), updatedAt: new Date() }).run()
  return id
}

type Entry = Partial<typeof schema.ownedCard.$inferInsert>

let nextId = 0
function own(userId: string, catalogCardId: number, entry: Entry = {}): string {
  const id = `row-${nextId++}`
  const then = new Date('2026-01-01')
  db.insert(schema.ownedCard).values({ id, userId, catalogCardId, quantity: 1, createdAt: then, updatedAt: then, ...entry }).run()
  return id
}

/** What a user owns, without ids and dates, in a fixed order. */
function inventoryOf(userId: string) {
  return db
    .select({
      card: schema.ownedCard.catalogCardId,
      setCode: schema.ownedCard.setCode,
      rarity: schema.ownedCard.rarity,
      artworkId: schema.ownedCard.artworkId,
      productId: schema.ownedCard.productId,
      collection: schema.collection.name,
      quantity: schema.ownedCard.quantity,
      note: schema.ownedCard.note,
    })
    .from(schema.ownedCard)
    .leftJoin(schema.collection, eq(schema.ownedCard.collectionId, schema.collection.id))
    .where(eq(schema.ownedCard.userId, userId))
    .all()
    .map(row => JSON.stringify(row))
    .sort()
}

const HEADER = INVENTORY_FILE_COLUMNS.join(',')

/** A file with one line per entry; only the columns a test cares about. */
function file(...entries: Array<Partial<Record<typeof INVENTORY_FILE_COLUMNS[number], string | number>>>): string {
  return writeCsv([
    [...INVENTORY_FILE_COLUMNS],
    ...entries.map(entry => INVENTORY_FILE_COLUMNS.map(column => entry[column] ?? (column === 'quantity' ? 1 : null))),
  ])
}

const preview = (text: string, userId = 'user-a') => planInventoryImport(db, userId, text).preview

function runImport(text: string, updateDifferent = false, userId = 'user-a') {
  return importInventory(db, userId, { text, token: preview(text, userId).token, updateDifferent })
}

beforeEach(() => {
  db = createTestDb()
  addUser('user-a')
  addUser('user-b')
  seedCatalogFixture(db)
})

describe('the CSV format', () => {
  const awkward = [
    'plain', '', 'a,b;c\td', '"quoted"', 'two\nlines', 'Ümläute 遊戯', ' spaces ', '\'', '\'quoted\'',
    '=1+1', '+49', '-5', '@Ignister', '\'=1+1', '\'\'-x', ' =1', '＝1', 'a=1', '=HYPERLINK("http://x";"y")',
  ]

  it.each([',', ';', '\t'] as const)('brings every text back, separated by %j', (delimiter) => {
    const text = writeCsv([['a', 'b', 'c'], ...awkward.map(value => ['x', value, 1])], delimiter)

    expect(readCsv(text).slice(1).map(({ cells }) => cells.map(csvCellText))).toEqual(awkward.map(value => ['x', value, '1']))
  })

  it.each(['=1+1', '+49', '-5', '@SUM(1)', ' =1', '\t=1', '\'=1', '＝1'])('never writes %j as a formula', (value) => {
    expect(writeCsv([[value]]).replace(/^\uFEFF"?/, '')).toMatch(/^'/)
  })

  it('counts lines like a text editor and leaves out empty ones', () => {
    expect(readCsv('a,b\r\n"1\n2",x\n\n,\r3,y')).toEqual([
      { line: 1, cells: ['a', 'b'] },
      { line: 2, cells: ['1\n2', 'x'] },
      { line: 6, cells: ['3', 'y'] },
    ])
  })

  it('stops at the most records asked for', () => {
    expect(readCsv('a\nb\nc', 2)).toHaveLength(2)
  })

  it('names the line of a quote that is never closed', () => {
    expect(() => readCsv('a,b\n1,2\n"3,4\n5,6')).toThrow(expect.objectContaining({ line: 3 }))
    expect(() => readCsv('"')).toThrow(CsvOpenQuoteError)
  })
})

describe('a quote that is closed in the middle of a cell', () => {
  it('is an error, because it was opened on an earlier line and swallowed the ones between', () => {
    const text = 'a,note\r\n1,"Binder\r\n2,\r\n3,"Box"\r\n'

    expect(() => readCsv(text)).toThrow(expect.objectContaining({ line: 2 }))
    expect(() => readCsv(text)).toThrow(CsvOpenQuoteError)
    expect(readCsv('a,b\n"1" ,2').at(-1)!.cells).toEqual(['1 ', '2'])
  })
})

it('finds the delimiter in the first line that has text', () => {
  expect(readCsv('\uFEFF\r\n \r\na;b,c;d\r\n').map(({ line, cells }) => [line, cells])).toEqual([[3, ['a', 'b,c', 'd']]])
})

describe('exportInventory', () => {
  it('has every entry of the user and nobody else\'s', () => {
    const box = addCollection('user-a', 'Box 1')
    own('user-a', darkMagician, { setCode: 'LOB-005', rarity: 'ur', artworkId: CATALOG_FIXTURE_ALIAS_ARTWORK_ID, productId: 7, collectionId: box, quantity: 3, note: '=1+1' })
    own('user-a', potOfGreed)
    own('user-b', mirrorForce)

    expect(exportInventory(db, 'user-a', { cardLocale: 'en', uiLocale: 'en' })).toBe([
      `\uFEFF${HEADER}`,
      `${darkMagician},Dark Magician,LOB-005,ur,${CATALOG_FIXTURE_ALIAS_ARTWORK_ID},7,Box 1,3,'=1+1`,
      `${potOfGreed},Pot of Greed,,,,,,1,`,
      '',
    ].join('\r\n'))
  })

  it('names the cards in the card language and separates with ";" for a German Excel', () => {
    own('user-a', darkMagician)

    expect(exportInventory(db, 'user-a', { cardLocale: 'de', uiLocale: 'de' })).toContain(`${darkMagician};Dunkler Magier;`)
  })

  it('writes rarities the import reads back', () => {
    for (const { key, abbr, name } of RARITIES) {
      expect([key, normalizeRarity(abbr), normalizeRarity(name)]).toEqual([key, key, key])
    }
  })
})

describe('the round trip', () => {
  function fullInventory() {
    const box = addCollection('user-a', 'Box 1; "alt", Ä')
    const formula = addCollection('user-a', '=Binder')
    own('user-a', darkMagician, { quantity: 2 })
    own('user-a', darkMagician, { collectionId: box })
    own('user-a', darkMagician, { artworkId: CATALOG_FIXTURE_ALIAS_ARTWORK_ID, quantity: 3 })
    own('user-a', darkMagician, { rarity: 'qcscr' })
    own('user-a', blueEyesWhiteDragon, { setCode: 'LOB-001', rarity: 'ur' })
    own('user-a', blueEyesWhiteDragon, { setCode: 'LOB-001', rarity: 'ur', productId: 123456 })
    own('user-a', potOfGreed, { collectionId: formula, note: 'Zeile 1\nZeile 2; "x"', quantity: 1200 })
    own('user-a', potOfGreed, { note: '-3 °C' })
    // The catalog has dropped these since they were picked.
    own('user-a', mirrorForce, { setCode: 'OLD-EN001', rarity: 'c' })
    own('user-a', mirrorForce, { artworkId: 999_999_999 })
  }

  it.each(['de', 'en'] as const)('gives an empty account the same inventory (%s)', (locale) => {
    fullInventory()
    const text = exportInventory(db, 'user-a', { cardLocale: locale, uiLocale: locale })

    expect(preview(text, 'user-b')).toMatchObject({
      added: { total: 10 }, addedCopies: 1212, different: { total: 0 }, same: 0, notInFile: 0,
      newCollections: expect.arrayContaining(['Box 1; "alt", Ä', '=Binder']), problems: { total: 0 },
    })
    expect(runImport(text, false, 'user-b')).toEqual({ added: 10, updated: 0 })
    expect(inventoryOf('user-b')).toEqual(inventoryOf('user-a'))
    // Someone else's collections are never used, and new ones are private.
    const collections = db.select().from(schema.collection).where(eq(schema.collection.userId, 'user-b')).all()
    expect(collections.map(({ name, visibility }) => [name, visibility]).sort()).toEqual([['=Binder', 'private'], ['Box 1; "alt", Ä', 'private']])
  })

  it('changes nothing in the account it came from, however often', () => {
    fullInventory()
    const before = db.select().from(schema.ownedCard).all()
    const text = exportInventory(db, 'user-a', { cardLocale: 'de', uiLocale: 'de' })

    expect(preview(text)).toMatchObject({ added: { total: 0 }, different: { total: 0 }, same: 10, notInFile: 0, newCollections: [] })
    expect(runImport(text, true)).toEqual({ added: 0, updated: 0 })
    expect(db.select().from(schema.ownedCard).all()).toEqual(before)
  })

  it('takes rows that are the same entry as one', () => {
    // What deleting the collection "Box" leaves behind (ON DELETE SET NULL).
    const box = addCollection('user-a', 'Box')
    own('user-a', darkMagician, { quantity: 3, note: 'loose' })
    own('user-a', darkMagician, { quantity: 2, note: 'boxed', collectionId: box })
    db.delete(schema.collection).where(eq(schema.collection.id, box)).run()
    const text = exportInventory(db, 'user-a', { cardLocale: 'en', uiLocale: 'en' })

    expect(readCsv(text)).toHaveLength(2)
    expect(preview(text)).toMatchObject({ added: { total: 0 }, different: { total: 0 }, same: 1, notInFile: 0 })
    expect(runImport(text, true)).toEqual({ added: 0, updated: 0 })
    expect(inventoryOf('user-a')).toHaveLength(2)

    const edited = text.replace(',5,', ',6,')
    expect(preview(edited).different.items).toMatchObject([{ ownedQuantity: 5, quantity: 6, note: 'same' }])
    expect(runImport(edited, true)).toEqual({ added: 0, updated: 1 })
    expect(db.select().from(schema.ownedCard).all()).toMatchObject([{ quantity: 6, note: 'loose\nboxed' }])
    expect(exportInventory(db, 'user-a', { cardLocale: 'en', uiLocale: 'en' })).toBe(edited)
  })

  it('writes hundreds of entries', () => {
    for (let index = 0; index < 1100; index += 1) {
      own('user-a', potOfGreed, { productId: index + 1, note: `Nr. ${index}` })
    }
    const text = exportInventory(db, 'user-a', { cardLocale: 'en', uiLocale: 'en' })

    expect(preview(text, 'user-b').added).toMatchObject({ total: 1100, items: { length: 100 } })
    expect(runImport(text, false, 'user-b')).toEqual({ added: 1100, updated: 0 })
    expect(inventoryOf('user-b')).toEqual(inventoryOf('user-a'))
  })

  it('still means the same entry when its artwork has become the standard one', () => {
    own('user-a', darkMagician, { artworkId: darkMagician })
    const text = exportInventory(db, 'user-a', { cardLocale: 'en', uiLocale: 'en' })

    expect(preview(text)).toMatchObject({ added: { total: 0 }, same: 1 })
    expect(preview(file({ card_id: darkMagician, artwork_id: darkMagician, quantity: 2 })).different.items).toMatchObject([{ artworkNumber: null }])
  })
})

describe('importing into an inventory that has entries', () => {
  it('leaves entries that differ alone, unless told to take the file\'s state', () => {
    const magician = own('user-a', darkMagician, { quantity: 2, note: 'old' })
    own('user-a', mirrorForce)
    const text = file({ card_id: darkMagician, quantity: 5 }, { card_id: potOfGreed, quantity: 3 })

    expect(preview(text)).toMatchObject({
      added: { total: 1, items: [{ name: 'Pot of Greed', quantity: 3 }] },
      different: { total: 1, items: [{ name: 'Dark Magician', ownedQuantity: 2, quantity: 5, note: 'removed' }] },
      notInFile: 1,
    })
    const row = () => db.select().from(schema.ownedCard).where(eq(schema.ownedCard.id, magician)).get()

    expect(runImport(text)).toEqual({ added: 1, updated: 0 })
    expect(row()).toMatchObject({ quantity: 2, note: 'old' })
    expect(runImport(text, true)).toEqual({ added: 0, updated: 1 })
    expect(row()).toMatchObject({ quantity: 5, note: null })
    // The entry the file doesn't have stays.
    expect(inventoryOf('user-a')).toHaveLength(3)
  })

  it('finds a collection by name in any case', () => {
    const box = addCollection('user-a', 'Box 1')
    addCollection('user-b', 'Box 2')

    const text = file({ card_id: darkMagician, collection: 'BOX 1' }, { card_id: darkMagician, collection: 'Box 2' }, { card_id: potOfGreed, collection: 'box 2' })
    expect(preview(text).newCollections).toEqual(['Box 2'])
    runImport(text)

    const rows = db.select().from(schema.ownedCard).all()
    expect(rows.filter(row => row.collectionId === box)).toHaveLength(1)
    expect(new Set(rows.map(row => row.collectionId)).size).toBe(2)
    expect(rows.every(row => row.collectionId !== 'user-b-Box 2')).toBe(true)
  })

  it('does exactly what the preview showed: a second click or a change in between writes nothing', () => {
    const text = file({ card_id: darkMagician, quantity: 5 })
    const { token } = preview(text)
    const outdated = expect.objectContaining({ statusCode: 409, data: { code: 'import_outdated' } })

    importInventory(db, 'user-a', { text, token, updateDifferent: true })
    expect(() => importInventory(db, 'user-a', { text, token, updateDifferent: true })).toThrow(outdated)
    expect(() => importInventory(db, 'user-a', { text: file({ card_id: potOfGreed }), token, updateDifferent: true })).toThrow(outdated)
    expect(inventoryOf('user-a')).toHaveLength(1)
  })

  it('doesn\'t overwrite an entry that was changed after the preview', () => {
    const id = own('user-a', darkMagician, { quantity: 2 })
    const text = file({ card_id: darkMagician, quantity: 5 })
    const { token } = preview(text)
    db.update(schema.ownedCard).set({ quantity: 3 }).where(eq(schema.ownedCard.id, id)).run()

    expect(() => importInventory(db, 'user-a', { text, token, updateDifferent: true }))
      .toThrow(expect.objectContaining({ statusCode: 409 }))
    expect(db.select().from(schema.ownedCard).all()).toMatchObject([{ quantity: 3 }])
  })
})

describe('a backup from before a card was renumbered', () => {
  const { oddEyesPendulumDragonOld: old } = CATALOG_FIXTURE_RETIRED_IDS
  const { oddEyesPendulumDragon: renumbered } = CATALOG_FIXTURE_IDS

  function sync() {
    const active = db.select({ id: schema.catalogCard.id }).from(schema.catalogCard).where(isNull(schema.catalogCard.retiredAt)).all()
    applyCatalogRetirement(db, { seenIds: new Set(active.map(({ id }) => id)), now: new Date(), restored: 0 })
  }

  it('means the entries the sync has moved to the new card', () => {
    own('user-a', old, { quantity: 2 })
    own('user-a', old, { quantity: 3, artworkId: renumbered })
    own('user-a', old, { quantity: 4, setCode: 'GONE-EN001', productId: 7, rarity: 'c' })
    const text = exportInventory(db, 'user-a', { cardLocale: 'en', uiLocale: 'en' })
    sync()

    expect(inventoryOf('user-a').every(row => row.includes(`"card":${renumbered}`))).toBe(true)
    expect(preview(text)).toMatchObject({ added: { total: 0 }, different: { total: 0 }, same: 3, notInFile: 0 })
    // Elsewhere the two artworks stay two entries as well.
    expect(preview(text, 'user-b')).toMatchObject({ added: { total: 3 }, addedCopies: 9 })
  })

  it('means the same entry when its artworks were told apart only after the backup', () => {
    own('user-a', old, { quantity: 2 })
    const text = exportInventory(db, 'user-a', { cardLocale: 'en', uiLocale: 'en' })
    own('user-a', old, { artworkId: 777 })
    sync()

    expect(preview(text)).toMatchObject({ added: { total: 0 }, same: 1, notInFile: 1 })
  })

  it('means the entry that still has the old number, if there is one', () => {
    own('user-a', old, { quantity: 2 })
    const text = exportInventory(db, 'user-a', { cardLocale: 'en', uiLocale: 'en' })

    expect(preview(text)).toMatchObject({ added: { total: 0 }, same: 1, notInFile: 0, notices: { total: 0 } })
  })
})

describe('checking a file', () => {
  it('doesn\'t take the name of a built-in property for a rarity', () => {
    const text = file({ card_id: darkMagician, rarity: 'constructor' }, { card_id: darkMagician, rarity: 'Constructor Rare' })

    expect(preview(text)).toMatchObject({ added: { total: 0 }, problems: { items: [{ code: 'rarity_unknown' }, { code: 'rarity_unknown' }] } })
  })

  it('says so when lines add up to unusually many copies', () => {
    const text = file({ card_id: darkMagician, quantity: 600 }, { card_id: darkMagician, quantity: 600 }, { card_id: darkMagician, quantity: 1 })

    expect(preview(text).notices.items.filter(({ code }) => code === 'quantity_large')).toMatchObject([{ line: 3, value: '1200' }])
  })

  // Each of these took minutes before (the server does nothing else meanwhile).
  it.each([
    ['a header with millions of cells', () => `${','.repeat(4_000_000)}${HEADER}\n${'1\n'.repeat(INVENTORY_IMPORT_MAX_ROWS)}`],
    ['thousands of lines for one entry', () => file(...Array.from({ length: INVENTORY_IMPORT_MAX_ROWS }, (_, index) =>
      ({ card_id: darkMagician, note: `${index} ${'x'.repeat(180)}` })))],
  ])('is done in seconds with %s', (_, text) => {
    const content = text()
    expect(content.length).toBeLessThan(INVENTORY_IMPORT_MAX_BYTES)
    const start = performance.now()
    preview(content)
    expect(performance.now() - start).toBeLessThan(10_000)
  })

  it('reports every line it can\'t match and imports the others', () => {
    const text = file(
      { card_id: 'abc', card_name: 'Foo' },
      { card_id: 1, card_name: 'Bar' },
      { card_id: darkMagician, set_code: 'X'.repeat(31) },
      { card_id: darkMagician, rarity: 'Shiny' },
      { card_id: darkMagician, artwork_id: '1.5' },
      { card_id: darkMagician, cardmarket_product_id: '-3' },
      { card_id: darkMagician, collection: 'X'.repeat(61) },
      { card_id: darkMagician, quantity: 0 },
      { card_id: darkMagician, quantity: 100_000 },
      { card_id: potOfGreed },
    ) + `${darkMagician},a,,,,,,1,note,with a comma\r\n`

    const { problems, added, newCollections } = preview(text)
    expect(problems.items.map(({ line, code }) => [line, code])).toEqual([
      [2, 'card_id_invalid'], [3, 'card_unknown'], [4, 'set_code_invalid'], [5, 'rarity_unknown'], [6, 'artwork_invalid'],
      [7, 'product_invalid'], [8, 'collection_too_long'], [9, 'quantity_invalid'], [10, 'quantity_invalid'], [12, 'too_many_cells'],
    ])
    // Entries that only differ in artwork or product can be told apart.
    expect(preview(file({ card_id: darkMagician, artwork_id: CATALOG_FIXTURE_ALIAS_ARTWORK_ID }, { card_id: darkMagician, cardmarket_product_id: 7 })).added.items)
      .toMatchObject([{ artworkNumber: 2, productId: null }, { artworkNumber: null, productId: 7 }])
    // An unknown card goes by the file's name for it, a known one by the catalog's.
    expect(problems.items[1]!.card).toEqual({ name: 'Bar', nameDe: null })
    expect(problems.items[2]!.card).toMatchObject({ name: 'Dark Magician' })
    expect(added.items.map(({ line, name }) => [line, name])).toEqual([[11, 'Pot of Greed']])
    expect(newCollections).toEqual([])
  })

  it('takes a printing in other spellings and an unlisted one as it is, with a notice', () => {
    const text = file(
      { card_id: blueEyesWhiteDragon, set_code: 'lob-001', rarity: 'Ultra Rare' },
      { card_id: blueEyesWhiteDragon, set_code: 'NOPE-001' },
      { card_id: darkMagician, artwork_id: darkMagician },
      { card_id: potOfGreed, artwork_id: 5, quantity: 1000 },
    )
    expect(preview(text).notices.items.map(({ line, code }) => [line, code])).toEqual([
      [3, 'set_code_unlisted'], [5, 'artwork_unlisted'], [5, 'quantity_large'],
    ])
    runImport(text)
    expect(db.select().from(schema.ownedCard).all()).toEqual(expect.arrayContaining([
      expect.objectContaining({ setCode: 'LOB-001', rarity: 'ur' }),
      expect.objectContaining({ setCode: 'NOPE-001' }),
      expect.objectContaining({ catalogCardId: darkMagician, artworkId: null }),
      expect.objectContaining({ catalogCardId: potOfGreed, artworkId: 5 }),
    ]))
  })

  it('adds up lines that are the same entry and says so', () => {
    const text = file({ card_id: darkMagician, quantity: 2, note: 'a' }, { card_id: darkMagician, quantity: 3, note: 'b' })

    expect(preview(text)).toMatchObject({ added: { total: 1, items: [{ quantity: 5 }] }, notices: { items: [{ line: 3, code: 'same_entry', value: '2' }] } })
    runImport(text)
    expect(db.select().from(schema.ownedCard).all()).toMatchObject([{ quantity: 5, note: 'a\nb' }])
  })

  it('finds a renumbered card and one named by the passcode of another artwork', () => {
    const { oddEyesPendulumDragonOld } = CATALOG_FIXTURE_RETIRED_IDS
    const text = file({ card_id: oddEyesPendulumDragonOld }, { card_id: CATALOG_FIXTURE_ALIAS_ARTWORK_ID })

    expect(preview(text).notices.items.map(({ code, value }) => [code, Number(value)])).toEqual([
      ['card_renumbered', CATALOG_FIXTURE_IDS.oddEyesPendulumDragon], ['card_renumbered', darkMagician],
    ])
  })

  it('takes the columns in any order, without the names and with cells left out at the end', () => {
    const text = `Quantity;card_id;set_code;rarity;artwork_id;cardmarket_product_id;note;collection\n2;${darkMagician}\n`

    expect(preview(text)).toMatchObject({ added: { total: 1, items: [{ quantity: 2 }] }, problems: { total: 0 } })
  })

  it.each([
    ['', 'import_columns_missing'],
    ['just some text', 'import_columns_missing'],
    [HEADER.replace(',note', ''), 'import_columns_missing'],
    [HEADER, 'import_empty'],
    [`${HEADER}\n"1,2`, 'import_open_quote'],
    [`${HEADER}\n${'1\n'.repeat(INVENTORY_IMPORT_MAX_ROWS + 1)}`, 'import_too_many_rows'],
  ])('refuses %.40j', (text, code) => {
    expect(() => preview(text)).toThrow(expect.objectContaining({ statusCode: 400, data: expect.objectContaining({ code }) }))
  })

  it('refuses a body that is too large or has no length before reading it', async () => {
    const event = (headers: Record<string, string>) => ({ node: { req: { headers } } }) as unknown as Parameters<typeof readImportBody>[0]

    await expect(readImportBody(event({ 'content-length': String(3 * INVENTORY_IMPORT_MAX_BYTES) }))).rejects.toMatchObject({ statusCode: 413 })
    await expect(readImportBody(event({}))).rejects.toMatchObject({ statusCode: 411 })
    await expect(readImportBody(event({ 'content-length': '10', 'transfer-encoding': 'chunked' }))).rejects.toMatchObject({ statusCode: 411 })
  })

  it('refuses a file that is too large, and a body without a file', () => {
    expect(() => parseImportText({ text: 'ä'.repeat(INVENTORY_IMPORT_MAX_BYTES / 2 + 1) })).toThrow(expect.objectContaining({ statusCode: 413 }))
    for (const body of [null, [], {}, { text: 1 }]) {
      expect(() => parseImportText(body)).toThrow(expect.objectContaining({ statusCode: 400 }))
    }
    expect(() => parseImportRequestBody({ text: '' })).toThrow(expect.objectContaining({ statusCode: 400 }))
  })
})
