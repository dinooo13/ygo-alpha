import { createError, defineEventHandler, getQuery } from 'h3'
import { useDb } from '../../../../db'
import { requireAdminToken } from '../../../../utils/admin-token'
import { useArtworkStore } from '../../../../utils/card-artwork'
import { germanImageDir, listGermanImageCards } from '../../../../utils/german-images'
import { removeAbandonedFiles } from '../../../../utils/image-file'

/**
 * Cards with everything drawn on their German list image, and what each stored
 * image shows (ADR 0042), a page of them after `?after=<card id>`. `pnpm
 * images:german` works out from it what to draw. Needs the admin token
 * (ADR 0027).
 */
export default defineEventHandler((event) => {
  requireAdminToken(event)

  const after = Number(getQuery(event).after ?? 0)
  if (!Number.isSafeInteger(after) || after < 0) {
    throw createError({ statusCode: 400, statusMessage: 'after must be a card id' })
  }

  const imageDir = germanImageDir()
  removeAbandonedFiles(imageDir)
  return listGermanImageCards(useDb(), {
    imageDir,
    artworkIds: useArtworkStore().storedIds(),
    after,
  })
})
