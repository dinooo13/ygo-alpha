import { randomUUID } from 'node:crypto'
import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import { createError } from 'h3'
import type { useDb } from '../db'
import { catalogCard, catalogCardImage, catalogPrinting, ownedCard } from '../db/schema'
import { CARD_TEXT_EXCERPT_LENGTH, inventoryListSort, MAX_OWNED_QUANTITY, UNASSIGNED_COLLECTION_ID } from '../../shared/inventory'
import type { InventoryListSort } from '../../shared/inventory'
import type { AppLocale } from '../../shared/locale'
import { activeCatalogCard, cardNameMatches, escapedLike, escapeLikeTerm } from './card-name-search'
import { ownedArtworkDroppedSql, ownedArtworkIdSql, ownedArtworkNumberSql, ownedImageUrlSql, primaryImageFirst, primaryImageUrlSql } from './card-image-sql'
import { resolvePasscode } from './card-passcode'
import { cardDescDeSql, cardNameDeSql, cardSortKey } from './card-translation-sql'
import { assertProductFits, productFits, stackCentsSql } from './card-prices'
import { assertCollectionOwnedByUser } from './collections'
import { inventoryFilterClauses, ownedSetNameSql, parseInventorySearchQuery } from './inventory-search'
import type { InventoryFilters } from './inventory-search'
import { artworkForNewCopies } from '../../shared/artwork'
import { isRarityKey } from '../../shared/rarity'

type Db = ReturnType<typeof useDb>

// Upper bound for a single owned-card stack (`MAX_OWNED_QUANTITY`, shared
// with the UI's quantity steppers).
export const MAX_QUANTITY = MAX_OWNED_QUANTITY

/**
 * One owned-card stack (ADR 0017, ADR 0034, ADR 0041, ADR 0044): a catalog card
 * in a collection (or none), with the set code and the rarity of the copies
 * (each optional: `null` = unknown), their artwork and Cardmarket product, a
 * quantity and a note. No language, condition or edition.
 */
export interface InventoryInput {
  catalogCardId: number
  collectionId: string | null
  /** One of the card's set codes ("LC01-EN004"), or `null` = unknown. */
  setCode: string | null
  /** A rarity key (`RARITIES`, shared/rarity.ts), or `null` = unknown. */
  rarity: string | null
  /**
   * One of the card's artworks, or `null` = the standard one. Left out when
   * adding copies: the artwork already picked for their set code and rarity
   * (`artworkForNewCopies`), else the standard one.
   */
  artworkId?: number | null
  /**
   * The Cardmarket product the copies are (ADR 0044), or `null` = not picked.
   * Only an edit can name one. New copies never take one over by themselves: it
   * would give them an exact price nobody checked.
   */
  productId?: number | null
  quantity: number
  note: string | null
}

/** An edit of a stack. */
export interface InventoryUpdateInput extends Partial<InventoryInput> {
  /** Change only this many of the copies and leave the others as they are; not together with `quantity` or `note`. */
  copies?: number
}

/**
 * How a write treats a set code or an artwork that is not one of the card's,
 * or an unknown rarity key: the API rejects it, stored assistant actions drop
 * it.
 */
export type UnknownPrintingPolicy = 'reject' | 'drop'

// The filters are the aggregated search's (#145).
export interface InventoryListOptions extends Partial<InventoryFilters> {
  page?: number
  pageSize?: number
  // A collection id owned by the caller, or `UNASSIGNED_COLLECTION_ID`.
  collectionId?: string
  // Only the rows of this catalog card, for the inventory's detail panel
  // (`InventoryOwnedCardEditor`).
  catalogCardId?: number
  // Defaults to `recent` (most recently changed first).
  sort?: InventoryListSort
}

// `code` (+ `params`) is what the UI translates (`errors.api.<code>`, ADR
// 0014); the English statusMessage stays technical. Only errors a user can
// actually run into through the UI carry a code.
function badRequest(message: string, code?: string, params?: Record<string, unknown>): never {
  throw createError({ statusCode: 400, statusMessage: message, data: code ? { code, params } : undefined })
}

