import { useDb } from '../../../../db'
import { listCardArtworks, listCardSetCodes } from '../../../../utils/catalog-search'
import { requireUser } from '../../../../utils/session'

/**
 * The set codes of a card with the set name and the rarities YGOPRODeck
 * lists for each (ADR 0034), and its artworks, the standard one first (ADR
 * 0041), for the inventory's pickers. An unknown card has none.
 */
export default defineEventHandler(async (event) => {
  await requireUser(event)

  const id = Number.parseInt(getRouterParam(event, 'id') ?? '', 10)
  if (!Number.isSafeInteger(id) || id < 1) {
    throw createError({ statusCode: 404, statusMessage: 'Card not found' })
  }

  const db = useDb()
  return { items: listCardSetCodes(db, id), artworks: listCardArtworks(db, id) }
})
