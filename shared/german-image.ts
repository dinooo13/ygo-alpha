// The drawn German list images (ADR 0042): what the server, the lists and
// `pnpm images:german` have to agree on.

/** Where the lists load them; an artwork id follows. */
export const GERMAN_IMAGE_PATH = '/api/catalog/german-images'

/** A little sharper than YGOPRODeck's small scan (268 px) and, as a WebP, about as large a file. */
export const GERMAN_IMAGE_WIDTH = 336
export const GERMAN_IMAGE_HEIGHT = 490

/** What an image shows, as a short hash. It ends up in URLs. */
export const GERMAN_IMAGE_KEY = /^[\da-z-]{1,40}$/

/** A card as `GET /api/admin/catalog/german-images` lists it: everything that is drawn on it. */
export interface GermanImageCard {
  card: {
    id: number
    name: string
    nameDe: string | null
    type: string
    frameType: string | null
    desc: string
    descDe: string | null
    race: string | null
    attribute: string | null
    atk: number | null
    def: number | null
    level: number | null
    linkval: number | null
    scale: number | null
    linkMarkers: string[] | null
    typeLine: string[] | null
  }
  /** The card's artworks, the primary one first. */
  images: Array<{
    id: number
    /** What the stored German image shows; null when there is none. */
    key: string | null
    /** Whether the server has its own copy of the artwork already. */
    artworkStored: boolean
  }>
}

export interface GermanImageCardPage {
  cards: GermanImageCard[]
  /** Pass as `after` for the next page; null on the last one. */
  next: number | null
}