function ownedCardNotFound(): never {
  throw createError({ statusCode: 404, statusMessage: 'Owned card not found', data: { code: 'owned_card_not_found' } })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function normalizePositiveInteger(value: unknown, field: string, fallback?: number, max?: number): number {
  if (value === undefined || value === null || value === '') {
    if (fallback !== undefined) {
      return fallback
    }
    badRequest(`${field} is required`)
  }

  // Only the quantity is typed by hand in the UI; the ids come from pickers.
  const isQuantity = field === 'quantity' || field === 'copies'
  const numberValue = typeof value === 'number' ? value : Number(value)
  if (!Number.isInteger(numberValue) || numberValue < 1) {
    badRequest(`${field} must be a positive integer`, isQuantity ? 'quantity_invalid' : undefined)
  }
  if (max !== undefined && numberValue > max) {
    badRequest(`${field} must be at most ${max}`, isQuantity ? 'quantity_too_large' : undefined, { max })
  }

  return numberValue
}

function normalizeOptionalString(value: unknown, field: string): string | null {
  if (value === undefined || value === null || value === '') {
    return null
  }

  if (typeof value !== 'string') {
    badRequest(`${field} must be a string`)
  }

  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

/** `undefined` = the body doesn't name it, `null` (or `''`) = the standard artwork, or no picked product. */
function normalizePickedId(body: Record<string, unknown>, field: 'artwork_id' | 'product_id', camelCase: 'artworkId' | 'productId'): number | null | undefined {
  // Not `??`: a `null` is an answer here.
  const value = body[field] !== undefined ? body[field] : body[camelCase]
  if (value === undefined || value === null || value === '') {
    return value === undefined ? undefined : null
  }
  return normalizePositiveInteger(value, field)
}

/**
 * Validates a create body's shape. `set_code`/`setCode`, `rarity` and
 * `artwork_id`/`artworkId` are optional (ADR 0034, ADR 0041); whether they fit
 * the card is checked by `resolvePrinting` and `resolveArtwork`. Unknown keys are silently ignored — in
 * particular the former collector fields `language`, `condition` and
 * `edition` (ADR 0017), which old PWA clients and stored assistant actions
 * may still send.
 */
export function validateInventoryInput(body: unknown): InventoryInput {
  if (!isRecord(body)) {
    badRequest('Request body must be an object')
  }

  return {
    catalogCardId: normalizePositiveInteger(body.catalog_card_id ?? body.catalogCardId, 'catalog_card_id'),
    collectionId: normalizeOptionalString(body.collection_id ?? body.collectionId, 'collection_id'),
    setCode: normalizeOptionalString(body.set_code ?? body.setCode, 'set_code'),
    rarity: normalizeOptionalString(body.rarity, 'rarity'),
    artworkId: normalizePickedId(body, 'artwork_id', 'artworkId'),
    quantity: normalizePositiveInteger(body.quantity, 'quantity', 1, MAX_QUANTITY),
    note: normalizeOptionalString(body.note, 'note'),
  }
}

/**
 * Validates a PATCH body. Like `validateInventoryInput`, unknown keys —
 * including the former collector fields — are silently ignored. A
 * `setCode`, `rarity`, `artworkId` or `productId` of `null` or `''` clears it.
 */
export function validateInventoryUpdateInput(body: unknown): InventoryUpdateInput {
  if (!isRecord(body)) {
    badRequest('Request body must be an object')
  }

  const input: InventoryUpdateInput = {}
  if (body.catalog_card_id !== undefined || body.catalogCardId !== undefined) {
    input.catalogCardId = normalizePositiveInteger(body.catalog_card_id ?? body.catalogCardId, 'catalog_card_id')
  }
  if (body.collection_id !== undefined || body.collectionId !== undefined) {
    input.collectionId = normalizeOptionalString(body.collection_id ?? body.collectionId, 'collection_id')
  }
  if (body.quantity !== undefined) {
    input.quantity = normalizePositiveInteger(body.quantity, 'quantity', undefined, MAX_QUANTITY)
  }
  if (body.note !== undefined) {
    input.note = normalizeOptionalString(body.note, 'note')
  }
  if (body.set_code !== undefined || body.setCode !== undefined) {
    input.setCode = normalizeOptionalString(body.set_code ?? body.setCode, 'set_code')
  }
  if (body.rarity !== undefined) {
    input.rarity = normalizeOptionalString(body.rarity, 'rarity')
  }
  const artworkId = normalizePickedId(body, 'artwork_id', 'artworkId')
  if (artworkId !== undefined) {
    input.artworkId = artworkId
  }
  const productId = normalizePickedId(body, 'product_id', 'productId')
  if (productId !== undefined) {
    input.productId = productId
  }
  if (body.copies !== undefined) {
    if (input.quantity !== undefined || input.note !== undefined) {
      badRequest('copies can\'t be changed together with quantity or note')
    }
    input.copies = normalizePositiveInteger(body.copies, 'copies', undefined, MAX_QUANTITY)
  }

  return input
}

/**
 * Checks a stack's printing (ADR 0034): the set code must be one of the
 * card's (`catalog_printing`), the rarity one of `RARITIES`. Any combination
 * of the two is allowed: the user may own a rarity YGOPRODeck does not list.
 * `reject` (the API) answers 400 `set_code_not_found` / `rarity_not_found`;
 * `drop` (stored assistant actions, written against an older catalog) keeps
 * the copies with that part unknown. Returns the set code as the catalog
 * spells it.
 */
export function resolvePrinting(
  db: Db,
  catalogCardId: number,
  printing: Pick<InventoryInput, 'setCode' | 'rarity'>,
  policy: UnknownPrintingPolicy = 'reject',
): Pick<InventoryInput, 'setCode' | 'rarity'> {
  let setCode: string | null = null
  if (printing.setCode !== null) {
    const known = db
      .select({ setCode: catalogPrinting.setCode })
      .from(catalogPrinting)
      .where(and(
        eq(catalogPrinting.cardId, catalogCardId),
        sql`upper(${catalogPrinting.setCode}) = ${printing.setCode.toUpperCase()}`,
      ))
      .get()
    if (known) {
      setCode = known.setCode
    }
    else if (policy === 'reject') {
      badRequest('set_code is not a set code of this card', 'set_code_not_found')
    }
  }

  let rarity: string | null = null
  if (printing.rarity !== null) {
    if (isRarityKey(printing.rarity)) {
      rarity = printing.rarity
    }
    else if (policy === 'reject') {
      badRequest('rarity is not a known rarity', 'rarity_not_found')
    }
  }

  return { setCode, rarity }
}

/**
 * Checks a picked artwork (ADR 0041): it must be one of the card's
 * (`catalog_card_image`). `reject` answers 400 `artwork_not_found`, `drop`
 * goes on as if none was named. The primary artwork is the standard one, so it
 * is stored as `null`: there is only one way to say "standard".
 */
export function resolveArtwork(
  db: Db,
  catalogCardId: number,
  artworkId: number | null | undefined,
  policy: UnknownPrintingPolicy = 'reject',
): number | null | undefined {
  if (artworkId === undefined || artworkId === null) {
    return artworkId
  }
  const ids = db
    .select({ id: catalogCardImage.id })
    .from(catalogCardImage)
    .where(eq(catalogCardImage.cardId, catalogCardId))
    .orderBy(...primaryImageFirst())
    .all()
    .map(image => image.id)
  if (!ids.includes(artworkId)) {
    if (policy === 'reject') {
      badRequest('artwork_id is not an artwork of this card', 'artwork_not_found')
    }
    return undefined
  }
  return artworkId === ids[0] ? null : artworkId
}

export function ensureCatalogCardExists(db: Db, catalogCardId: number) {
  const card = db.select({ id: catalogCard.id }).from(catalogCard).where(eq(catalogCard.id, catalogCardId)).get()
  if (!card) {
    badRequest('catalog_card_id does not exist')
  }
}

/**
 * The fields that identify a stack (ADR 0034, ADR 0041, ADR 0044): one row per
 * (user, card, collection, set code, rarity, artwork, product).
 */
export type OwnedCardTuple = Pick<InventoryInput, 'catalogCardId' | 'collectionId' | 'setCode' | 'rarity'>
  & { artworkId: number | null, productId: number | null }

// The owned-card grain (ADR 0017, ADR 0034, ADR 0041, ADR 0044): one row per
// (user, catalog card, collection, set code, rarity, artwork, product). A NULL
// set code or rarity ("unknown") is its own stack, like a NULL collection; so
// is a NULL artwork ("standard") or product ("not picked").
export function sameTupleWhere(userId: string, input: OwnedCardTuple, exceptId?: string) {
  const clauses = [
    eq(ownedCard.userId, userId),
    eq(ownedCard.catalogCardId, input.catalogCardId),
    input.collectionId ? eq(ownedCard.collectionId, input.collectionId) : isNull(ownedCard.collectionId),
    input.setCode ? eq(ownedCard.setCode, input.setCode) : isNull(ownedCard.setCode),
    input.rarity ? eq(ownedCard.rarity, input.rarity) : isNull(ownedCard.rarity),
    input.artworkId ? eq(ownedCard.artworkId, input.artworkId) : isNull(ownedCard.artworkId),
    input.productId ? eq(ownedCard.productId, input.productId) : isNull(ownedCard.productId),
  ]

  if (exceptId) {
    clauses.push(ne(ownedCard.id, exceptId))
  }

  return and(...clauses)
}

export type OwnedCardRow = typeof ownedCard.$inferSelect

/**
 * An owned-card row as the API returns it: with its `setCode` and `rarity`
 * (ADR 0034) and its `artworkId` (ADR 0041), without the unused collector columns (ADR 0017) and the unused
 * `printing_id`. Without its `productId` too: `GET /api/inventory` alone returns
 * that, and only while prices are on (ADR 0044).
 */
export type OwnedCardView = Omit<OwnedCardRow, 'language' | 'condition' | 'edition' | 'printingId' | 'productId'>

export function toOwnedCardView(row: OwnedCardRow): OwnedCardView {
  const { language: _language, condition: _condition, edition: _edition, printingId: _printingId, productId: _productId, ...view } = row
  return view
}

/**
 * The distinct, trimmed, non-blank notes in order, one per line; `null` when
 * none is left. A note equal to a line of an earlier note is dropped too. Used whenever two notes meet on one row (ADR 0017 §3): adding
 * copies to an existing row (`addOwnedCard`, the bulk and assistant paths,
 * #146) and an edit that moves a row into another row's tuple.
 */
export function joinNotes(...notes: Array<string | null | undefined>): string | null {
  const distinct: string[] = []
  // Every trimmed line kept so far: a note already stored as one line of a
  // joined note ("Binder" in "Binder\nFrom the trade") is not added again.
  const lines = new Set<string>()
  for (const note of notes) {
    const trimmed = note?.trim()
    if (!trimmed || lines.has(trimmed)) {
      continue
    }
    distinct.push(trimmed)
    lines.add(trimmed)
    for (const line of trimmed.split('\n')) {
      lines.add(line.trim())
    }
  }
  return distinct.length > 0 ? distinct.join('\n') : null
}

/** The artwork for new copies that don't name one, from the user's stacks of the card. */
function knownArtwork(db: Db, userId: string, input: InventoryInput): number | null {
  if (input.setCode === null) {
    return null
  }
  const stacks = db
    .select({
      collectionId: ownedCard.collectionId,
      setCode: ownedCard.setCode,
      rarity: ownedCard.rarity,
      artworkId: ownedArtworkIdSql(),
      pickedId: ownedCard.artworkId,
      quantity: ownedCard.quantity,
    })
    .from(ownedCard)
    .where(and(eq(ownedCard.userId, userId), eq(ownedCard.catalogCardId, input.catalogCardId)))
    .all()
  // Like "Add card" shows it. Where that is the standard artwork, a stack of
  // their collection whose pick the catalog dropped takes the copies.
  return artworkForNewCopies(stacks, input) ?? artworkForNewCopies(
    stacks.filter(stack => stack.collectionId === input.collectionId).map(stack => ({ ...stack, artworkId: stack.pickedId })),
    input,
  )
}

/**
 * Writes one owned-card row, merging into an existing row with the same
 * ownership tuple instead of creating a duplicate. Assumes the input was
 * already validated (catalog card existence, collection ownership) —
 * `addOwnedCard` does that per request, the bulk endpoint does it for every
 * item up front so the whole batch can run inside one transaction. Copies
 * without a named artwork take the one already picked for their set code and
 * rarity (ADR 0041), but never a picked product (ADR 0044).
 */
function upsertOwnedCardRow(
  db: Db,
  userId: string,
  input: InventoryInput,
): { row: OwnedCardRow, merged: boolean } {
  const now = new Date()
  const artworkId = input.artworkId !== undefined ? input.artworkId : knownArtwork(db, userId, input)
  const productId = input.productId ?? null
  const existing = db.select().from(ownedCard).where(sameTupleWhere(userId, { ...input, artworkId, productId })).get()

  if (existing) {
    const [updated] = db
      .update(ownedCard)
      .set({
        quantity: existing.quantity + input.quantity,
        // The existing note first, then the new one (#146); the new note
        // used to overwrite it.
        note: joinNotes(existing.note, input.note),
        updatedAt: now,
      })
      .where(eq(ownedCard.id, existing.id))
      .returning()
      .all()
    return { row: updated!, merged: true }
  }

  const [created] = db
    .insert(ownedCard)
    .values({
      id: randomUUID(),
      userId,
      catalogCardId: input.catalogCardId,
      collectionId: input.collectionId,
      setCode: input.setCode,
      rarity: input.rarity,
      artworkId,
      productId,
      quantity: input.quantity,
      note: input.note,
      createdAt: now,
      updatedAt: now,
    })
    .returning()
    .all()

  return { row: created!, merged: false }
}

export async function addOwnedCard(db: Db, userId: string, input: InventoryInput): Promise<OwnedCardView> {
  ensureCatalogCardExists(db, input.catalogCardId)
  if (input.collectionId) {
    assertCollectionOwnedByUser(db, userId, input.collectionId)
  }
  const printing = resolvePrinting(db, input.catalogCardId, input)
  const artworkId = resolveArtwork(db, input.catalogCardId, input.artworkId)

  return toOwnedCardView(upsertOwnedCardRow(db, userId, { ...input, ...printing, artworkId }).row)
}

export const INVENTORY_BULK_MAX_ITEMS = 200

export interface InventoryBulkItemError {
  index: number
  message: string
  /** Translatable reason (`errors.api.<code>`), when the item error has one. */
  code?: string
  params?: Record<string, unknown>
}

export interface InventoryBulkResult {
  created: number
  merged: number
  items: OwnedCardView[]
}

/**
 * Per-item validation failures are client errors and get reported with their
 * index. Anything else (a bug, a database failure) is not the caller's fault
 * and must not be flattened into a 400 with a leaked internal message.
 */
function clientItemError(error: unknown): Omit<InventoryBulkItemError, 'index'> | undefined {
  if (!error || typeof error !== 'object') {
    return undefined
  }

  const candidate = error as { statusCode?: unknown, statusMessage?: unknown, data?: unknown }
  if (typeof candidate.statusCode !== 'number' || candidate.statusCode < 400 || candidate.statusCode >= 500) {
    return undefined
  }

  const message = typeof candidate.statusMessage === 'string' && candidate.statusMessage !== ''
    ? candidate.statusMessage
    : 'Invalid item'
  const data = candidate.data && typeof candidate.data === 'object'
    ? candidate.data as { code?: unknown, params?: unknown }
    : undefined
  if (typeof data?.code !== 'string') {
    return { message }
  }
  return data.params && typeof data.params === 'object'
    ? { message, code: data.code, params: data.params as Record<string, unknown> }
    : { message, code: data.code }
}

/**
 * Validates a whole bulk payload before anything is written: shape, per-item
 * fields (same validators as the single-card endpoint), catalog card
 * existence, and collection ownership. Fails with a single 400 carrying every
 * offending item's index, so the review UI can mark the exact rows.
 */
export function validateInventoryBulkInput(
  db: Db,
  userId: string,
  body: unknown,
  options: { unknownPrinting?: UnknownPrintingPolicy } = {},
): InventoryInput[] {
  if (!isRecord(body)) {
    badRequest('Request body must be an object')
  }

  const rawItems = body.items
  if (!Array.isArray(rawItems)) {
    badRequest('items must be an array')
  }
  if (rawItems.length === 0) {
    badRequest('items must contain at least one entry')
  }
  if (rawItems.length > INVENTORY_BULK_MAX_ITEMS) {
    badRequest(`items must contain at most ${INVENTORY_BULK_MAX_ITEMS} entries`)
  }

  const inputs: InventoryInput[] = []
  const errors: InventoryBulkItemError[] = []

  rawItems.forEach((rawItem, index) => {
    try {
      const input = validateInventoryInput(rawItem)
      ensureCatalogCardExists(db, input.catalogCardId)
      if (input.collectionId) {
        assertCollectionOwnedByUser(db, userId, input.collectionId)
      }
      inputs.push({
        ...input,
        ...resolvePrinting(db, input.catalogCardId, input, options.unknownPrinting),
        artworkId: resolveArtwork(db, input.catalogCardId, input.artworkId, options.unknownPrinting),
      })
    }
    catch (error) {
      const itemError = clientItemError(error)
      if (itemError === undefined) {
        throw error
      }
      errors.push({ index, ...itemError })
    }
  })

  if (errors.length > 0) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Some items are invalid',
      data: { code: 'items_invalid', errors },
    })
  }

  return inputs
}

