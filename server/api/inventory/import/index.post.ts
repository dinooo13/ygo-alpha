import { useDb } from '../../../db'
import { importInventory, parseImportRequestBody, readImportBody } from '../../../utils/inventory-file'
import { requireUser } from '../../../utils/session'

/** Imports `{ text, token, updateDifferent }`: exactly what the preview with that `token` showed (ADR 0048). */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  return importInventory(useDb(), user.id, parseImportRequestBody(await readImportBody(event)))
})
