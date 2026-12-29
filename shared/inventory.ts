// Special `collectionId` value selecting owned cards that are not assigned
// to any collection (i.e. `owned_card.collection_id IS NULL`). Shared by the
// inventory endpoints and the `/inventory` page (`?collectionId=__none__`).
export const UNASSIGNED_COLLECTION_ID = '__none__'

/**
 * Upper bound for a single owned-card stack. Guards against a typo (or a
 * misparsed entry line) turning into a five-digit quantity. The server
 * rejects more (`quantity_too_large`); the quantity steppers stop here.
 */
export const MAX_OWNED_QUANTITY = 999

/**
 * How many characters of the card text a "Liste" row of the inventory gets
 * (`GET /api/inventory`'s `cardTextExcerpt` / `cardTextExcerptDe`). The row
 * clamps it to two lines and adds "…" when the text was cut.
 */
export const CARD_TEXT_EXCERPT_LENGTH = 240

export type InventoryView = 'list' | 'gallery'

/**
 * The sorts by a price (ADR 0043), offered only while prices are shown:
 * `price` = one copy, `value` = price × quantity, `-` = high to low. Cards
 * without a price come last in all four.
 */
export const INVENTORY_PRICE_SORTS = ['-price', 'price', '-value', 'value'] as const

/**
 * The sorts of the gallery (`GET /api/inventory/search`); the first one is its
 * default. `quantity` is high to low, and has been in links since before
 * `quantity-asc`.
 */
export const INVENTORY_GALLERY_SORTS = ['name', '-name', ...INVENTORY_PRICE_SORTS, 'quantity', 'quantity-asc', 'set-code', 'newest'] as const

/** The list's sorts (`GET /api/inventory`): the gallery's and, as the default, "recently changed". */
export const INVENTORY_LIST_SORTS = ['recent', ...INVENTORY_GALLERY_SORTS] as const

export type InventoryGallerySort = typeof INVENTORY_GALLERY_SORTS[number]
export type InventoryListSort = typeof INVENTORY_LIST_SORTS[number]

/** `sorts` without the ones by a price while prices are off. */
export function offeredSorts<T extends InventoryListSort>(sorts: readonly T[], prices: boolean): T[] {
  return sorts.filter(sort => prices || !(INVENTORY_PRICE_SORTS as readonly string[]).includes(sort))
}

/** `value` when the gallery offers that sort, else its default. */
export function inventoryGallerySort(value: unknown, prices: boolean): InventoryGallerySort {
  return offeredSorts(INVENTORY_GALLERY_SORTS, prices).find(sort => sort === value) ?? 'name'
}

/** `value` when the list offers that sort, else its default. */
export function inventoryListSort(value: unknown, prices: boolean): InventoryListSort {
  return offeredSorts(INVENTORY_LIST_SORTS, prices).find(sort => sort === value) ?? 'recent'
}

/** A playset: a deck takes at most this many copies of a card. */
export const PLAYSET = 3

/**
 * The filter by the copies of a card, across all its printings and
 * collections: more than a playset, or just one.
 */
export const INVENTORY_COPIES_FILTERS = ['duplicates', 'singletons'] as const
export type InventoryCopiesFilter = typeof INVENTORY_COPIES_FILTERS[number]

export function inventoryCopiesFilter(value: unknown): InventoryCopiesFilter | undefined {
  return INVENTORY_COPIES_FILTERS.find(filter => filter === value)
}