/**
 * Synchronous core of `addOwnedCardsBulk`, without opening its own
 * transaction — for a caller (e.g. the chat assistant's `applyAction`) that
 * needs to run this alongside other writes inside one transaction of its
 * own. Assumes `db` already is (or stands in for) that transaction.
 */
export function addOwnedCardsBulkSync(
  db: Db,
  userId: string,
  inputs: InventoryInput[],
): InventoryBulkResult {
  const items: OwnedCardView[] = []
  let created = 0
  let merged = 0

  for (const input of inputs) {
    const result = upsertOwnedCardRow(db, userId, input)
    items.push(toOwnedCardView(result.row))
    if (result.merged) {
      merged += 1
    }
    else {
      created += 1
    }
  }

  return { created, merged, items }
}

/**
 * Writes every already-validated item in a single transaction (all or
 * nothing), reusing the same dedup semantics as `addOwnedCard`.
 */
export async function addOwnedCardsBulk(
  db: Db,
  userId: string,
  inputs: InventoryInput[],
): Promise<InventoryBulkResult> {
  // better-sqlite3 transactions are synchronous; `tx` exposes the same query
  // builder surface as the root client here.
  return db.transaction(tx => addOwnedCardsBulkSync(tx as unknown as Db, userId, inputs))
}

export async function updateOwnedCard(
  db: Db,
  userId: string,
  id: string,
  patch: InventoryUpdateInput,
): Promise<OwnedCardView> {
  return db.transaction(tx => updateOwnedCardSync(tx as unknown as Db, userId, id, patch))
}

