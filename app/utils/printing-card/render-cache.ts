// Drawn printings and the pictures of their rarity effects (ADR 0045) in the
// browser's Cache API (ADR 0038), so a printing seen
// before shows without the library and its assets. Only ever a shortcut: over
// plain HTTP (a LAN address) there is no Cache API, and every error counts as
// "not cached". Nothing here is private, so a logout leaves it alone.

import { PRINTING_CARD_VERSION } from './version'

/** About 15 MB. */
export const MAX_DRAWINGS = 150

/**
 * Version of the pictures an effect computes (`app/utils/card-effect/pixels.ts`,
 * ADR 0045). Raise it when they change. A new `PRINTING_CARD_VERSION` needs
 * nothing here: it is part of their keys.
 */
export const EFFECT_PICTURES_VERSION = 1

const STORES = {
  drawings: { prefix: 'ygo-printing-cards-v', version: PRINTING_CARD_VERSION, max: MAX_DRAWINGS },
  // Two for a stamped name (75 KB), four for an Ultimate Rare (0.45 MB).
  effects: { prefix: 'ygo-card-effects-v', version: EFFECT_PICTURES_VERSION, max: 100 },
}

const cacheName = ({ prefix, version }: typeof STORES[keyof typeof STORES]) => `${prefix}${version}`

/** `key` comes from `renderCacheKey`. */
export async function readDrawing(key: string, store: keyof typeof STORES = 'drawings'): Promise<Blob | null> {
  try {
    const cache = await caches.open(cacheName(STORES[store]))
    return await (await cache.match(key))?.blob() ?? null
  }
  catch {
    return null
  }
}

export async function storeDrawing(key: string, drawing: Blob, store: keyof typeof STORES = 'drawings'): Promise<void> {
  const { prefix, version, max } = STORES[store]
  try {
    for (const name of await caches.keys()) {
      // A tab from before a deploy must not delete the newer version's cache.
      if (name.startsWith(prefix) && Number(name.slice(prefix.length)) < version) {
        await caches.delete(name)
      }
    }
    const cache = await caches.open(cacheName(STORES[store]))
    await cache.put(key, new Response(drawing, { headers: { 'content-type': drawing.type } }))
    // Oldest first.
    const keys = await cache.keys()
    for (const old of keys.slice(0, Math.max(0, keys.length - max))) {
      await cache.delete(old)
    }
  }
  catch {
    // Most likely the browser's quota: start over with an empty cache.
    await globalThis.caches?.delete(cacheName(STORES[store])).catch(() => {})
  }
}
