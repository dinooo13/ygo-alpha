import { createError, defineEventHandler, setResponseHeader } from 'h3'
import { useDb } from '../../../db'
import { hasAdminToken } from '../../../utils/admin-token'
import { artworkIdParam } from '../../../utils/artwork-param'
import { ArtworkError, artworkType, useArtworkStore } from '../../../utils/card-artwork'
import { sendImageFile } from '../../../utils/image-file'
import { requireUser } from '../../../utils/session'

/**
 * A card's artwork, without the frame, from our own copy (ADR 0038). For
 * signed-in users, and for the script that draws the list images (ADR 0042),
 * which has the admin token instead.
 */
export default defineEventHandler(async (event) => {
  if (!hasAdminToken(event)) {
    await requireUser(event)
  }

  let path: string
  try {
    path = await useArtworkStore().ensure(useDb(), artworkIdParam(event))
  }
  catch (error) {
    if (!(error instanceof ArtworkError)) {
      throw error
    }
    if (error.code === 'unknown') {
      throw createError({ statusCode: 404, statusMessage: 'Artwork not found' })
    }
    setResponseHeader(event, 'cache-control', 'no-store')
    if (error.code === 'busy') {
      setResponseHeader(event, 'retry-after', 5)
      throw createError({ statusCode: 503, statusMessage: 'Too many artwork downloads' })
    }
    throw createError({ statusCode: 502, statusMessage: 'Artwork unavailable' })
  }

  return sendImageFile(event, path, { type: artworkType, cacheControl: 'private, max-age=2592000' })
})
