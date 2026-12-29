import { getQuery } from 'h3'
import { useDb } from '../../db'
import { listWishlistWants } from '../../utils/wishlist'
import { requireUser } from '../../utils/session'
import { resolveCardLocale } from '../../utils/ui-locale'
import type { WishlistWantsResponse } from '../../../shared/sharing'

export default defineEventHandler(async (event): Promise<WishlistWantsResponse> => {
  const user = await requireUser(event)
  const { q } = getQuery(event)

  return {
    items: listWishlistWants(useDb(), user.id, {
      q: typeof q === 'string' ? q : undefined,
      cardLocale: await resolveCardLocale(event),
    }),
  }
})