/** The synchronous core of `updateOwnedCard`, for callers inside a transaction (`moveOwnedCards`). */
function updateOwnedCardSync(
  db: Db,
  userId: string,
  id: string,
  patch: InventoryUpdateInput,
): OwnedCardView {
  if (patch.quantity !== undefined && patch.quantity < 1) {
    badRequest('quantity must be a positive integer', 'quantity_invalid')
  }

  const current = db
    .select()
    .from(ownedCard)
    .where(and(eq(ownedCard.id, id), eq(ownedCard.userId, userId)))
    .get()

  if (!current) {
    ownedCardNotFound()
  }
  if (patch.copies !== undefined && patch.copies > current.quantity) {
    badRequest(`copies must be at most ${current.quantity}`, 'move_quantity_exceeds', { max: current.quantity })
  }

  const catalogCardId = patch.catalogCardId ?? current.catalogCardId
  const input: InventoryInput & OwnedCardTuple = {
    catalogCardId,
    collectionId: patch.collectionId !== undefined ? patch.collectionId : current.collectionId,
    // A set code belongs to its card: another card without a new set code
    // means "set code unknown". The rarity is the copies' own and stays.
    setCode: patch.setCode !== undefined
      ? patch.setCode
      : catalogCardId === current.catalogCardId ? current.setCode : null,
    rarity: patch.rarity !== undefined ? patch.rarity : current.rarity,
    // An artwork belongs to its card too.
    artworkId: catalogCardId === current.catalogCardId ? current.artworkId : null,
    productId: current.productId,
    quantity: patch.quantity ?? patch.copies ?? current.quantity,
    note: patch.note !== undefined ? patch.note : current.note,
  }

  ensureCatalogCardExists(db, input.catalogCardId)
  if (input.collectionId) {
    assertCollectionOwnedByUser(db, userId, input.collectionId)
  }
  // Only what the request names is checked; the row's own set code stays
  // even if YGOPRODeck has since dropped it.
  if (patch.setCode !== undefined || patch.rarity !== undefined) {
    const checked = resolvePrinting(db, input.catalogCardId, {
      setCode: patch.setCode !== undefined ? input.setCode : null,
      rarity: patch.rarity !== undefined ? input.rarity : null,
    })
    if (patch.setCode !== undefined) {
      input.setCode = checked.setCode
    }
    if (patch.rarity !== undefined) {
      input.rarity = checked.rarity
    }
  }
  const artworkId = resolveArtwork(db, input.catalogCardId, patch.artworkId)
  if (artworkId !== undefined) {
    input.artworkId = artworkId
  }
  if (patch.productId) {
    assertProductFits(db, input, patch.productId)
    input.productId = patch.productId
  }
  else if (patch.productId === null) {
    input.productId = null
  }
  // A pick belongs to its printing: another one keeps it only if it is one of
  // that printing's products too. Otherwise a pick stays even while it isn't
  // among them; the next price update may bring it back (ADR 0044).
  else if (input.productId !== null
    && (['catalogCardId', 'setCode', 'rarity'] as const).some(field => input[field] !== current[field])
    && !productFits(db, input, input.productId)) {
    input.productId = null
  }

  // Only some of the copies change, like in a partial move: the note stays with the others.
  if (patch.copies !== undefined && patch.copies < current.quantity) {
    db.update(ownedCard)
      .set({ quantity: current.quantity - patch.copies, updatedAt: new Date() })
      .where(eq(ownedCard.id, id))
      .run()
    return toOwnedCardView(upsertOwnedCardRow(db, userId, { ...input, note: null }).row)
  }

  const colliding = db.select().from(ownedCard).where(sameTupleWhere(userId, input, id)).get()
  const now = new Date()

  if (colliding) {
    const [merged] = db
      .update(ownedCard)
      .set({
        quantity: colliding.quantity + input.quantity,
        // Both notes survive, the target's first (like migration 0014's
        // merge, ADR 0017 §3); the moved row's note used to overwrite it.
        note: joinNotes(colliding.note, input.note),
        updatedAt: now,
      })
      .where(eq(ownedCard.id, colliding.id))
      .returning()
      .all()
    db.delete(ownedCard).where(eq(ownedCard.id, id)).run()
    return toOwnedCardView(merged!)
  }

  const [updated] = db
    .update(ownedCard)
    .set({
      catalogCardId: input.catalogCardId,
      collectionId: input.collectionId,
      setCode: input.setCode,
      rarity: input.rarity,
      artworkId: input.artworkId,
      productId: input.productId,
      quantity: input.quantity,
      note: input.note,
      updatedAt: now,
    })
    .where(eq(ownedCard.id, id))
    .returning()
    .all()

  return toOwnedCardView(updated!)
}

