// The inventory as a file (ADR 0048): the export, the plan of an import and
// carrying it out. The format itself is in shared/inventory-file.ts.

import { createHash, randomUUID } from 'node:crypto'
import { asc, eq, inArray } from 'drizzle-orm'
import { createError, getRequestHeader, readBody } from 'h3'
import type { H3Event } from 'h3'
import {
  CsvOpenQuoteError,
  csvCellText,
  INVENTORY_FILE_COLUMNS,
  INVENTORY_FILE_OPTIONAL_COLUMN,
  INVENTORY_IMPORT_MAX_BYTES,
  INVENTORY_IMPORT_MAX_QUANTITY,
  INVENTORY_IMPORT_MAX_ROWS,
  readCsv,
  writeCsv,
} from '../../shared/inventory-file'
import type {
  CsvRecord,
  ImportDifference,
  ImportEntry,
  ImportList,
  ImportNoticeCode,
  ImportProblemCode,
  ImportRemark,
  InventoryFileColumn,
  InventoryImportPreview,
  InventoryImportResult,
} from '../../shared/inventory-file'
import { MAX_OWNED_QUANTITY } from '../../shared/inventory'
import type { AppLocale } from '../../shared/locale'
import { isRarityKey, normalizeRarity } from '../../shared/rarity'
import type { useDb } from '../db'
import { catalogCard, catalogCardImage, catalogPrinting, collection, ownedCard } from '../db/schema'
import { primaryImageFirst } from './card-image-sql'
import { resolvePasscodes } from './card-passcode'
import { cardNameDeSql } from './card-translation-sql'
import { chunkRows } from './catalog-sync'
import { COLLECTION_NAME_MAX_LENGTH, insertCollection } from './collections'
import { joinNotes, listOrderBy } from './inventory'
import type { OwnedCardTuple } from './inventory'

type Db = ReturnType<typeof useDb>

const ID_CHUNK_SIZE = 500
/** How many entries or lines of each kind the preview lists; it counts all of them. */
const PREVIEW_LIST_LENGTH = 100
/** More of the lines that are left out: only the preview says which ones they are. */
const PREVIEW_PROBLEMS_LENGTH = 1000
/** The longest set codes have about a dozen characters. */
const SET_CODE_MAX_LENGTH = 30
/** How much of a bad cell the preview quotes. */
const QUOTED_VALUE_LENGTH = 60

function badRequest(message: string, code: string, params?: Record<string, unknown>): never {
  throw createError({ statusCode: 400, statusMessage: message, data: { code, params } })
}

/** What a user has of one entry. */
interface OwnedEntry {
  ids: string[]
  quantity: number
  note: string | null
}

/**
 * The entries behind a user's rows, which have to be sorted by id within an
 * entry. Two rows can be the same entry: when a collection is deleted, its cards
 * end up next to equal ones without a collection.
 */
function groupEntries<Row extends OwnedCardTuple & { id: string, quantity: number, note: string | null }>(rows: Row[]) {
  const groups = new Map<string, Row[]>()
  for (const row of rows) {
    const key = tupleKey(row)
    const group = groups.get(key)
    if (group) {
      group.push(row)
    }
    else {
      groups.set(key, [row])
    }
  }
  return new Map([...groups].map(([key, group]): [string, OwnedEntry & { row: Row }] => [key, {
    row: group[0]!,
    ids: group.map(({ id }) => id),
    quantity: group.reduce((sum, { quantity }) => sum + quantity, 0),
    note: joinNotes(...group.map(({ note }) => noteText(note))),
  }]))
}

/**
 * All of a user's entries as CSV, by card name. The picked Cardmarket product is
 * in it even while prices are off (ADR 0048): it is the owner's own pick, and a
 * backup without it would merge entries that are different.
 */
