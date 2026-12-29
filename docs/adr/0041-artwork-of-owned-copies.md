# 0041: The artwork of owned copies

## Status

Accepted (#226). Extends [0034](0034-inventory-printings.md): the artwork
becomes part of a stack's identity. Uses the primary artwork of
[0025](0025-primary-artwork-and-set-facet.md) as the standard one, and replaces
one consequence of [0038](0038-drawn-printing-cards.md): a drawn printing can
have another artwork than the primary one. An import of a backup may bring an artwork
the catalog doesn't list ([0048](0048-inventory-backup-file.md)).

## Context

125 cards have more than one artwork in the catalog (172 extra ones; Dark
Magician has 9). Every list and every drawn printing showed the primary one,
whatever the user owns (#202). No usable source says which printing has which
artwork (#180), so the user has to pick it.

A catalog update can take an artwork away: the sync deletes images YGOPRODeck
no longer lists ([0024](0024-passcode-aliases-and-catalog-cleanup.md)). It can
also change which one is the primary: Dark Magician was renumbered from
46986414 to 46986420, and both are among its artworks.

## Decision

1. **`owned_card.artwork_id`** (migration 0023, only `ADD COLUMN`) holds the
   id of a `catalog_card_image`, or NULL for the standard artwork. The grain is
   `(user, card, collection, set code, rarity, artwork)`; adding, editing and
   moving merge by it as in 0034. The primary artwork is stored as NULL, so
   there is one way to say "standard".
2. **An artwork must be one of the card's**, else 400 `artwork_not_found`. A
   stored assistant action drops it instead, like an unknown set code. An entry
   that becomes another card loses its artwork.
3. **No foreign key.** When the catalog drops a picked artwork, the stack keeps
   the id, stays an entry of its own and shows the standard one; if the artwork
   comes back, so does the picture. With a foreign key, the delete would clear
   the id and leave two stacks with the same identity.
4. **New copies take the artwork already picked for their set code and
   rarity**, unless the request names one (`null` names the standard one).
   `artworkForNewCopies` (`shared/artwork.ts`) is the rule; "Add card" uses it
   to show what the server will do. The copies' own collection decides first,
   so they join an entry that is there instead of starting a second one. That
   counts for an entry whose pick the catalog dropped too, but another
   collection's dropped pick doesn't. Copies
   without a set code get the standard artwork: nothing says which they have.
   Changing the printing of an entry doesn't change its artwork.
5. **A renumbered card keeps its pictures.** A stack moves to the replacement
   card with its artwork. A pick of the new primary artwork becomes NULL. Where
   the user had picked an artwork for the old card, a NULL becomes a pick of the
   old primary, if the new card still lists it: otherwise two entries that were
   different would end up with one picture. Users who never picked one see the
   new primary artwork, as before.
6. **Lists.** `ownedImageUrlSql` gives the image a stack shows,
   `ownedArtworkIdSql` the picked artwork (NULL also when the catalog no longer
   lists it, or has made it the standard one); the list, the gallery and the
   shared lists return the id. A gallery tile and a shared list stand for all
   copies of a card and show the artwork with the most copies among those they
   count (`loadMostOwnedArtworks`); the standard one wins a tie.
7. **UI.** Only for cards with several artworks: thumbnails in the catalog's
   card detail (they change the picture, nothing is saved), in "Add card" and at
   each entry in the detail panel. They are buttons, not radios, because arrow
   keys would save every artwork they pass. A thumbnail is the small card
   image cropped to its artwork (about 27 KB); our own copy of the artwork has
   up to 600 KB, too much for nine of them. The image of the detail starts with
   the artwork of the entry it was opened from, else with the one with the most
   copies.
8. **`pnpm artwork:copy` copies every artwork**, not only the primary ones. The
   route always served any artwork of the catalog.

## Alternatives considered

- **The artwork on the printing, once per user.** One pick for all copies of a
  set code, but it can't tell copies without a set code apart, and it would be
  a second table every list has to join.
- **Storing the primary artwork's id when it is picked.** It would survive a
  renumbering without decision 5, but an entry with it and one without would
  look the same and still be two.

## Consequences

- Decks, deck covers, the deck editor's card list and the wishlist show the
  primary artwork, and quick entry has no picker.
- An artwork YGOPRODeck doesn't have can't be picked.
- Two entries can show the same picture after the catalog dropped an artwork.
  Picking the standard one merges them; the panel offers that for such an entry
  even if the card has only one artwork left (`artworkDropped`).
