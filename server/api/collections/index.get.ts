import { useDb } from '../../db'
import { loadInventoryValue, shownPriceDate } from '../../utils/card-prices'
import { listCollections } from '../../utils/collections'
import { requireUser } from '../../utils/session'

/**
 * The user's collections, and what they, the copies in none and the whole
 * inventory are worth at Cardmarket's prices of `priceDate` (ADR 0043). While
 * prices are off, `priceDate` and the values are `null`.
 */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const db = useDb()

  const { items, allCount } = listCollections(db, user.id)
  const priceDate = shownPriceDate(db)
  const value = priceDate ? loadInventoryValue(db, user.id) : undefined
  return {
    items: items.map(item => ({ ...item, value: value?.byCollection.get(item.id) ?? null })),
    allCount,
    priceDate,
    allValue: value?.all ?? null,
    unassignedValue: value?.byCollection.get(null) ?? null,
  }
})
