import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { useDb } from '../db'
import { catalogCard, catalogCardImage, catalogPrinting, catalogSet, ownedCard } from '../db/schema'
import { cardKindClause, parseCardKinds } from './card-kind-sql'
import { cardNameMatches, cardTextMatches, escapedLike, escapeLikeTerm } from './card-name-search'
import { imageUrlSql, ownedArtworkIdSql, primaryImageUrlSql } from './card-image-sql'
import { stackCentsSql } from './card-prices'
import { cardNameDeSql, cardSortKey } from './card-translation-sql'
import { parseQueryFlag } from './query-flag'
import { parseEuros } from '../../shared/card-price'
import { inventoryCopiesFilter, inventoryGallerySort, PLAYSET, UNASSIGNED_COLLECTION_ID } from '../../shared/inventory'
import type { InventoryCopiesFilter, InventoryGallerySort } from '../../shared/inventory'
import type { AppLocale } from '../../shared/locale'
import type { CardKind } from '../../shared/card-kind'
import { UNKNOWN_PRINTING_FILTER } from '../../shared/printing'
import { isRarityKey, RARITIES } from '../../shared/rarity'

export { UNASSIGNED_COLLECTION_ID }

type Db = ReturnType<typeof useDb>

export type InventorySearchSort = InventoryGallerySort

const DEFAULT_PAGE = 1
const DEFAULT_PAGE_SIZE = 24
const MAX_PAGE_SIZE = 60

export interface InventorySearchFilters {
  q?: string
  inText: boolean
  // `q` also finds the stacks whose note contains it.
  inNotes: boolean
  // The grouped "Kartenart" filter (shared/card-kind.ts), next to the exact `type`.
  kind: CardKind[]
  type: string[]
  attribute: string[]
  race: string[]
  level: number[]
  // Set ids (`catalog_set.id`) and/or `UNKNOWN_PRINTING_FILTER` (ADR 0034):
  // only the stacks whose set code is in one of these sets, or that have no
  // set code. A row filter, so the quantities count those stacks only.
  set: string[]
  // Rarity keys and/or `UNKNOWN_PRINTING_FILTER`, a row filter like `set`.
  rarity: string[]
  // By all copies of the card, whatever the other filters leave of them.
  copies?: InventoryCopiesFilter
  // Only the stacks with a note.
  notes: boolean
  // Only the stacks without a price, or with one in this range (euro cents,
  // both ends included). Never set while prices are off (ADR 0043).
  noPrice: boolean
  priceMin?: number
  priceMax?: number
  // A collection id owned by the caller, or `UNASSIGNED_COLLECTION_ID`.
  collectionId?: string
  // With a real `collectionId`: only that collection's copies count, in the
  // quantities and the breakdown too (`?scoped=1`). Off, the collection only
  // gates which cards qualify (see `buildInventorySearchWhere`).
  scoped: boolean
  sort: InventorySearchSort
  page: number
  pageSize: number
}

function toValueList(raw: unknown): unknown[] {
  if (raw === undefined || raw === null) {
    return []
  }
  return Array.isArray(raw) ? raw : [raw]
}

// Accepts repeated query params (`type=A&type=B`) and/or CSV (`type=A,B`).
function toStringArray(raw: unknown): string[] {
  const out: string[] = []
  for (const value of toValueList(raw)) {
    if (typeof value !== 'string') {
      continue
    }
    for (const part of value.split(',')) {
      const trimmed = part.trim()
      if (trimmed !== '') {
        out.push(trimmed)
      }
    }
  }
  return out
}

function toIntArray(raw: unknown): number[] {
  return toStringArray(raw)
    .map(value => Number(value))
    .filter(value => Number.isInteger(value))
}

