import { useDb } from '../../../db'
import { getCatalogCardDetail } from '../../../utils/catalog-search'
import { listOwnedPrintings } from '../../../utils/inventory'
import { requireUser } from '../../../utils/session'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)

  const id = Number.parseInt(getRouterParam(event, 'id') ?? '', 10)
  if (!Number.isFinite(id)) {
    throw createError({ statusCode: 404, statusMessage: 'Card not found' })
  }

  const db = useDb()
  const detail = await getCatalogCardDetail(db, id)
  if (!detail) {
    throw createError({ statusCode: 404, statusMessage: 'Card not found' })
  }

  // For the image the overlay starts with (ADR 0038).
  return { ...detail, ownedPrintings: listOwnedPrintings(db, user.id, detail.card.id) }
})
