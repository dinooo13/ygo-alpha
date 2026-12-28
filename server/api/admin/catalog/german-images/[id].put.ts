import { createError, defineEventHandler, getQuery, getRequestHeader, readRawBody, setResponseStatus } from 'h3'
import { GERMAN_IMAGE_HEIGHT, GERMAN_IMAGE_KEY, GERMAN_IMAGE_WIDTH } from '../../../../../shared/german-image'
import { useDb } from '../../../../db'
import { requireAdminToken } from '../../../../utils/admin-token'
import { artworkIdParam } from '../../../../utils/artwork-param'
import { germanImageDir, isCatalogImage, isGermanImage, MAX_GERMAN_IMAGE_BYTES, saveGermanImage } from '../../../../utils/german-images'

/**
 * Stores the German list image of an artwork (ADR 0042): the WebP file as the
 * body, and what it shows as `?key=`. Needs the admin token (ADR 0027). The
 * body is only read once everything else is right and its size is known.
 */
export default defineEventHandler(async (event) => {
  requireAdminToken(event)

  const db = useDb()
  const id = artworkIdParam(event)
  if (!isCatalogImage(db, id)) {
    throw createError({ statusCode: 404, statusMessage: 'Not an artwork of the catalog' })
  }
  const { key } = getQuery(event)
  if (typeof key !== 'string' || !GERMAN_IMAGE_KEY.test(key)) {
    throw createError({ statusCode: 400, statusMessage: 'key is missing or invalid' })
  }
  if (getRequestHeader(event, 'content-type') !== 'image/webp') {
    throw createError({ statusCode: 415, statusMessage: 'Only image/webp' })
  }
  // Without a length (a chunked body) reading would have no limit.
  const length = getRequestHeader(event, 'content-length')
  if (!length || getRequestHeader(event, 'transfer-encoding')) {
    throw createError({ statusCode: 411, statusMessage: 'Content-Length is required' })
  }
  if (Number(length) > MAX_GERMAN_IMAGE_BYTES) {
    throw createError({ statusCode: 413, statusMessage: `The image is larger than ${MAX_GERMAN_IMAGE_BYTES / 1024} KB` })
  }

  const image = await readRawBody(event, false)
  if (!image || !isGermanImage(image)) {
    throw createError({ statusCode: 400, statusMessage: `Not a ${GERMAN_IMAGE_WIDTH}x${GERMAN_IMAGE_HEIGHT} WebP image` })
  }

  await saveGermanImage(db, germanImageDir(), { id, key, image })
  setResponseStatus(event, 204)
  return null
})
