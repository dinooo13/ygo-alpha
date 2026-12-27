import type { CardArtwork } from '~~/shared/artwork'

/**
 * What a card's artworks are called (ADR 0041): "Standard-Artwork" for the
 * first of `artworks` (and for `null`, and one the catalog no longer lists),
 * "Artwork 2" and so on for the others.
 */
export function useArtworkName(artworks: MaybeRefOrGetter<CardArtwork[]>) {
  const { t, n } = useI18n()

  /** The name of a picked artwork, or null for the standard one. */
  function pickedArtworkName(id: number | null): string | null {
    const index = id === null ? 0 : toValue(artworks).findIndex(artwork => artwork.id === id)
    return index > 0 ? t('card.artwork.number', { number: n(index + 1, 'integer') }) : null
  }

  return {
    pickedArtworkName,
    artworkName: (id: number | null) => pickedArtworkName(id) ?? t('card.artwork.standard'),
  }
}
