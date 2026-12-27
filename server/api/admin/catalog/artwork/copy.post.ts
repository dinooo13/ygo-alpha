import { createError, defineEventHandler, readBody } from 'h3'
import { useDb } from '../../../../db'
import { requireAdminToken } from '../../../../utils/admin-token'
import { copyArtworks, MAX_COPY_LIMIT, useArtworkStore } from '../../../../utils/card-artwork'

/**
 * Copies the next few missing primary artworks to our own storage (ADR 0038):
 * `{ limit?: 1–25 (default 5), after?: <artwork id> }`. The loop over all of
 * them is `pnpm artwork:copy`. Needs the admin token (ADR 0027).
 */
export default defineEventHandler(async (event) => {
  requireAdminToken(event)

  const { limit = 5, after = 0 } = (await readBody(event) ?? {}) as { limit?: number, after?: number }
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_COPY_LIMIT) {
    throw createError({ statusCode: 400, statusMessage: `limit must be an integer from 1 to ${MAX_COPY_LIMIT}` })
  }
  if (!Number.isSafeInteger(after) || after < 0) {
    throw createError({ statusCode: 400, statusMessage: 'after must be an artwork id' })
  }

  return copyArtworks(useDb(), useArtworkStore(), { limit, after })
})