export async function deleteOwnedCard(db: Db, userId: string, id: string) {
  const deleted = db
    .delete(ownedCard)
    .where(and(eq(ownedCard.id, id), eq(ownedCard.userId, userId)))
    .returning({ id: ownedCard.id })
    .all()

  if (deleted.length === 0) {
    ownedCardNotFound()
  }
}

export const INVENTORY_DELETE_MAX_ITEMS = 200

export interface InventoryDeleteResult {
  /** Rows deleted. */
  entries: number
  /** The copies those rows had. */
  copies: number
}

/** Validates `{ ownedCardIds: [...] }`; an id given twice counts once. */
export function validateInventoryDeleteInput(body: unknown): string[] {
  if (!isRecord(body)) {
    badRequest('Request body must be an object')
  }

  const rawIds = body.ownedCardIds ?? body.owned_card_ids
  if (!Array.isArray(rawIds)) {
    badRequest('ownedCardIds must be an array')
  }
  if (rawIds.length === 0) {
    badRequest('ownedCardIds must contain at least one id')
  }
  if (rawIds.length > INVENTORY_DELETE_MAX_ITEMS) {
    badRequest(
      `ownedCardIds must contain at most ${INVENTORY_DELETE_MAX_ITEMS} ids`,
      'too_many_entries_to_delete',
      { max: INVENTORY_DELETE_MAX_ITEMS },
    )
  }

  return [...new Set(rawIds.map((id) => {
    if (typeof id !== 'string' || id.trim() === '') {
      badRequest('ownedCardIds must contain only ids')
    }
    return id.trim()
  }))]
}

/**
 * Deletes whole rows in one transaction (all or nothing): if one of them is
 * gone or belongs to another user, none is deleted and the error names it.
 */
export function deleteOwnedCards(db: Db, userId: string, ids: string[]): InventoryDeleteResult {
  return db.transaction((tx) => {
    const deleted = tx
      .delete(ownedCard)
      .where(and(eq(ownedCard.userId, userId), inArray(ownedCard.id, ids)))
      .returning({ id: ownedCard.id, quantity: ownedCard.quantity })
      .all()

    if (deleted.length !== ids.length) {
      const found = new Set(deleted.map(row => row.id))
      // Throwing rolls the transaction back.
      throw createError({
        statusCode: 404,
        statusMessage: 'Some owned cards were not found',
        data: { code: 'owned_cards_not_found', params: { ids: ids.filter(id => !found.has(id)) } },
      })
    }

    return { entries: deleted.length, copies: deleted.reduce((sum, row) => sum + row.quantity, 0) }
  })
}

export const INVENTORY_MOVE_MAX_ITEMS = 200

/** One move: `quantity` copies of an owned-card stack into another collection (`null` = none). */
export interface InventoryMoveInput {
  ownedCardId: string
  /** `null` moves what is left of the stack. */
  quantity: number | null
  toCollectionId: string | null
}

