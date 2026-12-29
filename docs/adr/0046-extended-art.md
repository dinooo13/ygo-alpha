# 0046: Extended art on the drawn card

## Status

Accepted (#236). Extends [0038](0038-drawn-printing-cards.md) and
[0045](0045-rarity-effects.md): a drawn printing with extended art has its artwork
over the whole card, and the Grand Master Rare has a look of its own instead of the
Starlight Rare's. With it, decision 3 of 0045 has an exception: another rarity of the
same set code can be another drawing.

## Context

Since Rarity Collection 5 some printings have extended art: the artwork runs over
frame and border. It is not a rarity: the same card comes as an Ultra Rare and a
Starlight Rare with it, and sometimes the same set code and rarity comes with and
without it. YGOPRODeck, our catalog source, says nothing about it and has no pictures
of it. Yugipedia's set lists mark it per set code and rarity; all 208 printings it
marks match YGOPRODeck's.

On the printed cards the monster is drawn over the frame, with more of the picture than
the normal artwork shows. We have only the normal, square artwork.

The owner reviewed drawings next to photos of real cards over several rounds. This ADR
brings the approved look into the app.

## Decision

1. **An imitation from our own artwork.** It covers frame and border from right below
   the upper edge of the card to right below the text box, and fades at both ends, so the
   upper edge of the name bar and the lower part of the frame show. The text box stays on
   top, 58 % solid; the lettering gets a soft glow and nothing is added behind it. A note
   under the card says that it is an imitation.
2. **`extended-art.json` lists the printings,** by English set code: `ur`, `str`, and
   with a `?` where the same rarity also exists with the normal artwork.
   `pnpm extended-art:fetch` reads it from Yugipedia again. It is a file in the
   repository, not part of the catalog sync: a few new cards per set, and Yugipedia's
   page layout is no interface we can rely on every night. The catalog has only
   the English set codes of these sets, and only those can be picked.
3. **A Grand Master Rare always has it,** also in a set the list doesn't know.
4. **Where both exist, the normal artwork shows first** and a switch below the printing
   shows the other (40 Ultra Rares). The choice isn't saved.
5. **The drawing library draws the card twice,** as always and with the lettering only;
   `extended-drawing.ts` puts artwork, text box and lettering together on a canvas.
   What it needs (`extended`: the kind of border) is part of the drawing's data and so of
   its cache key. Every other drawing keeps its bytes and its key.
6. **The artwork has the same size on every card,** so it is behind the whole text box
   and the box looks alike everywhere. A wide picture loses more at the sides than on the
   real card, and the text of a Pendulum Monster covers more of the figure.
7. **The border:** Starlight Rares since Chaos Origins have a rainbow border, shining
   through the artwork. Grand Master Rares have a black one with hieroglyphs, which are
   drawings of our own, not the printed ones.
8. **The foil of an Ultra Rare covers the whole picture,** much fainter than in the
   artwork window. A Grand Master Rare has level rows of dots, upright bands of light, and
   silver for name, stars, rims and the frame of the text box. On every extended card the
   foil also runs over the text box; the dots are at half strength there. The black field
   for the serial number says `---/100`, in digits like the printed ones: we don't know
   the number and don't make one up.

## Alternatives considered

- **Cutting the figures out,** so that only they run over the frame, as printed. A trial
  with a segmentation model worked for some artworks and failed where figure and
  background have the same colours. The owner preferred the whole artwork.
- **The whole name bar behind the name.** Without the rest of the frame it floated over
  the picture.
- **A size per card,** as on the real ones. Where the artwork ended higher, the text box
  looked much more solid than on the next card, and every new card needed a decision.
- **Pictures of the real cards.** They belong to others and exist for few cards.
- **Saving "extended" on an owned copy.** It would become part of a stack's identity
  ([0041](0041-artwork-of-owned-copies.md)): a decision of its own.

## Consequences

- A new set with extended art shows the normal artwork until someone runs the script.
  The script stops at a rarity that has no look yet.
- MAMO-EN019 and MAMO-EN020 are in Yugipedia's list, but not among the cards Konami
  names for that set.
- Drawing such a card takes about 0.6 s instead of 0.33 s on the 4-core home server,
  because the library draws it twice. After that it comes from the browser's cache.
- A change to the drawing code (the files in `printing-card-deps.test.ts`) that changes
  pictures needs a higher `PRINTING_CARD_VERSION`; a test reminds of it.
