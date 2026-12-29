# 0044: The Cardmarket product of owned copies

## Status

Accepted (#229, step 2). Extends [0043](0043-cardmarket-prices.md) (its point
9). Follows [0041](0041-artwork-of-owned-copies.md) except for new copies: the
product, too, becomes part of a stack's identity. The export of the inventory has
the picks also while prices are off, and an import doesn't check them
([0048](0048-inventory-backup-file.md)).

## Context

For 9.6 % of the printings several Cardmarket products fit, and the inventory
shows "ab 0,78 €". Which one it is, nobody can tell from the files; the owner
can, from the card in their hand. It can matter: the products of LOB-001 cost
from 146 to 921 €.

What the files say about the products of our 7,569 ranges (2026-12-28):

| Told apart by | Ranges |
| --- | --- |
| the day Cardmarket added them | 6,416 (85 %) |
| also an expansion of the 25th Anniversary reprints | 1,397 of these |
| nothing but price and product id (the four LCKC-EN001) | 1,153 (15 %) |

The name is the same for all products of every range.

## Decision

1. **`owned_card.cardmarket_product_id`** (migration 0026, only `ADD COLUMN`)
   holds the picked product, or NULL for "not picked". The grain is `(user,
   card, collection, set code, rarity, artwork, product)`: two copies of LOB-001
   can be two products. Editing, moving and a renumbered card merge by it as
   in 0041.
2. **Only a product that fits can be picked:** one of the rows in
   `cardmarket_candidate` that count for the stack's price, else 400
   `product_not_found`. One condition (`fittingCandidates`) is behind the price,
   the choice and this check.
3. **New copies are never picked. This is where we leave 0041**, whose new
   copies take the artwork already picked for their printing. "Add card" shows
   that artwork before it is saved, and a wrong one is only a wrong picture. A
   product would come without a word, from quick entry and the assistant as
   well, and give a copy nobody looked at an exact price: a second LOB-001 would
   add 921 € to the inventory, though it may be the one for 146 €. A wrong price
   is worse than a range (0043). So new copies become an entry of their own next
   to the picked one, and join it when they get the same pick. "+" on a picked
   entry does add a copy of that product.
4. **A pick can be for some of the copies.** Otherwise two different copies in
   one entry could only be told apart by moving one away and back. `PATCH
   /api/inventory/:id` takes `copies` for that: the change is for that many, the
   others stay as they are, with the note, like in a partial move.
5. **A pick gives a price only while it fits.** When a price update drops the
   product from the candidates, or its price, the pick stays and the entry shows
   the range (or no price) until it is back, like a dropped artwork. If only one
   other product is left, its price reads "ab …" and not as the exact one: the
   user said theirs is another. No foreign key, for the reason in 0041.
6. **Another card, set code or rarity** keeps the pick if it is among the new
   candidates and else forgets it for good. An entry that keeps a hidden pick of
   another printing would stay apart from entries that look the same.
   A card renumbered by the catalog is still the same printing: its pick stays
   while it keeps its set code, though the new card has no candidates before the
   next price update.
7. **What tells products apart** is on the candidate: `added_on` and
   `anniversary`. The choice shows price, "25th Anniversary", the day (only
   where it differs) and the product id, and links to the product's page.
   Nothing else, above all no rarity or artwork: the files don't have them.
   Cardmarket gives 2007-01-01 for everything from before 2015-01-22, shown as
   "2015 or earlier". Candidates from before the migration get both with the
   next price update.
8. **No nagging.** The price itself opens the choice and says nothing more until
   then. It is only in the detail panel, and only for a range or a pick.
9. **Prices off means picks off.** Without `NUXT_CARD_PRICES_TIME` the answers
   have neither product nor pick, and picking or undoing is refused; the picks
   stay in the database. Only `GET /api/inventory` ever returns them, to the
   owner. Answers to writes, shared pages and profiles don't.

## Alternatives considered

- **The product on the printing, once per user:** can't tell two copies of
  LOB-001 apart.
- **Taking over the pick for new copies only if all others have the same one:**
  still a guess about a card nobody looked at.
- **The product in "Add card" and quick entry:** a question about prices in the
  middle of entering cards.

## Consequences

- While prices are off, or while a pick doesn't fit, two entries can look the
  same.
- The link by product id (`/Products?idProduct=`) was checked by hand for the
  English site. Cardmarket blocks automated access, so nothing tests it.
- A rollback to the version before leaves the picks alone but merges by the old
  grain: copies added to a printing can then join a picked entry.