export interface InventoryMoveItemResult {
  /** The stack the copies came from. */
  ownedCardId: string
  catalogCardId: number
  /** The set code, rarity and artwork of the copies (ADR 0034, ADR 0041); they move with them. */
  setCode: string | null
  rarity: string | null
  artworkId: number | null
  fromCollectionId: string | null
  toCollectionId: string | null
  /** How many copies moved. */
  quantity: number
  /** The stack the copies are in now: the source itself (whole stack, no stack in the target yet), a new one, or the one they merged into. */
  resultId: string
  /** Copies left in the source stack; 0 = the stack is gone or moved as a whole. */
  remaining: number
}

export interface InventoryMoveResult {
  /** Total copies moved. */
  moved: number
  items: InventoryMoveItemResult[]
}

/**
 * Validates a move body's shape: `{ items: [{ ownedCardId, quantity?,
 * toCollectionId }] }`. `toCollectionId` has to be given; `null` means "ohne
 * Sammlung". Ownership and quantities are checked against the database in
 * `moveOwnedCards`.
 */
export function validateInventoryMoveInput(body: unknown): InventoryMoveInput[] {
  if (!isRecord(body)) {
    badRequest('Request body must be an object')
  }

  const rawItems = body.items
  if (!Array.isArray(rawItems)) {
    badRequest('items must be an array')
  }
  if (rawItems.length === 0) {
    badRequest('items must contain at least one entry')
  }
  if (rawItems.length > INVENTORY_MOVE_MAX_ITEMS) {
    badRequest(`items must contain at most ${INVENTORY_MOVE_MAX_ITEMS} entries`)
  }

  const inputs: InventoryMoveInput[] = []
  const errors: InventoryBulkItemError[] = []

  rawItems.forEach((rawItem, index) => {
    try {
      if (!isRecord(rawItem)) {
        badRequest('Item must be an object')
      }
      const ownedCardId = rawItem.ownedCardId ?? rawItem.owned_card_id
      if (typeof ownedCardId !== 'string' || ownedCardId.trim() === '') {
        badRequest('ownedCardId is required')
      }
      if (!('toCollectionId' in rawItem) && !('to_collection_id' in rawItem)) {
        badRequest('toCollectionId is required (null for no collection)')
      }
      inputs.push({
        ownedCardId: ownedCardId.trim(),
        quantity: rawItem.quantity === undefined || rawItem.quantity === null
          ? null
          : normalizePositiveInteger(rawItem.quantity, 'quantity', undefined, MAX_QUANTITY),
        toCollectionId: normalizeOptionalString(rawItem.toCollectionId ?? rawItem.to_collection_id, 'toCollectionId'),
      })
    }
    catch (error) {
      const itemError = clientItemError(error)
      if (itemError === undefined) {
        throw error
      }
      errors.push({ index, ...itemError })
    }
  })

  if (errors.length > 0) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Some items are invalid',
      data: { code: 'items_invalid', errors },
    })
  }

  return inputs
}

/**
 * Moves copies between collections in one transaction (all or nothing): the
 * source stack loses them (a stack that moves as a whole is re-pointed or, if
 * the target already has a stack of the card, merged into it like
 * `updateOwnedCard` does), the target stack gains them. Collections partition
 * the copies, so nothing is counted twice: the inventory's total per card
 * does not change. A note stays with the stack it was written on; a stack
 * that moves as a whole takes it along.
 *
 * Items are checked first and reported per index like the bulk endpoint:
 * a stack the user doesn't own, a target collection the user doesn't own,
 * a target equal to the stack's collection, or more copies than the stack has
 * (counting earlier items of the same batch that take from the same stack).
 */
export function moveOwnedCards(db: Db, userId: string, inputs: InventoryMoveInput[]): InventoryMoveResult {
  return db.transaction((tx) => {
    const txDb = tx as unknown as Db
    const stackIds = [...new Set(inputs.map(input => input.ownedCardId))]
    const stacks = new Map(
      txDb
        .select()
        .from(ownedCard)
        .where(and(eq(ownedCard.userId, userId), inArray(ownedCard.id, stackIds)))
        .all()
        .map(row => [row.id, row]),
    )

    const available = new Map<string, number>()
    const errors: InventoryBulkItemError[] = []
    const plan: Array<{ input: InventoryMoveInput, quantity: number }> = []

    inputs.forEach((input, index) => {
      try {
        const stack = stacks.get(input.ownedCardId)
        if (!stack) {
          ownedCardNotFound()
        }
        if (input.toCollectionId) {
          assertCollectionOwnedByUser(txDb, userId, input.toCollectionId)
        }
        if (input.toCollectionId === stack.collectionId) {
          badRequest('The copies are already in this collection', 'move_same_collection')
        }
        const left = available.get(stack.id) ?? stack.quantity
        const quantity = input.quantity ?? left
        if (quantity < 1 || quantity > left) {
          badRequest(`quantity must be at most ${left}`, 'move_quantity_exceeds', { max: left })
        }
        available.set(stack.id, left - quantity)
        plan.push({ input, quantity })
      }
      catch (error) {
        const itemError = clientItemError(error)
        if (itemError === undefined) {
          throw error
        }
        errors.push({ index, ...itemError })
      }
    })

    if (errors.length > 0) {
      throw createError({
        statusCode: 400,
        statusMessage: 'Some items are invalid',
        data: { code: 'items_invalid', errors },
      })
    }

    const items: InventoryMoveItemResult[] = []
    let moved = 0

    for (const { input, quantity } of plan) {
      // Read again: an earlier item of the batch may have taken from this stack.
      const source = txDb.select().from(ownedCard).where(eq(ownedCard.id, input.ownedCardId)).get()!
      let resultId: string
      let remaining = 0

      if (quantity === source.quantity) {
        resultId = updateOwnedCardSync(txDb, userId, source.id, { collectionId: input.toCollectionId }).id
      }
      else {
        remaining = source.quantity - quantity
        txDb.update(ownedCard).set({ quantity: remaining, updatedAt: new Date() }).where(eq(ownedCard.id, source.id)).run()
        // The split-off copies keep their set code, rarity, artwork and product.
        resultId = upsertOwnedCardRow(txDb, userId, {
          catalogCardId: source.catalogCardId,
          collectionId: input.toCollectionId,
          setCode: source.setCode,
          rarity: source.rarity,
          artworkId: source.artworkId,
          productId: source.productId,
          quantity,
          note: null,
        }).row.id
      }

      moved += quantity
      items.push({
        ownedCardId: source.id,
        catalogCardId: source.catalogCardId,
        setCode: source.setCode,
        rarity: source.rarity,
        artworkId: source.artworkId,
        fromCollectionId: source.collectionId,
        toCollectionId: input.toCollectionId,
        quantity,
        resultId,
        remaining,
      })
    }

    return { moved, items }
  })
}

