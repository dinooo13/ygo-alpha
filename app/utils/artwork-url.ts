/** A card's artwork without the frame, from our own copy (ADR 0038). */
export function artworkUrl(id: number): string {
  return `/api/catalog/artwork/${id}`
}