export function exportInventory(db: Db, userId: string, options: { cardLocale: AppLocale, uiLocale: AppLocale }): string {
  const rows = db
    .select({
      id: ownedCard.id,
      catalogCardId: ownedCard.catalogCardId,
      collectionId: ownedCard.collectionId,
      name: catalogCard.name,
      nameDe: cardNameDeSql(),
      setCode: ownedCard.setCode,
      rarity: ownedCard.rarity,
      artworkId: ownedCard.artworkId,
      productId: ownedCard.productId,
      collection: collection.name,
      quantity: ownedCard.quantity,
      note: ownedCard.note,
    })
    .from(ownedCard)
    .innerJoin(catalogCard, eq(ownedCard.catalogCardId, catalogCard.id))
    .leftJoin(collection, eq(ownedCard.collectionId, collection.id))
    .where(eq(ownedCard.userId, userId))
    .orderBy(...listOrderBy('name', options.cardLocale))
    .all()

  return writeCsv([
    [...INVENTORY_FILE_COLUMNS],
    ...[...groupEntries(rows).values()].map(({ row, quantity, note }) => [
      row.catalogCardId,
      (options.cardLocale === 'de' ? row.nameDe : null) ?? row.name,
      row.setCode,
      row.rarity,
      row.artworkId,
      row.productId,
      row.collection,
      quantity,
      note,
    ]),
  // A German Excel opens a file with commas in a single column.
  ], options.uiLocale === 'de' ? ';' : ',')
}

/** One entry the file asks for; lines with the same identity are one entry. */
interface PlannedEntry {
  line: number
  tuple: OwnedCardTuple
  /** The name of the entry's collection, also of one that doesn't exist yet. */
  collection: string | null
  quantity: number
  note: string | null
  existing: OwnedEntry | null
}

export interface InventoryImportPlan {
  added: PlannedEntry[]
  different: PlannedEntry[]
  newCollections: string[]
  token: string
  preview: InventoryImportPreview
}

type FileRow = Record<InventoryFileColumn, string> & { line: number, extraCells: boolean }

function readRows(text: string): FileRow[] {
  let records: CsvRecord[]
  try {
    // One more than allowed besides the header, to see that there are too many.
    records = readCsv(text, INVENTORY_IMPORT_MAX_ROWS + 2)
  }
  catch (error) {
    if (error instanceof CsvOpenQuoteError) {
      badRequest(error.message, 'import_open_quote', { line: error.line })
    }
    throw error
  }

  const [header, ...lines] = records
  const names = (header?.cells ?? []).map(cell => cell.trim().toLowerCase())
  // Looked up once: a header can have millions of cells.
  const columns = INVENTORY_FILE_COLUMNS.map(column => ({ column, index: names.indexOf(column) }))
  const missing = columns.filter(({ column, index }) => column !== INVENTORY_FILE_OPTIONAL_COLUMN && index === -1).map(({ column }) => column)
  if (missing.length > 0) {
    badRequest('The file lacks columns', 'import_columns_missing', { columns: missing.join(', ') })
  }
  if (lines.length === 0) {
    badRequest('The file has no entries', 'import_empty')
  }
  if (lines.length > INVENTORY_IMPORT_MAX_ROWS) {
    badRequest(`The file has more than ${INVENTORY_IMPORT_MAX_ROWS} entries`, 'import_too_many_rows', { max: INVENTORY_IMPORT_MAX_ROWS })
  }

  return lines.map(({ line, cells }) => ({
    line,
    // A spreadsheet can leave out empty cells at the end of a line. More cells
    // than columns mean that they are not where they belong.
    extraCells: cells.slice(names.length).some(cell => cell.trim() !== ''),
    ...Object.fromEntries(columns.map(({ column, index }) => [
      column,
      csvCellText(cells[index]?.trim() ?? '').trim(),
    ])) as Record<InventoryFileColumn, string>,
  }))
}