/**
 * Parses `GET /api/inventory`'s query string. `catalogCardId` (the rows of
 * one card, for the inventory's detail panel) is ignored unless it is a
 * positive integer, so a malformed value never turns into a 400.
 */
export function parseInventoryListQuery(query: Record<string, unknown>, prices = false): InventoryListOptions {
  const catalogCardId = typeof query.catalogCardId === 'string' ? Number(query.catalogCardId) : Number.NaN
  // The filters parse like the aggregated search's (CSV and/or repeated
  // params, and those by price only with `prices`).
  const { collectionId: _collectionId, scoped: _scoped, sort: _sort, page: _page, pageSize: _pageSize, ...filters } = parseInventorySearchQuery(query, prices)
  return {
    ...filters,
    page: typeof query.page === 'string' ? Number(query.page) : undefined,
    pageSize: typeof query.pageSize === 'string' ? Number(query.pageSize) : undefined,
    collectionId: typeof query.collectionId === 'string' && query.collectionId ? query.collectionId : undefined,
    catalogCardId: Number.isInteger(catalogCardId) && catalogCardId > 0 ? catalogCardId : undefined,
    sort: inventoryListSort(query.sort, prices),
  }
}

/**
 * The order of the inventory list. "By name" sorts by the name in the card
 * language (ADR 0015); all rows of a card stay together, by set code (unknown
 * last), rarity, artwork (standard first) and product (not picked first). The other sorts break their ties the same way. "Newest" is
 * the card's release date, as in the aggregated search. Price and value are the
 * stack's own; stacks without a price come last both ways.
 */
export function listOrderBy(sort: InventoryListSort, cardLocale: AppLocale): SQL[] {
  const nameKey = cardSortKey(cardLocale)
  const rowsOfCard = [
    asc(catalogCard.id),
    sql`${ownedCard.setCode} IS NULL`,
    asc(ownedCard.setCode),
    asc(ownedCard.rarity),
    asc(ownedCard.artworkId),
    asc(ownedCard.productId),
    asc(ownedCard.id),
  ]
  switch (sort) {
    case 'name':
      return [asc(nameKey), ...rowsOfCard]
    case '-name':
      return [desc(nameKey), ...rowsOfCard]
    case 'price':
      return [sql`${stackCentsSql()} ASC NULLS LAST`, asc(nameKey), ...rowsOfCard]
    case '-price':
      return [sql`${stackCentsSql()} DESC NULLS LAST`, asc(nameKey), ...rowsOfCard]
    case 'value':
      return [sql`${stackCentsSql()} * ${ownedCard.quantity} ASC NULLS LAST`, asc(nameKey), ...rowsOfCard]
    case '-value':
      return [sql`${stackCentsSql()} * ${ownedCard.quantity} DESC NULLS LAST`, asc(nameKey), ...rowsOfCard]
    case 'quantity':
      return [desc(ownedCard.quantity), asc(nameKey), ...rowsOfCard]
    case 'quantity-asc':
      return [asc(ownedCard.quantity), asc(nameKey), ...rowsOfCard]
    case 'set-code':
      return [sql`${ownedCard.setCode} ASC NULLS LAST`, asc(nameKey), ...rowsOfCard]
    case 'newest':
      return [desc(catalogCard.tcgDate), asc(nameKey), ...rowsOfCard]
    case 'recent':
      return [desc(ownedCard.updatedAt)]
  }
}

export function listOwnedCards(db: Db, userId: string, options: InventoryListOptions = {}, cardLocale: AppLocale = 'en') {
  const page = Math.max(1, options.page ?? 1)
  const pageSize = Math.min(100, Math.max(1, options.pageSize ?? 20))
  const q = options.q?.trim()
  const clauses = [
    eq(ownedCard.userId, userId),
    ...inventoryFilterClauses(userId, { ...parseInventorySearchQuery({}), ...options, q }),
  ]
  // Row-level filters: unlike the aggregated search (inventory-search.ts),
  // which keeps every matching copy of a card that has at least one in the
  // collection, the list shows only the rows actually assigned to it.
  if (options.collectionId === UNASSIGNED_COLLECTION_ID) {
    clauses.push(isNull(ownedCard.collectionId))
  }
  else if (options.collectionId) {
    clauses.push(eq(ownedCard.collectionId, options.collectionId))
  }
  if (options.catalogCardId !== undefined) {
    clauses.push(eq(ownedCard.catalogCardId, options.catalogCardId))
  }
  const where = and(...clauses)

  const rows = db
    .select({
      id: ownedCard.id,
      catalogCardId: ownedCard.catalogCardId,
      collectionId: ownedCard.collectionId,
      quantity: ownedCard.quantity,
      note: ownedCard.note,
      createdAt: ownedCard.createdAt,
      updatedAt: ownedCard.updatedAt,
      // The stack's set code and rarity key (ADR 0034), `null` = unknown,
      // and the name of the set the code belongs to.
      setCode: ownedCard.setCode,
      rarity: ownedCard.rarity,
      setName: ownedSetNameSql(),
      // The picked artwork and its number (ADR 0041), `null` = the standard one.
      artworkId: ownedArtworkIdSql(),
      artworkNumber: ownedArtworkNumberSql(),
      artworkDropped: ownedArtworkDroppedSql(),
      cardName: catalogCard.name,
      cardNameDe: cardNameDeSql(),
      cardType: catalogCard.type,
      cardAttribute: catalogCard.attribute,
      // The start of the card text for the "Liste" row, in both languages
      // (ADR 0015; the client picks one). `substr` counts characters.
      cardTextExcerpt: sql<string>`substr(${catalogCard.desc}, 1, ${CARD_TEXT_EXCERPT_LENGTH})`,
      cardTextExcerptDe: sql<string | null>`substr(${cardDescDeSql()}, 1, ${CARD_TEXT_EXCERPT_LENGTH})`,
      cardRetiredAt: catalogCard.retiredAt,
      imageUrlSmall: ownedImageUrlSql('imageUrlSmall'),
      imageDe: ownedImageUrlSql('imageDe'),
    })
    .from(ownedCard)
    .innerJoin(catalogCard, eq(ownedCard.catalogCardId, catalogCard.id))
    .where(where)
    .orderBy(...listOrderBy(options.sort ?? 'recent', cardLocale))
    .limit(pageSize)
    .offset((page - 1) * pageSize)
    .all()

  const total = db
    .select({ count: sql<number>`count(distinct ${ownedCard.id})` })
    .from(ownedCard)
    .innerJoin(catalogCard, eq(ownedCard.catalogCardId, catalogCard.id))
    .where(where)
    .get()?.count ?? 0

  // `cardRetired`: YGOPRODeck no longer lists the card (ADR 0019).
  const items = rows.map(({ cardRetiredAt, ...row }) => ({ ...row, cardRetired: cardRetiredAt !== null }))

  return { items, total, page, pageSize }
}

