import { setResponseHeaders } from 'h3'
import { useDb } from '../../db'
import { exportInventory } from '../../utils/inventory-file'
import { requireUser } from '../../utils/session'
import { resolveCardLocale, resolveUiLocale } from '../../utils/ui-locale'

/** The user's complete inventory as a CSV file (ADR 0048). */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const csv = exportInventory(useDb(), user.id, {
    cardLocale: await resolveCardLocale(event),
    uiLocale: await resolveUiLocale(event),
  })

  setResponseHeaders(event, {
    'content-type': 'text/csv; charset=utf-8',
    'content-disposition': 'attachment; filename="ygo-alpha-inventory.csv"',
    'cache-control': 'private, no-store',
  })
  return csv
})
