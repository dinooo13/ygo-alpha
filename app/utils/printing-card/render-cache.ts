// Drawn printings in the browser's Cache API (ADR 0038), so a printing seen
// before shows without the library and its assets. Only ever a shortcut: over
// plain HTTP (a LAN address) there is no Cache API, and every error counts as
// "not cached". Nothing here is private, so a logout leaves it alone.

import { PRINTING_CARD_VERSION } from './version'

const PREFIX = 'ygo-printing-cards-v'
const CACHE_NAME = `${PREFIX}${PRINTING_CARD_VERSION}`

/** About 15 MB. */
export const MAX_DRAWINGS = 150

/** `key` comes from `renderCacheKey`. */
export async function readDrawing(key: string): Promise<Blob | null> {
  try {
    const cache = await caches.open(CACHE_NAME)
    return await (await cache.match(key))?.blob() ?? null
  }
  catch {
    return null
  }
}

export async function storeDrawing(key: string, drawing: Blob): Promise<void> {
  try {
    for (const name of await caches.keys()) {
      // A tab from before a deploy must not delete the newer version's cache.
      if (name.startsWith(PREFIX) && Number(name.slice(PREFIX.length)) < PRINTING_CARD_VERSION) {
        await caches.delete(name)
      }
    }
    const cache = await caches.open(CACHE_NAME)
    await cache.put(key, new Response(drawing, { headers: { 'content-type': drawing.type } }))
    // Oldest first.
    const keys = await cache.keys()
    for (const old of keys.slice(0, Math.max(0, keys.length - MAX_DRAWINGS))) {
      await cache.delete(old)
    }
  }
  catch {
    // Most likely the browser's quota: start over with an empty cache.
    await globalThis.caches?.delete(CACHE_NAME).catch(() => {})
  }
}
