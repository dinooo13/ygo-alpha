import type { H3Event } from 'h3'
import { getRouterParam } from 'h3'

/** The route's `id` as an artwork id; 0, which no artwork has, when it isn't one. */
export function artworkIdParam(event: H3Event): number {
  const param = getRouterParam(event, 'id') ?? ''
  return /^[1-9]\d{0,9}$/.test(param) ? Number(param) : 0
}
