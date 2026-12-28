// A card's primary artwork (ADR 0025): the image whose id is the card's id
// (YGOPRODeck's main art, the passcode printed on the card), else the lowest
// image id. Every list, cover and the card detail use it, so a card shows the
// same picture everywhere.
//
// Like card-translation-sql.ts, the default card-id column is `catalog_card.id`
// by its table name: a query using the default selects from or joins
// `catalog_card` unaliased and does not join `catalog_card_image` itself.
//
// The subquery is a nested `sql` chunk on purpose: in a single-table select
// drizzle writes the selection's top-level column chunks without their table
// name, and an unqualified `id` inside the subquery would be the image's id.

import { asc, sql, type SQL } from 'drizzle-orm'
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core'
import { GERMAN_IMAGE_PATH } from '../../shared/german-image'
import { catalogCard, catalogCardImage, ownedCard } from '../db/schema'

/** ORDER BY for one card's images: the primary artwork first, then by id. */
export function primaryImageFirst(): SQL[] {
  return [sql`(${catalogCardImage.id} = ${catalogCardImage.cardId}) desc`, asc(catalogCardImage.id)]
}

/**
 * YGOPRODeck's scans, large and small, or `imageDe`: our drawn German image of
 * the same artwork (ADR 0042), null where there is none. The key in its URL
 * changes with the picture, so browsers never keep an outdated one.
 */
export type ImageColumn = 'imageUrl' | 'imageUrlSmall' | 'imageDe'

export function imageUrlSql(column: ImageColumn): SQL<string | null> {
  return column === 'imageDe'
    ? sql<string | null>`${`${GERMAN_IMAGE_PATH}/`} || ${catalogCardImage.id} || '?v=' || ${catalogCardImage.germanImageKey}`
    : sql<string | null>`${catalogCardImage[column]}`
}

/** A URL of the card's primary artwork, or null without an image (a scalar subquery on `idx_image_card`). */
export function primaryImageUrlSql(
  column: ImageColumn,
  cardId: AnySQLiteColumn | SQL = catalogCard.id,
): SQL<string | null> {
  const subquery = sql`select ${imageUrlSql(column)} from ${catalogCardImage}
    where ${catalogCardImage.cardId} = ${cardId}
    order by ${sql.join(primaryImageFirst(), sql`, `)}
    limit 1`
  return sql<string | null>`(${subquery})`
}

// The picked artwork of an owned stack (ADR 0041). `owned_card.artwork_id` can
// name an image the catalog no longer lists for the card, or has made the
// primary one since; the stack then shows the standard artwork. These read
// `owned_card`, which the query selects from or joins unaliased.

/** The stack's picked artwork, or null when it shows the standard one. */
export function ownedArtworkIdSql(): SQL<number | null> {
  const primary = sql`select ${catalogCardImage.id} from ${catalogCardImage}
    where ${catalogCardImage.cardId} = ${ownedCard.catalogCardId}
    order by ${sql.join(primaryImageFirst(), sql`, `)}
    limit 1`
  const subquery = sql`select ${catalogCardImage.id} from ${catalogCardImage}
    where ${catalogCardImage.id} = ${ownedCard.artworkId}
      and ${catalogCardImage.cardId} = ${ownedCard.catalogCardId}
      and ${catalogCardImage.id} <> (${primary})`
  return sql<number | null>`(${subquery})`
}

/** Whether the stack has a pick that no longer counts, so picking the standard artwork still changes it. */
export function ownedArtworkDroppedSql(): SQL<boolean> {
  return sql`(${ownedCard.artworkId} is not null and ${ownedArtworkIdSql()} is null)`.mapWith(Boolean)
}

/** The picked artwork's place among the card's images, primary first ("Artwork 2"), or null like `ownedArtworkIdSql`. */
export function ownedArtworkNumberSql(): SQL<number | null> {
  const place = sql`select count(*) from ${catalogCardImage}
    where ${catalogCardImage.cardId} = ${ownedCard.catalogCardId}
      and (${catalogCardImage.id} = ${ownedCard.catalogCardId}
        or (${catalogCardImage.id} <= ${ownedCard.artworkId} and ${ownedCard.artworkId} <> ${ownedCard.catalogCardId}))`
  return sql<number | null>`case when ${ownedArtworkIdSql()} is not null then (${place}) end`
}

/** A URL of the artwork the stack shows: the picked one, else the primary one. */
export function ownedImageUrlSql(column: ImageColumn): SQL<string | null> {
  const subquery = sql`select ${imageUrlSql(column)} from ${catalogCardImage}
    where ${catalogCardImage.cardId} = ${ownedCard.catalogCardId}
    order by ${sql.join([sql`(${catalogCardImage.id} = ${ownedCard.artworkId}) desc`, ...primaryImageFirst()], sql`, `)}
    limit 1`
  return sql<string | null>`(${subquery})`
}
