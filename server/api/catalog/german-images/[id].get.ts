import { createError, defineEventHandler } from 'h3'
import { artworkIdParam } from '../../../utils/artwork-param'
import { germanImageDir, germanImagePath } from '../../../utils/german-images'
import { sendImageFile } from '../../../utils/image-file'

/**
 * A drawn German list image (ADR 0042). Without a session, because shared
 * pages show it to signed-out visitors; it only ever reads files that are
 * there, and a card image is nothing private.
 *
 * A new picture has a new `?v=`, so it shows at once. The day and the ETag
 * are for a picture drawn again with the same key, from a replaced artwork.
 */
export default defineEventHandler(async (event) => {
  try {
    return await sendImageFile(event, germanImagePath(germanImageDir(), artworkIdParam(event)), {
      type: 'image/webp',
      cacheControl: 'public, max-age=86400, stale-while-revalidate=604800',
    })
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw createError({ statusCode: 404, statusMessage: 'No German image' })
    }
    throw error
  }
})
