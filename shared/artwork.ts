// The artwork of owned copies (ADR 0041): the one the user picked for a stack,
// or `null` for the card's standard artwork. Shared by the server and "Add
// card", so the picker shows the artwork the copies will get.

/** An artwork of a card, for the pickers. */
export interface CardArtwork {
  id: number
  imageUrlSmall: string | null
}

/** The part of an owned stack that decides the artwork of new copies. */
export interface ArtworkStack {
  collectionId: string | null
  setCode: string | null
  rarity: string | null
  artworkId: number | null
  quantity: number
}

/**
 * The artwork of new copies that don't name one. A set code and rarity has one
 * artwork, so the one already picked for it counts, and the copies join that
 * stack instead of starting a second one. Without a set code nothing says which
 * artwork the copies have: the standard one.
 *
 * The stacks in the copies' own collection come first; there, a picked artwork
 * wins over the standard one. Of several picked ones, the one with the most
 * copies, then the lowest id.
 */
export function artworkForNewCopies(
  stacks: ArtworkStack[],
  copies: Pick<ArtworkStack, 'collectionId' | 'setCode' | 'rarity'>,
): number | null {
  if (copies.setCode === null) {
    return null
  }
  const samePrinting = stacks.filter(stack => stack.setCode === copies.setCode && stack.rarity === copies.rarity)
  const inCollection = samePrinting.filter(stack => stack.collectionId === copies.collectionId)
  const byArtwork = new Map<number, number>()
  for (const { artworkId, quantity } of inCollection.length > 0 ? inCollection : samePrinting) {
    if (artworkId !== null) {
      byArtwork.set(artworkId, (byArtwork.get(artworkId) ?? 0) + quantity)
    }
  }
  return [...byArtwork].sort(([a, copiesA], [b, copiesB]) => copiesB - copiesA || a - b)[0]?.[0] ?? null
}