/** A whole number from 1, `null` for an empty cell, `undefined` for anything else. */
function wholeNumber(cell: string): number | null | undefined {
  if (cell === '') {
    return null
  }
  const value = /^\d+$/.test(cell) ? Number(cell) : 0
  return Number.isSafeInteger(value) && value > 0 ? value : undefined
}

/** Like SQLite's `lower()`, which decides whether two collections have the same name. */
function foldName(name: string): string {
  return name.replace(/[A-Z]/g, letter => letter.toLowerCase())
}

function noteText(note: string | null): string | null {
  return note?.replace(/\r\n?/g, '\n').trim() || null
}

function tupleKey(tuple: OwnedCardTuple): string {
  return JSON.stringify([tuple.catalogCardId, tuple.collectionId, tuple.setCode, tuple.rarity, tuple.artworkId, tuple.productId])
}

/** What the catalog knows about the cards of a file. */
function loadCards(db: Db, ids: number[]) {
  const cards = new Map<number, { name: string, nameDe: string | null }>()
  const setCodes = new Map<string, string>()
  const artworks = new Map<number, number[]>()
  for (const chunk of chunkRows(ids, ID_CHUNK_SIZE)) {
    for (const { id, ...names } of db.select({ id: catalogCard.id, name: catalogCard.name, nameDe: cardNameDeSql() })
      .from(catalogCard).where(inArray(catalogCard.id, chunk)).all()) {
      cards.set(id, names)
    }
    for (const { cardId, setCode } of db.selectDistinct({ cardId: catalogPrinting.cardId, setCode: catalogPrinting.setCode })
      .from(catalogPrinting).where(inArray(catalogPrinting.cardId, chunk)).all()) {
      setCodes.set(`${cardId}|${setCode.toUpperCase()}`, setCode)
    }
    for (const { cardId, id } of db.select({ cardId: catalogCardImage.cardId, id: catalogCardImage.id })
      .from(catalogCardImage).where(inArray(catalogCardImage.cardId, chunk)).orderBy(...primaryImageFirst()).all()) {
      artworks.set(cardId, [...artworks.get(cardId) ?? [], id])
    }
  }
  return { cards, setCodes, artworks }
}

/**
 * Works out what importing `text` would do to a user's inventory, without
 * writing anything. The file is checked line by line; a line that can't be
 * matched is left out and reported.
 *
 * A set code or an artwork the catalog doesn't list is kept as it is, unlike in
 * the forms (ADR 0034, ADR 0041): an entry can have one the catalog has dropped
 * since, and a backup has to bring that entry back. It is reported too. A
 * product is never checked: it only counts while it fits (ADR 0044).
 *
 * A file from before a card was renumbered has its old number. The sync has
 * moved the user's entries to the new card since (`remapOwnedCards`), so the
 * lines are read the way the sync did that.
 */
