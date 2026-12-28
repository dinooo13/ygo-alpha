// The drawn German list images (ADR 0042): `card-images-de/<artwork id>.webp`
// next to the database, and `catalog_card_image.german_image_key`, which says
// what each one shows. The server draws nothing: `pnpm images:german` does,
// and sends the finished images.
import { existsSync, readdirSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { asc, eq, gt, inArray } from 'drizzle-orm'
import { GERMAN_IMAGE_HEIGHT, GERMAN_IMAGE_WIDTH } from '../../shared/german-image'
import type { GermanImageCardPage } from '../../shared/german-image'
import { resolveDbPath, type useDb } from '../db'
import { catalogCard, catalogCardImage } from '../db/schema'
import { primaryImageFirst } from './card-image-sql'
import { cardDescDeSql, cardNameDeSql } from './card-translation-sql'
import { writeImageFile } from './image-file'

type Db = ReturnType<typeof useDb>

/** Several times the largest image we have seen. */
export const MAX_GERMAN_IMAGE_BYTES = 256 * 1024

const MAX_GERMAN_IMAGE_CARDS = 500

export function germanImageDir(): string {
  return join(dirname(resolveDbPath()), 'card-images-de')
}

export function germanImagePath(dir: string, id: number): string {
  return join(dir, `${id}.webp`)
}

/**
 * Whether the file is exactly what the script sends: one lossy WebP picture of
 * the list images' size, complete, without metadata or anything after it.
 */
export function isGermanImage(file: Buffer): boolean {
  if (file.length <= 30) {
    return false
  }
  const pictureEnd = 20 + file.readUInt32LE(16)
  return file.toString('latin1', 0, 4) === 'RIFF'
    && file.readUInt32LE(4) === file.length - 8
    && file.toString('latin1', 8, 16) === 'WEBPVP8 '
    // Chunks are padded to an even length, with a zero.
    && file.length === pictureEnd + pictureEnd % 2
    && (pictureEnd % 2 === 0 || file.at(-1) === 0)
    // A key frame, then its start code and size.
    && (file[20]! & 1) === 0
    && file.toString('hex', 23, 26) === '9d012a'
    && file.readUInt16LE(26) === GERMAN_IMAGE_WIDTH
    && file.readUInt16LE(28) === GERMAN_IMAGE_HEIGHT
}

/** The next cards after the id `after`, with everything that is drawn on them and what is there already. */
export function listGermanImageCards(
  db: Db,
  { imageDir, artworkIds, after, limit = MAX_GERMAN_IMAGE_CARDS }: { imageDir: string, artworkIds: Set<number>, after: number, limit?: number },
): GermanImageCardPage {
  const cards = db
    .select({
      id: catalogCard.id,
      name: catalogCard.name,
      nameDe: cardNameDeSql(),
      type: catalogCard.type,
      frameType: catalogCard.frameType,
      desc: catalogCard.desc,
      descDe: cardDescDeSql(),
      race: catalogCard.race,
      attribute: catalogCard.attribute,
      atk: catalogCard.atk,
      def: catalogCard.def,
      level: catalogCard.level,
      linkval: catalogCard.linkval,
      scale: catalogCard.scale,
      linkMarkers: catalogCard.linkMarkers,
      typeLine: catalogCard.typeLine,
    })
    .from(catalogCard)
    .where(gt(catalogCard.id, after))
    .orderBy(asc(catalogCard.id))
    .limit(limit)
    .all()

  const images = db
    .select({ id: catalogCardImage.id, cardId: catalogCardImage.cardId, key: catalogCardImage.germanImageKey })
    .from(catalogCardImage)
    .where(inArray(catalogCardImage.cardId, cards.map(card => card.id)))
    .orderBy(...primaryImageFirst())
    .all()
  const imagesByCardId = Map.groupBy(images, image => image.cardId)
  const files = new Set(existsSync(imageDir) ? readdirSync(imageDir) : [])

  return {
    cards: cards.map(card => ({
      card,
      images: (imagesByCardId.get(card.id) ?? []).map(({ id, key }) => ({
        id,
        key,
        stored: key !== null && files.has(`${id}.webp`),
        artworkStored: artworkIds.has(id),
      })),
    })),
    next: cards.length === limit ? cards.at(-1)!.id : null,
  }
}

export function isCatalogImage(db: Db, id: number): boolean {
  return db.select({ id: catalogCardImage.id }).from(catalogCardImage).where(eq(catalogCardImage.id, id)).get() !== undefined
}

function setKey(db: Db, id: number, key: string | null): void {
  db.update(catalogCardImage).set({ germanImageKey: key }).where(eq(catalogCardImage.id, id)).run()
}

/** Stores the image of an artwork, in place of an older one. The caller has checked all three. */
export async function saveGermanImage(db: Db, dir: string, { id, key, image }: { id: number, key: string, image: Buffer }): Promise<void> {
  // The file first: the lists use the new URL as soon as the key is there.
  await writeImageFile(germanImagePath(dir, id), image)
  setKey(db, id, key)
}

/** Back to the scan, for a card that lost its German text or can no longer be drawn. */
export async function deleteGermanImage(db: Db, dir: string, id: number): Promise<void> {
  setKey(db, id, null)
  await rm(germanImagePath(dir, id), { force: true })
}
