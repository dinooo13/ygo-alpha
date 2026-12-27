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

/** The sorts of the gallery (`GET /api/inventory/search`); the first one is its default. */
export const INVENTORY_GALLERY_SORTS = ['name', '-name', 'quantity', 'newest'] as const

/** The list's sorts (`GET /api/inventory`): the gallery's and, as the default, "recently changed". */
export const INVENTORY_LIST_SORTS = ['recent', ...INVENTORY_GALLERY_SORTS] as const

export type InventoryGallerySort = typeof INVENTORY_GALLERY_SORTS[number]
export type InventoryListSort = typeof INVENTORY_LIST_SORTS[number]

/** `value` when the gallery has that sort, else its default. */
export function inventoryGallerySort(value: unknown): InventoryGallerySort {
  return INVENTORY_GALLERY_SORTS.find(sort => sort === value) ?? 'name'
}

/** `value` when the list has that sort, else its default. */
export function inventoryListSort(value: unknown): InventoryListSort {
  return INVENTORY_LIST_SORTS.find(sort => sort === value) ?? 'recent'
}
