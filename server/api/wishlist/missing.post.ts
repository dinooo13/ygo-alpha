import { readBody } from 'h3'
import { useDb } from '../../db'
import { addMissingToWishlist, validateWishlistMissingInput } from '../../utils/wishlist'
import { requireUser } from '../../utils/session'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const input = validateWishlistMissingInput(await readBody(event))

  return addMissingToWishlist(useDb(), user.id, input)
})
