// Which printings have extended art, and with which border (ADR 0046). The
// list comes from Yugipedia (`pnpm extended-art:fetch`).

import EXTENDED_ART from './extended-art.json'

/** The edge of a card with extended art. */
export type ExtendedBorder =
  | 'plain'
  | 'rainbow' // Starlight Rares from Chaos Origins on
  | 'hieroglyphs' // Grand Master Rares

const LIST: Record<string, string[] | undefined> = EXTENDED_ART

/** Starlight Rares of these sets are older than the rainbow border. */
const PLAIN_STARLIGHTS = /^(?:RA05|BLGG)-/

/**
 * Whether a printing has extended art. `choice`: the same set code and rarity
 * exists with both artworks, so only the owner can say.
 */
export function extendedArtOf(setCode: string | null | undefined, rarityKey: string | null | undefined): 'always' | 'choice' | null {
  if (!setCode || !rarityKey) {
    return null
  }
  // Every one has it, also in a set the list doesn't know yet.
  if (rarityKey === 'gmr') {
    return 'always'
  }
  const rarities = LIST[setCode] ?? []
  return rarities.includes(rarityKey) ? 'always' : rarities.includes(`${rarityKey}?`) ? 'choice' : null
}

export function extendedBorder(setCode: string, rarityKey: string): ExtendedBorder {
  if (rarityKey === 'gmr') {
    return 'hieroglyphs'
  }
  return rarityKey === 'str' && !PLAIN_STARLIGHTS.test(setCode) ? 'rainbow' : 'plain'
}
