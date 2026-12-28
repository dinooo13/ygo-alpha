/**
 * Version of the drawn printing cards (ADR 0038): the folder of the card
 * assets and the name of the browser cache. Raise it when the assets,
 * the drawing library or the drawing code change, so nothing stale is served
 * under an old URL. `scripts/build-card-assets.mjs` imports it. Every German
 * list image (ADR 0042) then has to be drawn again: `pnpm images:german`.
 */
export const PRINTING_CARD_VERSION = 1

/** Where the browser finds the card assets; the library's `resourcePath`. */
export const CARD_ASSET_BASE = `/card-assets/v${PRINTING_CARD_VERSION}`
