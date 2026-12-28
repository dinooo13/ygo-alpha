// Types of the shared card detail overlay (`CardDetailModal`, #88).

/** `GET /api/catalog/cards/:id`: the card with both languages, its printings and its scans. */
export interface CatalogCardDetail {
  card: {
    id: number
    name: string
    nameDe: string | null
    type: string
    frameType: string | null
    desc: string
    descDe: string | null
    race: string | null
    archetype: string | null
    attribute: string | null
    atk: number | null
    def: number | null
    level: number | null
    linkval: number | null
    scale: number | null
    linkMarkers: string[] | null
    /** The printed monster type line in English (ADR 0038); null for other cards and before a sync filled it. */
    typeLine: string[] | null
    banlistInfo: Record<string, string> | null
    tcgDate: string | null
    ocgDate: string | null
    ygoprodeckUrl: string | null
    /** YGOPRODeck no longer lists the card (ADR 0019); it still resolves by id. */
    retired: boolean
    /** The active card a retired one was renumbered to, if any. */
    replacedById: number | null
  }
  printings: Array<{
    /** `catalog_printing.id` (ADR 0034); older fixtures may lack it. */
    id?: string
    setCode: string
    setName: string
    /** YGOPRODeck's rarity text. */
    rarity: string | null
    /** The rarity key it maps to (ADR 0034); older fixtures may lack it. */
    rarityKey?: string | null
  }>
  images: Array<{
    id: number
    imageUrl: string
    imageUrlSmall: string | null
    imageUrlCropped: string | null
    /** Our drawn German image (ADR 0042), null where there is none; older fixtures may lack it. */
    imageDe?: string | null
  }>
  /**
   * What the user owns (`listOwnedPrintings`), the one the image starts with
   * first; older fixtures may lack it.
   */
  ownedPrintings?: Array<Omit<OwnedPrinting, 'focused'>>
}

/**
 * What the caller already knows about the card (a catalog tile, an inventory
 * search result), shown at once while the full detail loads.
 */
export interface CardDetailPreview {
  name: string
  nameDe?: string | null
  type: string
  frameType?: string | null
  attribute: string | null
  race?: string | null
  level: number | null
  /** A Link monster's rating. */
  linkval?: number | null
  atk: number | null
  def: number | null
  imageSmall?: string | null
  imageLarge?: string | null
  /** The drawn German image of the same artwork (ADR 0042). */
  imageDe?: string | null
  /** The picked artwork the images show (ADR 0041); null or left out = the standard one. */
  artworkId?: number | null
}

/**
 * `catalog` adds the English name, printings and release dates; `deck` (the
 * deck editor) is `catalog` without the printings; `inventory` shows only the card.
 */
export type CardDetailVariant = 'catalog' | 'deck' | 'inventory'

/** Copies the user owns, for the image of the overlay (ADR 0038, ADR 0041). */
export interface OwnedPrinting {
  /** `null` = unknown: nothing to draw, but they can have an artwork. */
  setCode: string | null
  /** Rarity key, `null` = unknown. */
  rarity: string | null
  /** The picked artwork; `null` = the standard one, left out = not known. */
  artworkId?: number | null
  /** The inventory rows with these copies, so the image follows one that is edited. */
  rowIds?: string[]
  /** The overlay was opened from a row with these copies: the image starts with them. */
  focused: boolean
}

/** The card an overlay action works on (the shape `AddToInventoryModal` takes). */
export interface CardDetailSummary {
  id: number
  name: string
  nameDe?: string | null
  type: string
}
