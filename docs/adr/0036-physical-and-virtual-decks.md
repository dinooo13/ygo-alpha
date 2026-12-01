# 0036: Physical and virtual decks

## Status

Accepted. Supersedes the paragraph "Availability is per deck, never reserved
across decks" of [ADR 0004](0004-deck-data-model.md); the rest of 0004 stands.

## Context

[ADR 0004](0004-deck-data-model.md) made availability a per-deck comparison:
"this deck uses 3, you own 2". One physical Dark Magician counted for every
deck that plays it. Testers who sleeve their decks asked for the opposite
(#184): with 6 Dark Magician and two built decks of 3 each, a third deck
needs 3 more, and the deck builder said it was complete. Others keep test
decks, old decks and Master Duel decks that never touch the inventory, and
those should not count at all.

ADR 0004 rejected cross-deck allocation because the product had no notion of
a built deck. #184 adds that notion, with one setting per deck. The owner
decided against more states (assembled, testing, archived): a virtual deck
covers test decks and old decks too.

## Decision

### One setting per deck: physical or virtual

`deck.physical` is a boolean, `NOT NULL DEFAULT true` (migration 0020, a plain
`ADD COLUMN`).

- **Physical** (the default): the deck holds on to its copies. Existing decks
  become physical through the default, as do new, imported and
  assistant-created decks.
- **Virtual**: the deck ignores the inventory. It holds no copies and shows
  no owned or free counts.
- **A duplicate is virtual.** Otherwise it would hold the same copies as its
  source and turn both amber. The duplicate menu item, a toast and a banner
  in the new deck say so, with a "Switch to Physical" button.
- `POST /api/decks` and `PATCH /api/decks/:id` take `physical`; a
  physical-only change moves `updatedAt`.

### Holdings are computed on read; nothing is allocated

Nothing else is stored. For a physical deck, every read sums, per catalog
card, the copies in the user's *other* physical decks (main + extra + side):
`physicalDeckHoldings` in `server/utils/decks.ts`, one grouped query over
`deck ⋈ deck_card`. Only the user's own decks count.

`cardAvailability(needed, owned, heldElsewhere)` in
`shared/deck-availability.ts` turns that into the row's numbers, on the server
and in the editor's optimistic rows:

- `free = max(0, owned − heldElsewhere)`
- `notOwned = max(0, needed − owned)`: the shortfall before #184
- `inOtherDecks = max(0, min(needed, owned) − free)`
- `missing = notOwned + inOtherDecks = max(0, needed − free)`
- state: red (`not_owned`) when owned < needed, else amber (`in_other_decks`)
  when free < needed, else ok.

There is no allocation and no "which deck gets the copies first". When
physical decks together need more copies than the user owns, every
overlapping deck turns amber. That is deliberate: it is the true state of the
collection, and resolving it (buy more, or make one deck virtual) is the
user's call.

### What the user sees

- **Deck rows** of a physical deck: "6 owned · 0 free" with "3 needed" under
  it ("6 im Besitz · 0 frei", "3 benötigt"), red, amber or plain. Where other
  physical decks hold the card, the count is a button that opens "In use in:"
  with the decks and their copies, on hover, keyboard focus and tap; the same
  list is in the button's accessible name.
- **The card overlay** adds the free copies: "Owned: 6 · free: 0 · in deck: 3".
- **The deck list** (`/decks`): "n not owned" in red and/or "n in other
  decks" in amber, else the green "All cards owned"; `inOtherDecksCount` is
  computed over all of the user's physical decks, not only the listed page. A
  virtual deck shows a "Virtual" badge instead.
- **Virtual decks** show no counts anywhere (rows, overlay, list), and
  "Missing cards to wishlist" is off.

### The wishlist rule

"Missing cards to wishlist" (#178) and a row's "Add to wishlist" / "Add to
inventory" ask for `missing = needed − free`: a copy held by another physical
deck counts as missing. The wishlist quantity is computed in the client
(`missingCards` in `app/utils/deck-shortfall.ts`); there is no server path
that derives it.

"Fill collection from deck" (ADR 0032) is unchanged. It moves owned copies
into a collection, and collections partition the copies, so moving a copy
another deck holds is exactly what the user does when rebuilding a deck. Its
"not owned at all" wishlist hint stays at the whole inventory.

### Unchanged

`ownedQuantitiesByCard` and `GET /api/inventory/owned-quantities` stay a
`Record<cardId, total>` of every owned copy (#187 depends on it). The owned
total on a deck row stays factual for a virtual deck too (the assistant's
`get_deck` reads it). Shared deck views, player pages, tournaments, the
assistant, the add-cards panel and the inventory details don't show holdings.

## Consequences

- One more grouped query per deck read and write, and one per list page,
  bounded by the deck's distinct cards; it uses `idx_deck_user` and the
  `deck_card` unique index.
- Counts in an open editor can go stale when another tab edits another deck;
  the next write or reload refreshes them.
- The overview's colours change meaning: amber used to mean "not owned"; now
  red means not owned and amber means held by other decks.
- Importing a deck or adding a card from the catalog makes the new deck hold
  its copies at once, since new decks are physical.
