import { useDb } from '../../../db'
import { parseImportText, planInventoryImport, readImportBody } from '../../../utils/inventory-file'
import { requireUser } from '../../../utils/session'

/** What importing `{ text }` would do to the user's inventory (ADR 0048). Writes nothing. */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  return planInventoryImport(useDb(), user.id, parseImportText(await readImportBody(event))).preview
})
