# 0045: The look of a rarity on the drawn card

## Status

Accepted (#233). Replaces "no foil" in decision 9 of
[0038](0038-drawn-printing-cards.md): a drawn printing now has the look of its
rarity. The rest of that decision stays (no hologram sticker, no copyright line).
The Grand Master Rare and printings with extended art: [0046](0046-extended-art.md).
Follows the motion policy of [0016](0016-visual-design-system.md) and the
Content Security Policy of [0029](0029-security-headers.md).

## Context

A tester asked for the rarity on the card itself: a Secret Rare and a Common of
the same card looked the same in the card detail. No source has images per
printing (0038), and photos of real cards belong to others.

The owner reviewed a test page with our effects next to photos of real cards over
five rounds and approved the fifth. This ADR brings exactly that look into the
app. Two things came out of the rounds: only the letters of a name are coloured,
with nothing drawn behind them, and the dots of the Secret family are fine
(0.65 % of the card's width).

## Decision

1. **Our own CSS and canvas, no pictures of real foil.** The layers are in
   `app/assets/css/card-effect.css`; what CSS can't do is computed in the browser
   (`app/utils/card-effect/`). No new dependency.
2. **Only the large drawn card in the card detail,** once a printing with a
   rarity that has a look is chosen. Not the standard image, a scan or list image
   that stands in for a drawing, thumbnails, lists or public pages. The image file
   stays the plain drawing, so its cache and the German list images
   ([0042](0042-german-list-images.md)) don't change.
3. **The effect belongs to the drawing on show, not to the selection.**
   `usePrintingDrawing` hands out both together, so the previous drawing keeps its
   own look while the next one is drawn. Another rarity of the same set code is
   the same drawing and only changes the look.
4. **The plain card comes first, as fast as before.** What the look needs is made
   afterwards and fades in as a whole. If anything fails, or the browser lacks
   masks, blend modes, container units or `@property`, the card stays plain.
5. **One typed table** (`rarity-effect.ts`) has an entry for every rarity key, so
   a new key without one doesn't compile. A look is a foil and the metal of the
   name. Where we have no look of its own:
   - Millennium, parallel and Kaiba rarities have that of the rarity below them;
     a Normal Parallel Rare therefore has none. Rush Duel rarities shine all over,
     like Starlight; a Gold Rush Rare looks like a Gold Rare.
   - A Holographic Rare is the Japanese name of the Ghost Rare. A Holofoil Rare is
     a Super Rare here.
   - A **Ghost/Gold Rare** has the pale artwork of a Ghost Rare and a gold name.
     Its set is full of Gold Rares, and the artwork is what tells it from those.
   - The Quarter Century look has no "25th" logo (0016: no Konami logos).
6. **The shimmer is always there and stands still,** at 55 % of its strength.
   Under a mouse it gets stronger and follows the pointer with the tilt. On touch
   screens and with reduced motion nothing moves. With forced colours there is no
   effect. The layers are hidden from screen readers; the rarity is written next
   to the card. The generic hover sheen stays on every other card.
7. **The text box stays readable:** most looks leave it out, the coats of
   Starfoil, Shatterfoil, Mosaic and Duel Terminal are fainter there.
8. **The letters come from the drawing library.** Only it knows where they are,
   also in a condensed name. A second, small canvas draws nothing but the name, 1.5
   times as wide as the card's picture; it needs no artwork and no frame. The
   mask, and the stamp computed from it, are cached in the browser like the
   drawing, so a cached printing doesn't load the library.
9. **The engraving of an Ultimate Rare is computed from the picture of the card,**
   as plain arithmetic, because Safari's canvas has no `filter`. The work is cut
   into slices of 8 ms on the main thread.

## Alternatives considered

- **The rarity overlays of the drawing library.** Ready-made pictures of
  unclear origin for a few rarities, and they don't move with the light.
- **WebGL.** Closer to real foil under the mouse, but a second renderer to
  maintain, and a graphics context per card on phones.
- **Drawing the look into the image file.** It couldn't follow the light, and
  every rarity would be another file.
- **A worker for the engraving.** It would take the 0.25 s off the main thread
  completely. Slices were enough: in the built app the look adds at most one task
  of about 50 ms. The drawing itself has one of about 120 ms.
- **The name from the difference of two drawings in two colours,** as on the test
  page: twice the work, and only as sharp as the picture.

## Consequences

- Measured on the 4-core home server, in headless Chromium: the plain card takes
  about 0.35 s as before; a stamped name follows after 0.1 s, an Ultimate Rare
  after 0.55 s.
- The effect pictures take about 75 KB per name and 0.45 MB per Ultimate Rare
  (more in Safari, which can't write WebP); the
  browser keeps the last 100. A change to `pixels.ts` needs a higher
  `EFFECT_PICTURES_VERSION`.
- The masks fit the layout of the drawing library. A new version of it needs a
  look at `geometry.ts`, too.
- A look is an approximation of a kind of foil. It says nothing about the real
  print of one set, whose foil may differ.