function toTrimmedString(raw: unknown): string | undefined {
  const value = Array.isArray(raw) ? raw[0] : raw
  if (typeof value !== 'string') {
    return undefined
  }
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

function toCents(raw: unknown): number | undefined {
  return parseEuros(toTrimmedString(raw) ?? '') ?? undefined
}

function toPositiveInt(raw: unknown, fallback: number): number {
  const value = Array.isArray(raw) ? raw[0] : raw
  if (value === undefined || value === null || value === '') {
    return fallback
  }
  const numberValue = typeof value === 'number' ? value : Number(value)
  return Number.isInteger(numberValue) && numberValue >= 1 ? numberValue : fallback
}

function clampInt(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/**
 * Coerces raw query params (as returned by h3's `getQuery`) into a typed,
 * clamped filter set. Never throws — unknown params (including the former
 * `setId`/`language`/`condition`/`edition` filters, ADR 0017; the set filter
 * is `set` since ADR 0034) are ignored and
 * invalid paging falls back to defaults, matching the project's hand-rolled
 * (no Zod) validation style.
 *
 * `prices` says whether prices are shown (`shownPriceDate`). While they are
 * off, the sorts and filters by price are ignored too: an order would tell
 * what the prices are (ADR 0043).
 */
export function parseInventorySearchQuery(rawQuery: Record<string, unknown>, prices = false): InventorySearchFilters {
  const pageSize = clampInt(toPositiveInt(rawQuery.pageSize, DEFAULT_PAGE_SIZE), 1, MAX_PAGE_SIZE)

  return {
    q: toTrimmedString(rawQuery.q),
    inText: parseQueryFlag(rawQuery.inText),
    inNotes: parseQueryFlag(rawQuery.inNotes),
    kind: parseCardKinds(toStringArray(rawQuery.kind)),
    type: toStringArray(rawQuery.type),
    attribute: toStringArray(rawQuery.attribute),
    race: toStringArray(rawQuery.race),
    level: toIntArray(rawQuery.level),
    set: toStringArray(rawQuery.set),
    rarity: toStringArray(rawQuery.rarity).filter(key => key === UNKNOWN_PRINTING_FILTER || isRarityKey(key)),
    copies: inventoryCopiesFilter(toTrimmedString(rawQuery.copies)),
    notes: parseQueryFlag(rawQuery.notes),
    noPrice: prices && parseQueryFlag(rawQuery.noPrice),
    priceMin: prices ? toCents(rawQuery.priceMin) : undefined,
    priceMax: prices ? toCents(rawQuery.priceMax) : undefined,
    collectionId: toTrimmedString(rawQuery.collectionId),
    scoped: parseQueryFlag(rawQuery.scoped),
    sort: inventoryGallerySort(Array.isArray(rawQuery.sort) ? rawQuery.sort[0] : rawQuery.sort, prices),
    page: toPositiveInt(rawQuery.page, DEFAULT_PAGE),
    pageSize,
  }
}

/** All filters but the collection, which the search and the "Liste" treat differently. */
export type InventoryFilters = Omit<InventorySearchFilters, 'collectionId' | 'scoped' | 'sort' | 'page' | 'pageSize'>

/**
 * The WHERE clauses of the filters that the aggregated search below and the
 * inventory list (`listOwnedCards`) share: the search text, the card's
 * kind/type/attribute/race/level, and what is known about the stack itself
 * (set, rarity, note, price). The outer query must join `owned_card` with
 * `catalog_card`, both unaliased. Those about the stack are row filters: a
 * card's quantities then count the stacks that match.
 */
export function inventoryFilterClauses(userId: string, filters: InventoryFilters): SQL[] {
  const clauses: SQL[] = []

  if (filters.q) {
    // Bilingual: English and German names (and texts with `inText`), ADR 0015.
    clauses.push(or(
      cardNameMatches(filters.q),
      filters.inText ? cardTextMatches(filters.q) : undefined,
      filters.inNotes ? escapedLike(ownedCard.note, `%${escapeLikeTerm(filters.q)}%`) : undefined,
    )!)
  }

  const kindClause = cardKindClause(filters.kind)
  if (kindClause) {
    clauses.push(kindClause)
  }
  if (filters.type.length > 0) {
    clauses.push(inArray(catalogCard.type, filters.type) as SQL)
  }
  if (filters.attribute.length > 0) {
    clauses.push(inArray(catalogCard.attribute, filters.attribute) as SQL)
  }
  if (filters.race.length > 0) {
    clauses.push(inArray(catalogCard.race, filters.race) as SQL)
  }
  if (filters.level.length > 0) {
    clauses.push(inArray(catalogCard.level, filters.level) as SQL)
  }

  const setClause = printingSetFilterClause(filters.set)
  if (setClause) {
    clauses.push(setClause)
  }
  if (filters.rarity.length > 0) {
    clauses.push(or(
      inArray(ownedCard.rarity, filters.rarity),
      filters.rarity.includes(UNKNOWN_PRINTING_FILTER) ? isNull(ownedCard.rarity) : undefined,
    )!)
  }
  if (filters.notes) {
    clauses.push(isNotNull(ownedCard.note))
  }
  if (filters.copies) {
    const copies = sql`(
      SELECT sum(oc_copies.quantity) FROM ${ownedCard} AS oc_copies
      WHERE oc_copies.user_id = ${userId} AND oc_copies.catalog_card_id = ${ownedCard.catalogCardId}
    )`
    clauses.push(filters.copies === 'duplicates' ? gt(copies, PLAYSET) : eq(copies, 1))
  }
  if (filters.noPrice) {
    clauses.push(isNull(stackCentsSql()))
  }
  if (filters.priceMin !== undefined || filters.priceMax !== undefined) {
    clauses.push(sql`${stackCentsSql()} BETWEEN ${filters.priceMin ?? 0} AND ${filters.priceMax ?? Number.MAX_SAFE_INTEGER}`)
  }

  return clauses
}

/**
 * The order of the aggregated search. A card's copies can differ in price and
 * set code: high to low goes by its dearest copy, low to high by its cheapest,
 * the value adds up all copies with a price, and the first set code counts.
 * Only the stacks that match the filters do. Without a price or set code a
 * card comes last. "By name" is the name in the card language (ADR 0015).
 */
export function inventorySearchOrderBy(sort: InventorySearchSort, cardLocale: AppLocale): SQL[] {
  const nameKey = cardSortKey(cardLocale)
  const totalQuantity = sql`sum(${ownedCard.quantity})`
  const value = sql`sum(${stackCentsSql()} * ${ownedCard.quantity})`
  const byName = [asc(nameKey), asc(catalogCard.id)]
  switch (sort) {
    case 'name':
      return byName
    case '-name':
      return [desc(nameKey), asc(catalogCard.id)]
    case 'price':
      return [sql`min(${stackCentsSql()}) ASC NULLS LAST`, ...byName]
    case '-price':
      return [sql`max(${stackCentsSql()}) DESC NULLS LAST`, ...byName]
    case 'value':
      return [sql`${value} ASC NULLS LAST`, ...byName]
    case '-value':
      return [sql`${value} DESC NULLS LAST`, ...byName]
    case 'quantity':
      return [desc(totalQuantity), ...byName]
    case 'quantity-asc':
      return [asc(totalQuantity), ...byName]
    case 'set-code':
      return [sql`min(${ownedCard.setCode}) ASC NULLS LAST`, ...byName]
    case 'newest':
      return [desc(catalogCard.tcgDate), ...byName]
  }
}

/**
 * The name of the set an owned stack's set code belongs to (ADR 0034), or
 * NULL without a set code (or one the catalog no longer lists). A subquery,
 * since several printings (one per rarity) share a set code, and a reprint
 * can reuse one under another set name (LC01-EN004): the printing with the
 * stack's rarity wins.
 */
export function ownedSetNameSql(): SQL<string | null> {
  return sql<string | null>`(
    SELECT ${catalogSet.name} FROM ${catalogPrinting}
    INNER JOIN ${catalogSet} ON ${catalogSet.id} = ${catalogPrinting.setId}
    WHERE ${catalogPrinting.cardId} = ${ownedCard.catalogCardId}
      AND ${catalogPrinting.setCode} = ${ownedCard.setCode}
    ORDER BY ${catalogPrinting.rarityKey} IS ${ownedCard.rarity} DESC, ${catalogSet.name}
    LIMIT 1
  )`
}

/**
 * The set filter (ADR 0034) as a row clause on `owned_card`: the stacks whose
 * set code belongs to one of `sets`, plus, with `UNKNOWN_PRINTING_FILTER`,
 * the stacks without a set code. `undefined` without a filter. No join
 * needed: the set is looked up in a subquery.
 */
export function printingSetFilterClause(sets: string[]): SQL | undefined {
  if (sets.length === 0) {
    return undefined
  }
  const setIds = sets.filter(set => set !== UNKNOWN_PRINTING_FILTER)
  const clauses: SQL[] = []
  if (setIds.length > 0) {
    clauses.push(sql`EXISTS (
      SELECT 1 FROM ${catalogPrinting}
      WHERE ${catalogPrinting.cardId} = ${ownedCard.catalogCardId}
        AND ${catalogPrinting.setCode} = ${ownedCard.setCode}
        AND ${inArray(catalogPrinting.setId, setIds)}
    )`)
  }
  if (setIds.length < sets.length) {
    clauses.push(isNull(ownedCard.setCode) as SQL)
  }
  return clauses.length === 1 ? clauses[0] : (or(...clauses) as SQL)
}

/**
 * Builds the Drizzle WHERE condition for the aggregated inventory search,
 * scoped to `userId`. Pure and HTTP-free so it can be unit tested directly.
 *
 * `collectionId` (when not `UNASSIGNED_COLLECTION_ID`) is intentionally an
 * `EXISTS` check correlated only on `catalog_card_id` (not on the row being
 * evaluated) — it gates *which* cards qualify without restricting which of
 * that card's owned rows are summed/broken down, so a card's full
 * cross-collection picture is preserved even when filtering by collection.
 * The deck builder's "Quelle" asks for `scoped` instead: then it is a plain
 * row filter, and the quantities are that collection's copies only.
 */
export function buildInventorySearchWhere(userId: string, filters: InventorySearchFilters): SQL {
  const clauses: SQL[] = [eq(ownedCard.userId, userId), ...inventoryFilterClauses(userId, filters)]

  if (filters.collectionId) {
    clauses.push(
      filters.collectionId === UNASSIGNED_COLLECTION_ID
        ? (isNull(ownedCard.collectionId) as SQL)
        : filters.scoped
          ? (eq(ownedCard.collectionId, filters.collectionId) as SQL)
          : sql`EXISTS (
            SELECT 1 FROM ${ownedCard} AS oc_collection_filter
            WHERE oc_collection_filter.catalog_card_id = ${ownedCard.catalogCardId}
              AND oc_collection_filter.user_id = ${userId}
              AND oc_collection_filter.collection_id = ${filters.collectionId}
          )`,
    )
  }

  return and(...clauses) as SQL
}

export interface InventorySearchFacets {
  types: string[]
  attributes: string[]
  races: string[]
  levels: number[]
  /** The sets of the set codes the user owns (ADR 0034), by name. */
  sets: Array<{ id: string, name: string }>
  /** Whether some stack has no set code, for the "printing unknown" option. */
  hasUnknownPrinting: boolean
  /** The keys of the rarities the user owns, in `RARITIES` order. */
  rarities: string[]
  /** Whether some stack has no rarity, for the "rarity unknown" option. */
  hasUnknownRarity: boolean
}

function isNonEmptyString(value: string | null | undefined): value is string {
  return typeof value === 'string' && value !== ''
}

function uniqueSortedStrings(values: Array<string | null | undefined>): string[] {
  return Array.from(new Set(values.filter(isNonEmptyString))).sort((a, b) => a.localeCompare(b))
}

/**
 * The filter options of the inventory search: the distinct catalog values
 * over every card the user owns, and the sets of the owned set codes
 * (ADR 0034). No language, condition or edition filters (ADR 0017).
 */
export function loadInventorySearchFacets(db: Db, userId: string): InventorySearchFacets {
  const rows = db
    .selectDistinct({
      type: catalogCard.type,
      attribute: catalogCard.attribute,
      race: catalogCard.race,
      level: catalogCard.level,
    })
    .from(ownedCard)
    .innerJoin(catalogCard, eq(ownedCard.catalogCardId, catalogCard.id))
    .where(eq(ownedCard.userId, userId))
    .all()

  const sets = db
    .selectDistinct({ id: catalogSet.id, name: catalogSet.name })
    .from(ownedCard)
    .innerJoin(catalogPrinting, and(
      eq(catalogPrinting.cardId, ownedCard.catalogCardId),
      eq(catalogPrinting.setCode, ownedCard.setCode),
    ))
    .innerJoin(catalogSet, eq(catalogPrinting.setId, catalogSet.id))
    .where(eq(ownedCard.userId, userId))
    .all()
    .sort((a, b) => a.name.localeCompare(b.name))
  const hasUnknownPrinting = db
    .select({ id: ownedCard.id })
    .from(ownedCard)
    .where(and(eq(ownedCard.userId, userId), isNull(ownedCard.setCode)))
    .limit(1)
    .get() !== undefined
  const rarities = new Set(db
    .selectDistinct({ rarity: ownedCard.rarity })
    .from(ownedCard)
    .where(eq(ownedCard.userId, userId))
    .all()
    .map(row => row.rarity))

  const levels = Array.from(
    new Set(rows.map(row => row.level).filter((level): level is number => level !== null)),
  ).sort((a, b) => a - b)

  return {
    types: uniqueSortedStrings(rows.map(row => row.type)),
    attributes: uniqueSortedStrings(rows.map(row => row.attribute)),
    // Skill Cards store the story character's (truncated) name in `race`, not
    // a real monster race — excluded from the "Monsterart" facet (UX review
    // #17), matching `getCatalogFacets` in server/utils/catalog-search.ts.
    races: uniqueSortedStrings(rows.filter(row => row.type !== 'Skill Card').map(row => row.race)),
    levels,
    sets,
    hasUnknownPrinting,
    rarities: RARITIES.filter(({ key }) => rarities.has(key)).map(({ key }) => key),
    hasUnknownRarity: rarities.has(null),
  }
}

export interface InventoryCardDisplay {
  catalogCardId: number
  name: string
  /** Official German name (ADR 0015); null when there is none. */
  nameDe: string | null
  type: string
  attribute: string | null
  race: string | null
  level: number | null
  /** A Link monster's rating; null for other cards. */
  linkval: number | null
  atk: number | null
  def: number | null
  imageSmall: string | null
  /** Our drawn German image of the same artwork (ADR 0042); null when there is none. */
  imageDe: string | null
  imageLarge: string | null
  /** YGOPRODeck no longer lists the card (ADR 0019); it stays in the inventory. */
  retired: boolean
}

/**
 * Loads the catalog display fields (name, stats, primary artwork) for a page
 * of inventory search results. The primary artwork (ADR 0025) is the same
 * rule every list uses; its ordering is deterministic, so the small and large
 * URLs always come from the same art variant.
 */
export function loadInventoryCardDisplay(db: Db, catalogCardIds: number[]): Map<number, InventoryCardDisplay> {
  const display = new Map<number, InventoryCardDisplay>()
  if (catalogCardIds.length === 0) {
    return display
  }

  const cards = db
    .select({
      catalogCardId: catalogCard.id,
      name: catalogCard.name,
      nameDe: cardNameDeSql(),
      type: catalogCard.type,
      attribute: catalogCard.attribute,
      race: catalogCard.race,
      level: catalogCard.level,
      linkval: catalogCard.linkval,
      atk: catalogCard.atk,
      def: catalogCard.def,
      imageSmall: primaryImageUrlSql('imageUrlSmall'),
      imageDe: primaryImageUrlSql('imageDe'),
      imageLarge: primaryImageUrlSql('imageUrl'),
      retiredAt: catalogCard.retiredAt,
    })
    .from(catalogCard)
    .where(inArray(catalogCard.id, catalogCardIds))
    .all()

  for (const { retiredAt, ...card } of cards) {
    display.set(card.catalogCardId, {
      ...card,
      imageSmall: card.imageSmall ?? card.imageLarge,
      retired: retiredAt !== null,
    })
  }

  return display
}

/** The picked artwork a tile shows instead of the standard one (ADR 0041). */
export interface OwnedArtworkDisplay {
  id: number
  imageSmall: string | null
  /** Our drawn German image of the same artwork (ADR 0042); null when there is none. */
  imageDe: string | null
  imageLarge: string | null
}

/**
 * The artwork the user owns the most copies of, per card, among the stacks
 * `where` selects (a query over `owned_card` joined with `catalog_card`). Only
 * cards whose winner is a picked artwork are in the map; every other card
 * shows its standard one, which also wins a tie.
 */
export function loadMostOwnedArtworks(db: Db, where: SQL, catalogCardIds: number[]): Map<number, OwnedArtworkDisplay> {
  if (catalogCardIds.length === 0) {
    return new Map()
  }
  const stacks = db
    .select({
      catalogCardId: ownedCard.catalogCardId,
      artworkId: ownedArtworkIdSql(),
      quantity: ownedCard.quantity,
    })
    .from(ownedCard)
    .innerJoin(catalogCard, eq(ownedCard.catalogCardId, catalogCard.id))
    .where(and(where, inArray(ownedCard.catalogCardId, catalogCardIds)))
    .all()

  const copies = new Map<number, Map<number | null, number>>()
  for (const { catalogCardId, artworkId, quantity } of stacks) {
    const ofCard = copies.get(catalogCardId) ?? new Map<number | null, number>()
    ofCard.set(artworkId, (ofCard.get(artworkId) ?? 0) + quantity)
    copies.set(catalogCardId, ofCard)
  }
  const winners = [...copies].flatMap(([, ofCard]) => {
    const [[artworkId]] = [...ofCard].sort(([a, copiesA], [b, copiesB]) => copiesB - copiesA || (a ?? 0) - (b ?? 0)) as [[number | null, number]]
    return artworkId === null ? [] : [artworkId]
  })
  if (winners.length === 0) {
    return new Map()
  }

  const images = db
    .select({
      id: catalogCardImage.id,
      cardId: catalogCardImage.cardId,
      imageSmall: catalogCardImage.imageUrlSmall,
      imageDe: imageUrlSql('imageDe'),
      imageLarge: catalogCardImage.imageUrl,
    })
    .from(catalogCardImage)
    .where(inArray(catalogCardImage.id, winners))
    .all()
  return new Map(images.map(({ cardId, imageSmall, ...image }) => [cardId, { ...image, imageSmall: imageSmall ?? image.imageLarge }]))
}
