import { readFile, stat } from 'node:fs/promises'
import { createError, defineEventHandler, getRequestHeader, getRouterParam, setResponseHeader, setResponseHeaders, setResponseStatus } from 'h3'
import { useDb } from '../../../db'
import { ArtworkError, useArtworkStore } from '../../../utils/card-artwork'
import { requireUser } from '../../../utils/session'

/** A card's artwork, without the frame, from our own copy (ADR 0038). */
export default defineEventHandler(async (event) => {
  await requireUser(event)

  const param = getRouterParam(event, 'id') ?? ''
  const id = /^[1-9]\d{0,9}$/.test(param) ? Number(param) : 0

  let path: string
  try {
    path = await useArtworkStore().ensure(useDb(), id)
  }
  catch (error) {
    if (!(error instanceof ArtworkError)) {
      throw error
    }
    if (error.code === 'unknown') {
      throw createError({ statusCode: 404, statusMessage: 'Artwork not found' })
    }
    setResponseHeader(event, 'cache-control', 'no-store')
    if (error.code === 'busy') {
      setResponseHeader(event, 'retry-after', 5)
      throw createError({ statusCode: 503, statusMessage: 'Too many artwork downloads' })
    }
    throw createError({ statusCode: 502, statusMessage: 'Artwork unavailable' })
  }

  const { size, mtimeMs } = await stat(path)
  const etag = `"${size.toString(16)}-${Math.floor(mtimeMs).toString(16)}"`
  const known = getRequestHeader(event, 'if-none-match')?.split(',').map(tag => tag.trim().replace(/^W\//, ''))
  // Read before the headers are set, so an error is never sent as cacheable.
  const image = known?.includes(etag) ? null : await readFile(path)
  setResponseHeaders(event, { 'etag': etag, 'cache-control': 'private, max-age=2592000' })
  if (!image) {
    setResponseStatus(event, 304)
    return null
  }

  setResponseHeader(event, 'content-type', 'image/jpeg')
  return image
})
