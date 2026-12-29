# 0048: The inventory as a file

## Status

Accepted (#238). Leaves what an entry is to [0041](0041-artwork-of-owned-copies.md)
and [0044](0044-picked-cardmarket-product.md). Two exceptions for a backup: an
import may bring a set code or an artwork the catalog doesn't list
([0034](0034-inventory-printings.md) and 0041 refuse those in the forms), and an
export has the picked product also while prices are off (0044 hides it then).

## Context

A tester wants the complete inventory as a plain text file: to keep as a backup,
to edit, and perhaps to import into another installation, "as .csv or maybe
.json".

## Decision

1. **CSV, and only CSV.** An inventory is a flat list, one line per entry, so
   JSON would hold nothing more, and CSV opens in a text editor and in a
   spreadsheet. A second format would be a second thing to check and test.
2. **One line per entry**, with all that identifies it and all that it holds:
   `card_id`, `card_name`, `set_code`, `rarity`, `artwork_id`,
   `cardmarket_product_id`, `collection`, `quantity`, `note`. The names are the
   same in every language. An empty cell means what NULL means in the database:
   unknown, standard artwork, not picked, no collection.
3. **Only identifiers that mean the same everywhere:** YGOPRODeck's card and
   artwork ids, the printed set code, our rarity key, Cardmarket's product id and
   the collection's name. No database ids. `card_name` is for reading, in the
   card language; the import ignores it.
4. **The import shows its plan first.** `POST /api/inventory/import/preview`
   checks the file and writes nothing. It answers with the new entries, the ones
   that differ from the inventory, the collections it would create, the lines it
   can't match and why, and a `token`, a hash of all it would write and of what
   is there now. `POST /api/inventory/import` takes the file and the token, makes
   the plan again in its transaction and refuses with 409 if it is another one.
   So it does what was shown or nothing, and a second click adds nothing.
5. **Nothing is doubled, overwritten or deleted unasked.** An entry that is
   there already is never added again. If its quantity or note differ, it stays
   as it is, unless the user ticks the box that takes over the file's. Entries
   the file doesn't have always stay. Several lines for one entry are added up,
   with a notice. Several rows for one entry in the inventory (deleting a
   collection can leave them) count as one, in the export and in the import;
   taking over the file's quantity makes them one row.
6. **A backup must be able to come back whole.** An entry can hold a set code or
   an artwork that the catalog has dropped since, and a merged one more than 999
   copies (0017). The import keeps those as they are, with a notice, up to 99,999
   copies. A product is not checked at all: a pick only counts while it fits
   (0044). A card or a rarity we don't know leaves the line out.
7. **An old card number finds its card**, like a typed passcode (0019, 0024). In
   a backup from before a card was renumbered, a line means the entry that the
   sync has made of it since: where the file tells artworks of the card apart,
   an empty `artwork_id` means the old standard artwork (0041, 5), and a set code
   the new card doesn't have also finds the entry without one.
8. **The file is untrusted.** At most 5 MB and 20,000 lines; a longer one can be
   split, because an import only adds. A request without a length is refused, as
   it could be endless. A quote that is closed in the middle of a cell refuses
   the file and names the line: it was most likely never closed and has swallowed
   the lines after it. A cell that a spreadsheet would run as a
   formula gets a `'` in front, and the import takes exactly that one off again.
9. **Made for Excel, too.** The file is UTF-8 with a byte order mark, and has
   `;` between the cells when the interface is German, else a comma: Excel in
   each language opens only its own one in columns. The import takes comma,
   semicolon and tab, and Windows-1252, whatever the language.

## Consequences

- Left out, because they aren't part of an entry: the day it was added or
  changed, and a collection's description and sharing. Collections the import
  creates are private. Empty collections aren't in the file.
- Language, condition and edition are not in the file: the inventory doesn't
  record them (0017).
- Changing a line's set code, rarity, artwork, product or collection in the file
  makes it another entry. The import adds it and leaves the old one; the preview
  says how many entries aren't in the file.
- If the user picked or dropped such an artwork between the backup and the
  sync, or imports only a part of the file, a line can be taken for a new entry
  or for the one of the other artwork. The preview shows that.
- The import runs in the request and blocks the server while it does.