/**
 * Total owned copies per catalog card for one user, summed across every
 * collection (see docs/adr/0002 and 0017: deck availability is "a simple
 * sum by catalog_card_id"). Cards the user does not own at all are absent
 * from the map.
 */
export function ownedQuantitiesByCard(db: Db, userId: string, catalogCardIds: number[]): Map<number, number> {
  if (catalogCardIds.length === 0) {
    return new Map()
  }

  const rows = db
    .select({
      catalogCardId: ownedCard.catalogCardId,
      owned: sql<number>`sum(${ownedCard.quantity})`,
    })
    .from(ownedCard)
    .where(and(eq(ownedCard.userId, userId), inArray(ownedCard.catalogCardId, catalogCardIds)))
    .groupBy(ownedCard.catalogCardId)
    .all()

  return new Map(rows.map(row => [row.catalogCardId, row.owned ?? 0]))
}

export interface OwnedCardPrinting {
  /** `null` = unknown: only listed for a card with a picked artwork, always without a rarity. */
  setCode: string | null
  rarity: string | null
  /** The picked artwork, `null` = the standard one (ADR 0041). */
  artworkId: number | null
}

/**
 * The printings of a card the user owns, across all collections, for the image
 * the card detail starts with: the artwork with the most copies first, as on
 * the gallery tile, and in it the known printing with the most copies. Copies
 * without a set code count only once an artwork is picked for the card.
 */
export function listOwnedPrintings(db: Db, userId: string, catalogCardId: number): OwnedCardPrinting[] {
  const stacks = db
    .select({
      setCode: ownedCard.setCode,
      rarity: ownedCard.rarity,
      artworkId: ownedArtworkIdSql(),
      quantity: ownedCard.quantity,
    })
    .from(ownedCard)
    .where(and(eq(ownedCard.userId, userId), eq(ownedCard.catalogCardId, catalogCardId)))
    .all()
  const withArtwork = stacks.some(stack => stack.artworkId !== null)

  const byArtwork = new Map<number | null, number>()
  const byPrinting = new Map<string, OwnedCardPrinting & { quantity: number }>()
  for (const { setCode, rarity, artworkId, quantity } of stacks) {
    byArtwork.set(artworkId, (byArtwork.get(artworkId) ?? 0) + quantity)
    if (setCode === null && !withArtwork) {
      continue
    }
    const printing = { setCode, rarity: setCode === null ? null : rarity, artworkId }
    const key = JSON.stringify(printing)
    byPrinting.set(key, { ...printing, quantity: (byPrinting.get(key)?.quantity ?? 0) + quantity })
  }

  return [...byPrinting.values()]
    .sort((a, b) => byArtwork.get(b.artworkId)! - byArtwork.get(a.artworkId)!
      || (a.artworkId ?? 0) - (b.artworkId ?? 0)
      || Number(a.setCode === null) - Number(b.setCode === null)
      || b.quantity - a.quantity
      || compareText(a.setCode ?? '', b.setCode ?? '')
      || compareText(a.rarity ?? '', b.rarity ?? ''))
    .map(({ quantity: _quantity, ...printing }) => printing)
}

/** By code unit, like SQLite's default order. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/**
 * Up to 20 catalog cards by name (English or German) or passcode, sorted by
 * the name in `cardLocale` (ADR 0015), for the inventory's card picker.
 */
export function searchCatalogCards(db: Db, q = '', cardLocale: AppLocale = 'en') {
  const term = q.trim()
  // A typed passcode resolves like in quick entry: an alternate artwork to
  // its card (ADR 0023), a retired one to its replacement (ADR 0019, #110).
  // The exact card sorts first.
  const passcode = /^\d+$/.test(term) && Number.isSafeInteger(Number(term)) ? Number(term) : null
  const exactId = passcode !== null ? resolvePasscode(db, passcode) : null
  // Catalog-wide: retired cards are not offered (ADR 0019).
  const where = and(
    activeCatalogCard(),
    term
      ? or(
          cardNameMatches(term),
          escapedLike(sql`${catalogCard.id}`, `%${escapeLikeTerm(term)}%`),
          exactId !== null ? eq(catalogCard.id, exactId) : undefined,
        )
      : undefined,
  )

  return db
    .select({
      id: catalogCard.id,
      name: catalogCard.name,
      nameDe: cardNameDeSql(),
      type: catalogCard.type,
      imageUrlSmall: primaryImageUrlSql('imageUrlSmall'),
      imageDe: primaryImageUrlSql('imageDe'),
    })
    .from(catalogCard)
    .where(where)
    .orderBy(...(exactId !== null ? [sql`${catalogCard.id} = ${exactId} desc`] : []), cardSortKey(cardLocale))
    .limit(20)
    .all()
}