export function planInventoryImport(db: Db, userId: string, text: string): InventoryImportPlan {
  const rows = readRows(text)
  const problems: Array<ImportRemark<ImportProblemCode>> = []
  const notices: Array<ImportRemark<ImportNoticeCode>> = []

  const fileIds = [...new Set(rows.map(row => wholeNumber(row.card_id)).filter(id => id !== null && id !== undefined))]
  const cardIds = resolvePasscodes(db, fileIds)
  const { cards, setCodes, artworks } = loadCards(db, [...new Set([...fileIds, ...cardIds.values()])])
  // Cards of which the file tells artworks apart.
  const artworkPicked = new Set(rows.filter(row => wholeNumber(row.artwork_id)).map(row => wholeNumber(row.card_id)))

  const collections = new Map(db.select({ id: collection.id, name: collection.name }).from(collection)
    .where(eq(collection.userId, userId)).all().map(row => [foldName(row.name), row]))
  const newCollections = new Map<string, { id: string, name: string }>()

  const owned = groupEntries(db.select().from(ownedCard).where(eq(ownedCard.userId, userId)).orderBy(asc(ownedCard.id)).all())

  const entries = new Map<string, PlannedEntry & { notes: Array<string | null> }>()
  for (const row of rows) {
    const { line } = row
    const fileId = wholeNumber(row.card_id)
    const catalogCardId = fileId ? cardIds.get(fileId) : undefined
    const card = catalogCardId !== undefined
      ? cards.get(catalogCardId)!
      : row.card_name ? { name: row.card_name.slice(0, QUOTED_VALUE_LENGTH), nameDe: null } : null
    const remark = <Code extends string>(code: Code, value: string): ImportRemark<Code> =>
      ({ line, code, value: value.slice(0, QUOTED_VALUE_LENGTH), card })
    const problem = (code: ImportProblemCode, value = '') => problems.push(remark(code, value))

    if (row.extraCells) {
      problem('too_many_cells')
      continue
    }
    if (!fileId) {
      problem('card_id_invalid', row.card_id)
      continue
    }
    if (catalogCardId === undefined) {
      problem('card_unknown', row.card_id)
      continue
    }
    if (row.set_code.length > SET_CODE_MAX_LENGTH) {
      problem('set_code_invalid', row.set_code)
      continue
    }
    const rarity = row.rarity === '' ? null : isRarityKey(row.rarity) ? row.rarity : normalizeRarity(row.rarity) ?? undefined
    if (rarity === undefined) {
      problem('rarity_unknown', row.rarity)
      continue
    }
    const fileArtworkId = wholeNumber(row.artwork_id)
    if (fileArtworkId === undefined) {
      problem('artwork_invalid', row.artwork_id)
      continue
    }
    const productId = wholeNumber(row.cardmarket_product_id)
    if (productId === undefined) {
      problem('product_invalid', row.cardmarket_product_id)
      continue
    }
    if (row.collection.length > COLLECTION_NAME_MAX_LENGTH) {
      problem('collection_too_long', row.collection)
      continue
    }
    const quantity = wholeNumber(row.quantity)
    if (!quantity || quantity > INVENTORY_IMPORT_MAX_QUANTITY) {
      problem('quantity_invalid', row.quantity)
      continue
    }

    const folded = foldName(row.collection)
    const inCollection = row.collection === ''
      ? null
      : collections.get(folded) ?? newCollections.get(folded) ?? { id: randomUUID(), name: row.collection }
    const listedSetCode = setCodes.get(`${catalogCardId}|${row.set_code.toUpperCase()}`)
    const [standardArtwork, ...otherArtworks] = artworks.get(catalogCardId) ?? []
    const asInFile: OwnedCardTuple = {
      catalogCardId: fileId,
      collectionId: inCollection?.id ?? null,
      setCode: row.set_code || null,
      rarity,
      artworkId: fileArtworkId,
      productId,
    }
    const renumbered = catalogCardId !== fileId
    // The old card's standard artwork has the old number.
    const oldArtworkId = renumbered && fileArtworkId === null && otherArtworks.includes(fileId) ? fileId : null
    const artworkId = fileArtworkId ?? (artworkPicked.has(fileId) ? oldArtworkId : null)
    const today: OwnedCardTuple = {
      ...asInFile,
      catalogCardId,
      setCode: listedSetCode ?? asInFile.setCode,
      artworkId: artworkId === standardArtwork ? null : artworkId,
    }
    // The user can have told the artworks apart only after the file was made.
    const readings = [today, ...oldArtworkId !== null ? [{ ...today, artworkId: oldArtworkId }] : []]
    // An entry can hold a number, a set code or an artwork the way the catalog
    // had it before, and the sync drops a set code the new card doesn't have.
    // Then the file means that entry, and not a second one.
    const tuple = [
      asInFile,
      ...readings,
      ...renumbered && listedSetCode === undefined ? readings.map(reading => ({ ...reading, setCode: null, productId: null })) : [],
    ].find(candidate => owned.has(tupleKey(candidate))) ?? today

    const key = tupleKey(tuple)
    const entry = entries.get(key)
    if (entry && entry.quantity + quantity > INVENTORY_IMPORT_MAX_QUANTITY) {
      problem('quantity_invalid', row.quantity)
      continue
    }
    if (inCollection && !collections.has(folded)) {
      newCollections.set(folded, inCollection)
    }

    if (tuple.catalogCardId !== fileId) {
      notices.push(remark('card_renumbered', String(catalogCardId)))
    }
    if (tuple.setCode !== null && listedSetCode === undefined) {
      notices.push(remark('set_code_unlisted', row.set_code))
    }
    if (tuple.artworkId !== null && tuple.artworkId !== standardArtwork && !otherArtworks.includes(tuple.artworkId)) {
      notices.push(remark('artwork_unlisted', String(tuple.artworkId)))
    }
    const before = entry?.quantity ?? 0
    if (before <= MAX_OWNED_QUANTITY && before + quantity > MAX_OWNED_QUANTITY) {
      notices.push(remark('quantity_large', String(before + quantity)))
    }
    if (entry) {
      notices.push(remark('same_entry', String(entry.line)))
      entry.quantity += quantity
      entry.notes.push(noteText(row.note))
    }
    else {
      entries.set(key, {
        line,
        tuple,
        collection: inCollection?.name ?? null,
        quantity,
        note: null,
        notes: [noteText(row.note)],
        existing: owned.get(key) ?? null,
      })
    }
  }

  // Joined at the end, and not line by line: that would take forever for a file
  // with thousands of lines for one entry.
  const planned: PlannedEntry[] = [...entries.values()].map(({ notes, ...entry }) => ({ ...entry, note: joinNotes(...notes) }))
  const added = planned.filter(entry => entry.existing === null)
  const known = planned.filter(entry => entry.existing !== null)
  const different = known.filter(entry => entry.quantity !== entry.existing!.quantity || entry.note !== entry.existing!.note)
  const newCollectionNames = [...newCollections.values()].map(({ name }) => name)

  // Everything that would be written and what is there now, without the ids the
  // new collections would get: those are made up again for each plan.
  const token = createHash('sha256').update(JSON.stringify([
    newCollectionNames,
    ...[added, different].map(list => list.map(({ tuple, collection, quantity, note, existing }) => [
      tupleKey({ ...tuple, collectionId: null }),
      collection,
      quantity,
      note,
      existing && [existing.ids, existing.quantity, existing.note],
    ])),
  ])).digest('hex')

  const shown = ({ line, tuple, collection, quantity }: PlannedEntry): ImportEntry => {
    // The standard artwork is number 1 and isn't named.
    const artwork = artworks.get(tuple.catalogCardId)?.indexOf(tuple.artworkId ?? 0) ?? -1
    return {
      line,
      ...cards.get(tuple.catalogCardId)!,
      setCode: tuple.setCode,
      rarity: tuple.rarity,
      artworkNumber: artwork > 0 ? artwork + 1 : null,
      productId: tuple.productId,
      collection,
      quantity,
    }
  }
  const shownDifference = (entry: PlannedEntry): ImportDifference => {
    const ownedNote = entry.existing!.note
    return {
      ...shown(entry),
      ownedQuantity: entry.existing!.quantity,
      note: entry.note === ownedNote ? 'same' : ownedNote === null ? 'added' : entry.note === null ? 'removed' : 'replaced',
    }
  }

  return {
    added,
    different,
    newCollections: newCollectionNames,
    token,
    preview: {
      token,
      added: firstOf(added, shown),
      addedCopies: added.reduce((sum, entry) => sum + entry.quantity, 0),
      different: firstOf(different, shownDifference),
      same: known.length - different.length,
      notInFile: owned.size - known.length,
      newCollections: newCollectionNames,
      problems: firstOf(problems, item => item, PREVIEW_PROBLEMS_LENGTH),
      notices: firstOf(notices, item => item),
    },
  }
}

