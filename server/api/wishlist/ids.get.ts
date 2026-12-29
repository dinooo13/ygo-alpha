import { useDb } from '../../db'
import { wishlistCardStates } from '../../utils/wishlist'
import { requireUser } from '../../utils/session'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)

  return wishlistCardStates(useDb(), user.id)
})
