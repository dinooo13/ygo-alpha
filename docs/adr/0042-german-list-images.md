# 0042: Drawn German images in the lists

## Status

Accepted (#227). Uses the drawing code and the artworks of
[0038](0038-drawn-printing-cards.md), and extends
[0025](0025-primary-artwork-and-set-facet.md) and
[0041](0041-artwork-of-owned-copies.md): their one picture per card or entry can
now be a German one. Card images are no longer always English
([0015](0015-german-card-data.md)).

## Context

The card detail draws a printing in German, but every list still showed
YGOPRODeck's English scan. No source has German scans. A drawing takes 0.15 to
0.3 seconds and needs the drawing library, its assets and an artwork of about
200 KB: far too much for 24 cards on a page, so the images have to exist before.

What limits the solution:

- The server can't draw. It needs a canvas, which means a browser or a native
  addon, and the production host has neither
  ([0028](0028-plesk-deployment.md)); the Docker image stays free of them
  ([0035](0035-published-docker-image.md)).
- About 14,200 artworks belong to cards with German data that we can draw.
- Shared pages show the same lists to signed-out visitors.

## Decision

1. **A script draws the images ahead of time**, on any machine with a checkout:
   `pnpm images:german` (`scripts/draw-german-images.mjs`). It bundles
   `app/utils/printing-card/` with esbuild and runs it in Playwright's headless
   Chromium, so the list images and the card detail come from the same code. The
   card is drawn in full and then made smaller, so a text breaks the same way.
   The page has no network; the script hands it the assets of the checkout and
   the artworks of the server.
2. **One image per artwork**, 336×490 pixels, WebP at quality 0.7: about 28 KB,
   like the small scan (268 pixels wide, about 27 KB). It is also what a shared
   page shows enlarged. It has no set code, because it stands for the card.
3. **Files next to the artworks, the key in the database.** The server stores
   `card-images-de/<artwork id>.webp` next to the database, and
   `catalog_card_image.german_image_key` (migration 0024, a nullable column)
   says what the image shows. The key is a hash of everything that is drawn, of
   the size, and of `PRINTING_CARD_VERSION`, like the browser cache of 0038. Only
   the script makes and compares keys; for the server they are opaque.
4. **Every run compares.** `GET /api/admin/catalog/german-images` returns the
   cards with all that is drawn on them, the stored keys and whether the files are
   there. The script draws where the key differs or the file is missing. That makes
   a run resumable, and a second one draws nothing. With `--all` it first draws 50,
   then says how long the rest takes and how much space it needs, and asks. It also
   deletes the images of cards that lost their German data or can't be drawn any
   more.
5. **The upload is narrow.** `PUT /api/admin/catalog/german-images/:id` needs the
   admin token ([0027](0027-invite-code-and-admin-token.md)), an artwork of the
   catalog, a key of up to 40 letters, digits and dashes, and a `Content-Length` of at
   most 256 KB. The body is read only then, and must be exactly one lossy WebP
   picture of the right size, with no metadata and nothing after it. The file
   name comes from the id. The artwork route of 0038 takes the admin token as
   well, because the script has no session.
6. **The lists.** Every list that shows a thumbnail has `imageDe` next to
   `imageSmall` (in the inventory list, `imageUrlSmall`), from the same image row
   and the same SQL helpers, or null. As with `nameDe`, the client picks:
   `CardThumb` shows it in the German card language, so changing the language
   changes the images at once. If it fails to load, the scan shows. The card
   detail has `imageDe` per artwork and shows it until its own, larger drawing
   is ready (decision 8 of 0038).
7. **Served without a session** at `/api/catalog/german-images/:id?v=<key>`: the
   route only reads files that are there, never fetches one, and a card image is
   nothing private. A new picture has a new key and with it a new URL. The
   `Cache-Control` (a day, then revalidated with an ETag) is for a picture drawn
   again under the same key, from a replaced artwork file. The CSP
   ([0029](0029-security-headers.md)) already allows images from our own site,
   and the service worker doesn't touch `/api`.

## Alternatives considered

- **A page of the server's own app that draws.** The script would need no
  bundler, but production would carry a page only the script uses, and the
  images would depend on what is deployed.
- **Drawing in Node.js with a canvas addon.** Another text renderer: the images
  would differ from the card detail.
- **Only files, without the column.** Every list query would have to look at the
  folder, or keep a list of it in memory, per process.
- **A larger image as well, or 168 pixels to save space.** The first doubles the
  space for the enlarged view of shared pages alone; at 168 pixels the name is
  blurred on every phone.

## Consequences

- Without a run nothing changes: every `imageDe` is null.
- A full run draws about 14,200 images. Projected from a sample of 251 (each
  frame type, the longest texts, all nine Dark Magicians) on a 4-core machine
  next to the server: 0.18 s each, about 45 minutes, with the artworks already
  there, and 0.29 s, about 70 minutes, if the server fetches them on the way. The
  images take about 400 MB, the artworks up to 3 GB more on the server.
- After a catalog update (also the automatic one of
  [0040](0040-automatic-catalog-update.md)) new cards show the scan, and a changed
  text shows the old image, until somebody runs the script.
- Raising `PRINTING_CARD_VERSION` makes every list image outdated. They stay
  until the next run, which draws all of them again.
- The card detail draws its standard image itself in German (0038), so it doesn't
  depend on a run. Shared pages do, also for the enlarged image: a signed-out
  visitor can't load the artworks to draw with. The thumbnails of the artwork
  picker stay cropped from the English scans; no text of the card is on them.
- An image the catalog drops leaves its file behind.
- Two development dependencies are now part of an operator's tool: Playwright and
  esbuild (which Vite and Nuxt already bring along).