function firstOf<T, R>(list: T[], show: (item: T) => R, length = PREVIEW_LIST_LENGTH): ImportList<R> {
  return { total: list.length, items: list.slice(0, length).map(show) }
}

export interface InventoryImportRequest {
  text: string
  /** The `token` of the preview the user agreed to. */
  token: string
  /** Entries that differ take the file's quantity and note; without it they stay as they are. */
  updateDifferent: boolean
}

/** The body of an import request. One that is far too large is refused before it is read. */
export async function readImportBody(event: H3Event): Promise<unknown> {
  // Without a length (a chunked body) reading would have no limit.
  const length = getRequestHeader(event, 'content-length')
  if (!length || getRequestHeader(event, 'transfer-encoding')) {
    throw createError({ statusCode: 411, statusMessage: 'Content-Length is required' })
  }
  // In JSON a character of the file can take two bytes (a quote, a line break).
  if (Number(length) > 2 * INVENTORY_IMPORT_MAX_BYTES + 1000) {
    fileTooLarge()
  }
  return readBody(event)
}

function fileTooLarge(): never {
  throw createError({ statusCode: 413, statusMessage: 'The file is too large', data: { code: 'request_too_large' } })
}

/** The file's text of a request body, checked for its size. */
export function parseImportText(body: unknown): string {
  const text = body && typeof body === 'object' ? (body as Record<string, unknown>).text : undefined
  if (typeof text !== 'string') {
    badRequest('text must be a string', 'invalid_body')
  }
  if (Buffer.byteLength(text) > INVENTORY_IMPORT_MAX_BYTES) {
    fileTooLarge()
  }
  return text
}

