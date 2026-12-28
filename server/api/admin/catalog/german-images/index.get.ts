import { createError, defineEventHandler, getQuery } from 'h3'
import { useDb } from '../../../../db'
import { requireAdminToken } from '../../../../utils/admin-token'
import { useArtworkStore } from '../../../../utils/card-artwork'
import { germanImageDir, listGermanImageCards, MAX_GERMAN_IMAGE_CARDS } from '../../../../utils/german-images'

/**
 * Cards with everything drawn on their German list image, and what each stored
 * image shows (ADR 0042): `?after=<card id>&limit=<1–500>`. `pnpm
 * images:german` works out from it what to draw. Needs the admin token
 * (ADR 0027).
 */
export default defineEventHandler((event) => {
  requireAdminToken(event)

  const query = getQuery(event)
  const after = Number(query.after ?? 0)
  const limit = Number(query.limit ?? MAX_GERMAN_IMAGE_CARDS)
  if (!Number.isSafeInteger(after) || after < 0) {
    throw createError({ statusCode: 400, statusMessage: 'after must be a card id' })
  }
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_GERMAN_IMAGE_CARDS) {
    throw createError({ statusCode: 400, statusMessage: `limit must be an integer from 1 to ${MAX_GERMAN_IMAGE_CARDS}` })
  }

  return listGermanImageCards(useDb(), {
    imageDir: germanImageDir(),
    artworkIds: useArtworkStore().storedIds(),
    after,
    limit,
  })
})
