import { getQuery } from 'h3'
import { useDb } from '../../db'
import { shownPriceDate, withPrices } from '../../utils/card-prices'
import { requireCollectionOwnedByUser } from '../../utils/collections'
import { listOwnedCards, parseInventoryListQuery } from '../../utils/inventory'
import { requireUser } from '../../utils/session'
import { resolveCardLocale } from '../../utils/ui-locale'
import { UNASSIGNED_COLLECTION_ID } from '../../../shared/inventory'

/**
 * The user's stacks. `price` is what one copy costs on Cardmarket and
 * `priceDate` the day of the prices (ADR 0043); both `null` while prices are
 * off. `productId` is the product picked for the copies and, for the rows of
 * one card, `products` are the ones to pick from (ADR 0044). Only the owner
 * gets any of it: the shared views have their own queries.
 */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const db = useDb()
  const options = parseInventoryListQuery(getQuery(event), shownPriceDate(db) !== null)

  // `__none__` ("Ohne Sammlung") is not a collection row, so there is
  // nothing to check ownership of.
  if (options.collectionId && options.collectionId !== UNASSIGNED_COLLECTION_ID) {
    requireCollectionOwnedByUser(db, user.id, options.collectionId)
  }

  const list = listOwnedCards(db, user.id, options, await resolveCardLocale(event))
  return { ...list, ...withPrices(db, user.id, list.items, { products: options.catalogCardId !== undefined }) }
})
