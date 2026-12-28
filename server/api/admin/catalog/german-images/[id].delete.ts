import { createError, defineEventHandler, setResponseStatus } from 'h3'
import { useDb } from '../../../../db'
import { requireAdminToken } from '../../../../utils/admin-token'
import { artworkIdParam } from '../../../../utils/artwork-param'
import { deleteGermanImage, germanImageDir, isCatalogImage } from '../../../../utils/german-images'

/** Deletes the German list image of an artwork (ADR 0042); the lists show the scan again. Needs the admin token (ADR 0027). */
export default defineEventHandler(async (event) => {
  requireAdminToken(event)

  const db = useDb()
  const id = artworkIdParam(event)
  if (!isCatalogImage(db, id)) {
    throw createError({ statusCode: 404, statusMessage: 'Not an artwork of the catalog' })
  }

  await deleteGermanImage(db, germanImageDir(), id)
  setResponseStatus(event, 204)
  return null
})