export function parseImportRequestBody(body: unknown): InventoryImportRequest {
  const text = parseImportText(body)
  const { token, updateDifferent } = body as Record<string, unknown>
  if (typeof token !== 'string' || typeof updateDifferent !== 'boolean') {
    badRequest('token and updateDifferent are required', 'invalid_body')
  }
  return { text, token, updateDifferent }
}

/**
 * Carries out the plan the user saw, all or nothing. When the inventory or the
 * catalog changed since the preview, the plan is another one and nothing is
 * written (409 `import_outdated`). That also makes a second click harmless.
 */
export function importInventory(db: Db, userId: string, request: InventoryImportRequest): InventoryImportResult {
  return db.transaction((tx) => {
    const txDb = tx as unknown as Db
    const plan = planInventoryImport(txDb, userId, request.text)
    if (plan.token !== request.token) {
      throw createError({ statusCode: 409, statusMessage: 'The inventory changed since the preview', data: { code: 'import_outdated' } })
    }

    const now = new Date()
    const collectionIds = new Map(plan.newCollections.map(name => [name, insertCollection(txDb, userId, { name, description: null }).id]))
    const rows = plan.added.map(({ tuple, collection: name, quantity, note }) => ({
      ...tuple,
      id: randomUUID(),
      userId,
      collectionId: name === null ? null : collectionIds.get(name) ?? tuple.collectionId,
      quantity,
      note,
      createdAt: now,
      updatedAt: now,
    }))
    for (const chunk of chunkRows(rows, ID_CHUNK_SIZE)) {
      txDb.insert(ownedCard).values(chunk).run()
    }

    const updates = request.updateDifferent ? plan.different : []
    for (const { existing, quantity, note } of updates) {
      // More rows of the same entry are in its quantity already.
      const [id, ...others] = existing!.ids
      txDb.update(ownedCard).set({ quantity, note, updatedAt: now }).where(eq(ownedCard.id, id!)).run()
      for (const chunk of chunkRows(others, ID_CHUNK_SIZE)) {
        txDb.delete(ownedCard).where(inArray(ownedCard.id, chunk)).run()
      }
    }
    return { added: rows.length, updated: updates.length }
  })
}
