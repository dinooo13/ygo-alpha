import { readBody } from 'h3'
import { useDb } from '../../db'
import { deleteOwnedCards, validateInventoryDeleteInput } from '../../utils/inventory'
import { requireUser } from '../../utils/session'

/**
 * Deletes whole owned-card rows: `{ ownedCardIds: [...] }`, up to 200 in one
 * transaction (all or nothing). Answers with what was deleted:
 * `{ entries, copies }`.
 */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)

  return deleteOwnedCards(useDb(), user.id, validateInventoryDeleteInput(await readBody(event)))
})
