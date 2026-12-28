import { getQuery } from 'h3'
import { useDb } from '../../db'
import { loadStackPrices, shownPriceDate } from '../../utils/card-prices'
import { requireCollectionOwnedByUser } from '../../utils/collections'
import { listOwnedCards, parseInventoryListQuery } from '../../utils/inventory'
import { requireUser } from '../../utils/session'
import { resolveCardLocale } from '../../utils/ui-locale'
import { UNASSIGNED_COLLECTION_ID } from '../../../shared/inventory'

/**
 * The user's stacks. `price` is what one copy costs on Cardmarket and
 * `priceDate` the day of the prices (ADR 0043); both `null` while prices are
 * off. Only the owner gets them: the shared views have their own queries.
 */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const options = parseInventoryListQuery(getQuery(event))
  const db = useDb()

  // `__none__` ("Ohne Sammlung") is not a collection row, so there is
  // nothing to check ownership of.
  if (options.collectionId && options.collectionId !== UNASSIGNED_COLLECTION_ID) {
    requireCollectionOwnedByUser(db, user.id, options.collectionId)
  }

  const list = listOwnedCards(db, user.id, options, await resolveCardLocale(event))
  const priceDate = shownPriceDate(db)
  const prices = priceDate ? loadStackPrices(db, user.id, list.items.map(item => item.id)) : undefined
  return { ...list, priceDate, items: list.items.map(item => ({ ...item, price: prices?.get(item.id) ?? null })) }
})
