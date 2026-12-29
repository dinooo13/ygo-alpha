# YGO Alpha: Developer Guide

Everything you need to run, configure and work on YGO Alpha: setup, configuration,
data sources, how the features behave in detail, and the checks every change has to pass.
For the product overview see the [README](../README.md); for the plan see the
[Roadmap](Roadmap.md), and for branching and PRs see [WORKFLOW.md](WORKFLOW.md).
Structural decisions are recorded as [ADRs](adr/).

Built with [Nuxt 4](https://nuxt.com), [Nuxt UI](https://ui.nuxt.com), SQLite via
Drizzle, Better Auth and the Vercel AI SDK.

## Requirements

- Node.js 22 or newer
- pnpm 11 via [Corepack](https://nodejs.org/api/corepack.html) (included with Node 16.13 and newer)

```bash
corepack enable
```

## Setup

```bash
pnpm install
```

Configure environment variables (optional for local development; unsafe defaults allow it to run without this step):

```bash
cp .env.example .env
```

See [`.env.example`](../.env.example) for all available variables:

- `NUXT_BETTER_AUTH_SECRET` - secret for Better Auth (required in production, for example `openssl rand -base64 32`)
- `NUXT_PUBLIC_BETTER_AUTH_URL` - publicly reachable base URL of the app
- `NUXT_DB_FILE_PATH` - path to the SQLite database file (default: `./data/app.db`; the directory is created automatically)
- `NUXT_INVITE_CODE` - shared invite code the register form asks for (case, spaces and dashes don't matter). Empty = anyone can sign up; **set it in production** ([ADR 0027](adr/0027-invite-code-and-admin-token.md))
- `NUXT_ADMIN_TOKEN` - bearer token for the `/api/admin/**` catalog sync endpoints. Empty = those endpoints are off
- `NUXT_CATALOG_SYNC_TIME` - time of day (`04:00`) at which the app updates the card catalog every day. Empty = off (see [Card Catalog](#card-catalog))
- `NUXT_CARD_PRICES_TIME` - time of day (`05:00`) at which the app downloads Cardmarket's prices every day. Empty = off, and no prices are shown (see [Card prices](#card-prices))
- `NUXT_ASSISTANT_API_KEY` - API key for the chat assistant (optional; falls back to `OPENAI_API_KEY`). Without a key or a custom base URL the feature is disabled and the UI shows a notice instead.
- `NUXT_ASSISTANT_PROVIDER` / `NUXT_ASSISTANT_BASE_URL` / `NUXT_ASSISTANT_MODEL` / `NUXT_ASSISTANT_REASONING_EFFORT` - override the assistant's provider (`openai` / `fake`), the OpenAI-compatible endpoint's base URL, the model id (default `deepseek-v4.1-flash`, as OpenCode Go names it; set the model on any other provider, e.g. with only an OpenAI key), and an optional `reasoning_effort` some gateways (e.g. OpenCode Go) require; see [`.env.example`](../.env.example)
- `NUXT_ASSISTANT_VISION_MODEL` - optional override model for chat turns that include an image (the chat assistant at `/assistant`, see below); leave empty to use `NUXT_ASSISTANT_MODEL` for those turns too
- `NUXT_ASSISTANT_TITLE_MODEL` - the model that names a conversation after its first exchange (default `glm-5.3-flash`, on the same endpoint; `off` keeps the first message as the title)
- `NUXT_ASSISTANT_PRICES` - what the models cost, as JSON by model id in US dollars per 1M tokens; the usage budget counts with it. Set it for any model other than the default ones: without a price a model counts at a high fallback
- `NUXT_ASSISTANT_LIMITS_BUDGET_5H` / `_WEEK` / `_MONTH` - the usage budget per user in US dollars for the last 5 hours, 7 days and 30 days. Empty = no limit ([ADR 0039](adr/0039-assistant-usage-budget.md))
- `NUXT_ASSISTANT_LIMITS_EXEMPT_EMAILS` - comma-separated e-mail addresses of users without a budget

## Development

Start the dev server at `http://localhost:3000`:

```bash
pnpm dev
```

For a throwaway server next to it (agents use this to check their work), run
`PORT=3417 pnpm dev:agent`. It has a scratch database in `.agent/`, the E2E catalog fixture and
the fake assistant with a small usage budget. `PORT=3417 pnpm seed:demo` then adds a demo account
(`demo@example.com` / `demo-duelist-2026`) with decks, an inventory and a tournament; see
`## Verify` in [`AGENTS.md`](../AGENTS.md).

The service worker is off in dev (#94). Start with `PWA_DEV_SW=1 pnpm dev` to test PWA behaviour; then
restart the dev server by hand whenever `.nuxt` was wiped (`pnpm install`, `nuxt prepare`, `pnpm build`).
A dev service worker left over from earlier runs is harmless (it only precaches `suppress-warnings.js`);
unregister it once in DevTools → Application → Service workers.

## Database / Migrations

Drizzle migrations live in `server/db/migrations` and are **applied automatically on server startup** (`server/plugins/migrate.ts`), so no manual step is required for normal development or production operation.

When the schema changes, manually generate or apply a new migration:

```bash
pnpm db:generate   # generate a new migration from server/db/schema.ts
pnpm db:migrate    # apply migrations manually
```

Check what `db:generate` wrote before committing it: for a dropped or changed foreign key, drizzle-kit may generate a table rebuild (`PRAGMA foreign_keys=OFF`, `CREATE TABLE __new_…`, `DROP TABLE`). The migrator runs every migration inside one transaction, where that pragma has no effect, so the rebuild's `DROP TABLE` cascade-deletes the child rows. Hand-write such migrations instead: drop the column's indexes, then `ALTER TABLE … DROP COLUMN` (see migration 0017). That works when the foreign key is a column constraint (`… REFERENCES …` on the column itself, as `ALTER TABLE … ADD` writes it). A column named in a table-level `FOREIGN KEY (…)` clause of a `CREATE TABLE` (e.g. `owned_card.printing_id`, ADR 0017) can't be dropped that way: SQLite fails with "unknown column … in foreign key definition", and only a table rebuild, which the migrator can't run safely, removes it. A test fails on any later migration that rebuilds a table.

## Card Catalog

The global card catalog (`catalog_card`, `catalog_set`, `catalog_printing`, `catalog_card_image`) is populated from the [YGOPRODeck API](https://ygoprodeck.com/api-guide/) rather than entered by hand. See [`docs/adr/0001-card-catalog-data-model.md`](adr/0001-card-catalog-data-model.md) for the schema/import design.

After running migrations, populate (or refresh) the catalog with a full sync — this is **not** run automatically on startup, since it fetches the entire card database:

```bash
# Dev server only (nitro's dev task runner, no session needed)
curl -X POST http://localhost:3000/_nitro/tasks/catalog:sync
```

On a production server (the `/_nitro/tasks` runner exists only in dev, and nuxi has no `task` command), trigger it with the admin token (`NUXT_ADMIN_TOKEN`; a signed-in session is not enough, [ADR 0027](adr/0027-invite-code-and-admin-token.md)):

```bash
curl -X POST https://your-host/api/admin/catalog/sync \
  -H "Authorization: Bearer $NUXT_ADMIN_TOKEN"
```

In the Docker image, `docker compose exec app sync-catalog` does the same without the token. To have the app do it every day, set `NUXT_CATALOG_SYNC_TIME` (both under [Docker](#docker)). However it is started, only one update runs at a time; the endpoint answers a second one with 409 ([ADR 0040](adr/0040-automatic-catalog-update.md)). To try an update without fetching the real card data, load `scripts/fake-card-sources.mjs` into the built app (see there).

The sync is idempotent (upsert-based) and safe to re-run at any time to pick up new or updated cards. Cards YGOPRODeck no longer lists (renumbered pre-release placeholders, changed passcodes) are marked retired and hidden from search; inventory, decks and wishlists that use them move to the renumbered card (see [ADR 0019](adr/0019-retired-catalog-cards.md)). Printings and images the response no longer lists are removed ([ADR 0024](adr/0024-passcode-aliases-and-catalog-cleanup.md)). Card images are remote YGOPRODeck URLs, which the lists load directly; only the artwork for drawing a printing comes from our own copy (see [Card artwork](#card-artwork)).

The sync also stores the printed monster type line ("Dragon/Synchro/Effect", `catalog_card.type_line`), which drawing a printing needs ([ADR 0038](adr/0038-drawn-printing-cards.md)). **After deploying this change, run `catalog:sync` once**; until then it is empty.

### German card data

Official German card names and texts come from a second source, the
[ygoresources card-history repo](https://github.com/db-ygoresources-com/yugioh-card-history)
(one JSON file per card and language, keyed by Konami id). They are stored in
`catalog_card_translation` and joined through `catalog_card.konami_id`, which the
YGOPRODeck sync fills. YGOPRODeck stays the source for everything else, images
included. See [`docs/adr/0015-german-card-data.md`](adr/0015-german-card-data.md).

- `catalog:sync` (and `POST /api/admin/catalog/sync`) runs the German sync right
  after the card sync. That part is best effort: if it fails, the card result
  still stands and the response reports the error under `translations`.
- The German sync on its own: `POST /_nitro/tasks/catalog:sync-translations` on
  the dev server, or `POST /api/admin/catalog/translations/sync` (same admin token). It asks GitHub
  for the head commit once and is `skipped` when nothing changed since the last
  successful run; otherwise it streams the repo tarball (~15 MB) and reads only `de/`.
- **After deploying this change, run `catalog:sync` once.** Until then no card has
  a Konami id, and the standalone German sync fails with
  "catalog has no konami ids; run catalog:sync first".
- Cards without a Konami id or without a German file (OCG-only cards, tokens,
  skills, …) have no German data and fall back to English.
- Card search is bilingual everywhere: a search matches the English or the German
  name, ignoring case, umlauts, `ß`, spaces and punctuation
  (`server/utils/card-name-search.ts`).
- Cards are shown in the **card language**: by default the interface language,
  or German / English as picked under "Kartensprache / Card language" in the
  profile settings. API responses always carry the English `name` (and `desc`)
  plus the German `nameDe` (and `descDe` in the card detail); the client picks.
  Card types, attributes and races follow the card language too ("FINSTERNIS",
  "Hexer", "Schnell"; `card.value.*` in the i18n catalogues), while filter values
  stay English. Rarities and set names stay English, and so do the card images in
  the lists until the [German ones](#german-list-images) are drawn.

German card texts: [ygoresources.com](https://db.ygoresources.com/) — card-history
repo. The texts are Konami's; the repo has no licence. Turning the sync off
leaves the app on English card data.

### Drawn printings

The card detail has a select below the image, except in the deck editor. The
chosen printing is drawn in the browser, in the card language, with its set
code ([ADR 0038](adr/0038-drawn-printing-cards.md)). In German, so is the standard
image, without a set code and also in the deck editor; in English, that one is
YGOPRODeck's scan. A drawing needs three things: the
type line from a catalog sync (monsters only), the [card assets](#card-assets)
and the [artwork](#card-artwork).

- `CardPrintingImage.vue` shows the image, the select and the status. It starts
  with the printing the overlay was opened from (an inventory row, a quick entry
  line), else with the owned one with the most copies (`ownedPrintings` of
  `GET /api/catalog/cards/:id`), else with the standard image.
- `usePrintingDrawing` looks in the browser cache, else draws. The previous
  drawing stays until the next one is ready. Before the first one, and when one
  fails (with "Erneut versuchen"), the artwork's [German list
  image](#german-list-images) shows, else the scan.
- `app/utils/printing-card/data.ts` maps a catalog card to the library's data
  and decides which cards can be drawn. The others (Skill Cards, Tokens, cards
  with a value missing) have no select and show the scan.
- `app/utils/printing-card/renderer.ts` is the only module that imports
  `yugioh-card` and `leafer`. They are browser-only and 290 KB gzipped, so load
  it with `import()`. The build puts them in `_nuxt/on-demand/`, which is
  neither prefetched nor precached (`nuxt.config.ts`, `pwa.config.ts`).
  `e2e/server-bundle.spec.ts` checks that, and that nothing of them ends up in
  the server bundle.
- `app/utils/printing-card/render-cache.ts` keeps the last 150 drawings in the
  Cache API, which browsers offer on HTTPS and `localhost` only. Elsewhere every
  view draws again.

#### The look of the rarity

A drawn printing has the look of its rarity
([ADR 0045](adr/0045-rarity-effects.md)). The plain card shows first; the look
fades in when its pictures are ready.

- `app/utils/card-effect/rarity-effect.ts` maps every rarity key to a foil and the
  metal of the name. A new key in `shared/rarity.ts` needs an entry there.
- `app/assets/css/card-effect.css` has the looks, `CardEffectLayers.vue` the
  layers for each foil. Sizes are in `cqw`, hundredths of the card's width.
- `pictures.ts` gets the pictures together: the tiles of the foils (`patterns.ts`),
  where frames, stars and the attribute are (`geometry.ts`), and what is computed
  from the card (`pixels.ts`: the mask and the stamp of the name, the engraving).
  The letters come from `renderCardName` in `renderer.ts`.
- The computed pictures are in the browser cache, too. Raise
  `EFFECT_PICTURES_VERSION` (`render-cache.ts`) when they change.
- To see a rarity in `pnpm dev:agent`, add a copy with any set code and that
  rarity to the inventory and open the card there.

#### Extended art

Some printings have their artwork over the whole card
([ADR 0046](adr/0046-extended-art.md)). `app/utils/printing-card/extended-art.json`
lists them. When a new set has some, fetch the list again and commit it:

```bash
pnpm extended-art:fetch
```

`extended-art.ts` looks a printing up, `extended-drawing.ts` draws it. To see one in
`pnpm dev:agent`, add a copy with a set code and the rarity Grand Master Rare to the
inventory; the small catalog there has none of the listed set codes.

#### After a change to the drawing

When drawn cards look different after a change (the library, an asset, the
drawing code), raise `PRINTING_CARD_VERSION`, or browsers keep showing the old
drawings. `tests/nuxt/printing-card-deps.test.ts` fails as a reminder. A changed
card text needs nothing: it is part of the cache key. The [German list
images](#german-list-images) use the same code and version, so they have to be drawn
again too.

### Card assets

`public/card-assets/` holds the frames, icons and fonts for drawing a printing in
the browser ([ADR 0038](adr/0038-drawn-printing-cards.md)): a half-size WebP subset
of the [yugioh-card](https://github.com/kooriookami/yugioh-card) assets from one
pinned commit, plus our German attribute icons. Source and licence are in its
`NOTICE.md`. The files are generated and committed; to rebuild them (Node.js 22.18
or newer, the script imports a TypeScript file):

```bash
pnpm exec playwright install chromium   # once
pnpm assets:cards
```

The script checks its downloads against `manifest.json` and writes a contact sheet
to the temp folder; look at it before you commit. When an asset changes after a
release, raise `PRINTING_CARD_VERSION` (`app/utils/printing-card/version.ts`) and
delete the old `v<n>` folder: the version is part of the URL, so browsers never
use an old file.

### Local Card Images

YGO Omega card assets copied into `public/assets/ygo-omega/de` are Unity bundle
payloads, not browser-ready images. Extract them into stable web assets with:

```bash
python3 -m pip install UnityPy Pillow
pnpm assets:extract:omega
```

The extractor writes images to `public/assets/cards/de` and creates
`public/assets/cards/de/manifest.json`, keyed by card id when the Unity texture
name contains a known id from Omega's copied `db.sqlite`.

### Card artwork

Drawing a printing needs the card's artwork from our own site, because YGOPRODeck
sends no CORS header (ADR 0038). `GET /api/catalog/artwork/:id` serves it to
signed-in users from `card-artwork/` next to the database (`data/card-artwork/`
by default). A missing artwork is fetched once from YGOPRODeck when it is first
requested, for ids in `catalog_card_image` only; after a failure the server waits
10 minutes before it tries that one again (`server/utils/card-artwork.ts`).

Nothing has to be prepared, but the artworks can be copied ahead of time, the
alternate ones too (users can pick them, [ADR 0041](adr/0041-artwork-of-owned-copies.md)). The
script calls the running server, which downloads them, and needs its admin token:

```bash
export NUXT_ADMIN_TOKEN=...
pnpm artwork:copy --url https://your-host               # 5 artworks, to try it
pnpm artwork:copy --url https://your-host --all         # everything, asks first
```

All of them take about 3 GB and an hour; check the free space first. The script
skips what is already there, so stop it and start it again as you like. It ends
by itself when nothing works any more (the image host is down, the disk is full)
and prints the reason. `--help` lists the other options.

To fetch an artwork again, delete its file (and that of its
[German list image](#german-list-images)); browsers keep the old one for up to 30
days. The E2E catalog fixture comes with a placeholder for each of its
artworks, so E2E runs and `pnpm dev:agent` never contact YGOPRODeck.

### German list images

No source has German card scans, so the lists show English ones. A script can draw
a small German image of every card ahead of time ([ADR 0042](adr/0042-german-list-images.md)).
With German as the card language, catalog, inventory, decks, wishlist and shared
pages then show those. Without a run nothing changes. The English scan stays for
Skill Cards, Tokens, cards without German data and cards not drawn yet.

The server draws nothing. The script runs from a checkout, on any machine that
reaches the server, and needs the server's `NUXT_ADMIN_TOKEN`:

```bash
pnpm exec playwright install chromium                    # once
export NUXT_ADMIN_TOKEN=...
pnpm images:german --url https://your-host                # 5 images, to try it
pnpm images:german --url https://your-host --all          # everything, asks first
```

Update the card catalog first: the German texts and the type lines of monsters come
with it.

**A full run** draws about 14,200 images, one per artwork (catalog of December 2026).
Projected from a sample of 251 cards, on a 4-core machine next to the server:

| | Artworks already on the server | Server fetches them on the way |
| --- | --- | --- |
| Time | about 45 min (0.18 s each) | about 70 min (0.29 s each) |
| Space on the server | about 400 MB (28 KB each) | the same, plus up to 3 GB of [artworks](#card-artwork) |

Over the internet it also has to download every artwork from your server, up to
3 GB in a full run. The browser takes about 1 GB of memory. `--all` measures on your
machine: it draws 50, then says how long the rest takes and how much space it needs,
and asks.

**After a catalog update or a new version of the app,** run it
again: it draws only new and changed cards. When nothing changed it ends within
seconds. Stop it and start it again as you like. It ends by itself when five cards in
a row fail; `--help` lists the options.

The images are in `card-images-de/` next to the database (`data/card-images-de/` by
default). To draw one again, for example after replacing its artwork, delete its file
and run the script. To go back to the English scans, delete the folder and run
`UPDATE catalog_card_image SET german_image_key = NULL` on the database.

- `app/utils/printing-card/german-image.ts` says what an image shows and makes its
  key, a hash of everything on it. The renderer is the card detail's.
- `server/utils/german-images.ts` checks and stores the uploads and lists the cards
  for the script. `primaryImageUrlSql('imageDe')` and `ownedImageUrlSql('imageDe')`
  give a list the image's URL; pass it to `CardThumb` as `src-de`.
- `e2e/german-images.spec.ts` runs the script against the E2E server.

### Card prices

The inventory and the dashboard show Cardmarket's trend prices, matched to our printings ([ADR 0043](adr/0043-cardmarket-prices.md) has the source, the permission, the rules and how well they do). `NUXT_CARD_PRICES_TIME` is both the time of the daily download and the switch: without it no price leaves the server.

- `server/utils/cardmarket-download.ts` reads the three files, `cardmarket-match.ts` finds the products of our printings, `cardmarket-overrides.ts` has the exceptions with a reason each, `card-price-refresh.ts` checks the download and stores the result.
- `server/utils/card-prices.ts` turns that into the price of a stack and the value of a collection.
- Where several products fit, the price in the detail panel opens them to pick from (`InventoryProductSelect`, [ADR 0044](adr/0044-picked-cardmarket-product.md)). The pick is part of the stack's identity (`owned_card.cardmarket_product_id`), and new copies don't take it over. Only `GET /api/inventory` returns it, so a new endpoint should use `toOwnedCardView`, which leaves it out.
- In the Docker image, `sync-prices` updates them by hand (see [Docker](#docker)). `pnpm dev` has no command for it: the download runs at the set time.
- The E2E server and `pnpm dev:agent` never download. They get made-up prices for some cards of the E2E catalog (`seedPriceFixture` in `server/db/fixtures/catalog-fixture.ts`): LDS2-EN018 has four products, LOB-001 three with different days. The product ids are made up too, so their Cardmarket links lead nowhere useful.

## Schnellerfassung

`/inventory/quick-entry` adds many cards at once from a pasted or typed list, and
nothing is written before it has been confirmed:

- **Liste** – one card per line. Quantities (`3x Dark Magician`,
  `Dark Magician x3`, `3 Dark Magician`), set codes (`Dark Magician (SDY-006)`
  or a bare `SDY-006`; English codes only, the catalog has no others), and 8-digit passcodes (`46986414`) are recognized
  automatically. The passcode printed on a card also works when YGOPRODeck
  lists it as an alternate artwork of the card (ADR 0024). Every typed line is a
  row of its own, also an identical one, so each copy gets its own rarity (#207).
- **Decklisten** – the same box reads YDK files, `ydke://` links, YGO Omega deck
  codes and text recipes (see [Decks](#decks)). Header, comment and section lines
  (`Monster`, `Zauber`, `Extra Deck`, `#main`, `!side`) never become rows. A code,
  or a list with a section line, is a deck list: entries for the same card are
  merged (across sections), so a YDK with one line per copy is one row per card.

A list may have 50 different lines (each is a catalog lookup), and the review
table holds 200 rows. The page refuses a list that doesn't fit and keeps its text.

The review table preselects certain matches (passcode, set code, exact name)
and anything scoring at least 0.85, marks weaker hits as "Unsicher" with a
candidate dropdown, and offers an inline catalog search for lines without a
match. The collection comes from a "Standard-Sammlung" default and can be
overridden per row. Every row with a card selected also has the card's set codes
and rarities, both optional ([ADR 0034](adr/0034-inventory-printings.md)); a set
code in the line preselects them, and the list of codes loads when its menu opens.
Saving posts the rows to `POST /api/inventory/bulk` in batches of 50, each
batch in one transaction. The review table empties as rows are saved; what was
written (card, copies, collection and the stack ids of the bulk answer) stays
in a "Gerade gespeichert" panel below it, which moves exactly those copies to
another collection through `POST /api/inventory/move` and can be dismissed. It
never refills the review table, so nothing is written twice.

Recognizing a card from a photo now lives in the chat assistant
(`/assistant`, see below) instead of its own modes here
— see [`docs/adr/0010-chat-assistant-with-tools.md`](adr/0010-chat-assistant-with-tools.md)
(supersedes [`docs/adr/0003`](adr/0003-client-side-ocr-and-speech-entry.md)).

## Inventar und Sammlungen

The inventory is the master list; collections partition it (a copy is in one
collection or none, [ADR 0032](adr/0032-collections-built-by-moving-copies.md)).
Collections are built by moving copies:

- `POST /api/inventory/move` takes up to 200 `{ ownedCardId, quantity?,
  toCollectionId }` items (`null` = ohne Sammlung, no `quantity` = the whole
  stack) and applies them in one transaction. It answers with the stack each
  item ended up in. A partial move splits the stack; a whole stack is re-pointed
  or merged into the target's stack (notes joined, target first).
- The "Liste" of `/inventory` has a "Verschieben" button per row and "Auswählen"
  for a selection of whole stacks; the target can be a new collection.
- "Löschen" in the same selection bar removes the selected stacks with all
  their copies after a confirmation: `POST /api/inventory/delete` takes up to
  200 `ownedCardIds` and deletes all of them or none.
- `POST /api/decks/:id/fill-collection` (`{ collectionId, sourceCollectionIds?,
  dryRun? }`) moves what a deck needs (main + extra + side per card, copies
  already in the target counted) into a collection, taking from the sources in
  the given order, "ohne Sammlung" first by default. The dialog is reached from
  a collection's "…" menu on `/inventory` and from a deck's menu on `/decks`.
- The deck builder's card source has a "Quelle" select. It sends
  `collectionId` plus `scoped=1` to `GET /api/inventory/search`, which then
  counts only that collection's copies (without `scoped`, a `collectionId` only
  decides which cards qualify, as on the inventory page).

### Kartenart filter

The catalog (`GET /api/catalog/cards`), the inventory (`GET /api/inventory`,
`GET /api/inventory/search`) and the deck builder's card source take
`kind=` (comma list or repeated): `normal`, `effect`, `ritual`, `fusion`,
`synchro`, `xyz`, `link`, `pendulum`, `token`, `spell`, `trap`. A card's kind
is its frame (`catalog_card.frame_type`, with the type-line keywords of
`shared/card-frame.ts` as the fallback, in SQL in
`server/utils/card-kind-sql.ts`), so "Effekt" also covers Flip, Tuner, Spirit,
Toon, Union and Gemini monsters; Pendulum is a second kind next to the frame.
The exact `type=` filter stays as the finer one and combines with it (AND).

### Inventory sorting and "Mehr Filter"

`GET /api/inventory` ("Liste", one row per entry) and `GET /api/inventory/search`
("Galerie", one tile per card) take the same parameters, and `/inventory` has
them in its URL. The clauses are in `inventoryFilterClauses`
(`server/utils/inventory-search.ts`), the names in `shared/inventory.ts`.

| Parameter | Meaning |
| --- | --- |
| `sort=-price`, `price`, `-value`, `value` | Price of one copy, or price × quantity; `-` is high to low. Without a price always last. |
| `sort=quantity`, `quantity-asc`, `set-code` | Quantity high to low, low to high; set code A-Z, unknown ones last. |
| `rarity=ur,__unknown__` | Rarity keys, and the copies without one. |
| `copies=duplicates`, `singletons` | More than 3 copies, or exactly 1, **of the card**: all its printings and collections count, whatever the other filters leave. |
| `notes=1`, `inNotes=1` | Only entries with a note; `q` also searches the notes (upper and lower case count for umlauts: SQLite's `LIKE` folds ASCII only, as in ADR 0015). |
| `noPrice=1`, `priceMin=1.5`, `priceMax=20` | Entries without a price, or with one in this range (euros, both ends included). |

- Price sorts and filters use `stackCentsSql()`, the price `GET /api/inventory`
  shows ("ab 0,78 €" counts as 0.78). While prices are off, the server ignores
  them, since an order would tell what the prices are
  ([ADR 0043](adr/0043-cardmarket-prices.md)).
- In the gallery a card's copies can differ: high to low goes by the dearest
  copy, low to high by the cheapest, the total value adds up all of them.
- "Zauber-/Fallenart" (`CardPropertyFilter`) is part of `race=`, where YGOPRODeck
  keeps it; `CardFacetFilters` with `monster-races` leaves it out of "Monsterart".
- The catalog has the same popover (`CardMoreFilters`) with `rarity=` (a printing
  in that rarity, in the chosen set if there is one) and "Zauber-/Fallenart".

## Decks

Decks live under `/decks`: the list page searches by deck name *or* by a card
contained in the deck, and the editor at `/decks/<id>` manages the Main, Extra,
and Side Deck of a single deck. Cards are added from the card source panel,
which searches the user's inventory by default (all collections, or one chosen
in "Quelle", see above) and, with "Auch Katalogkarten
anzeigen", the whole catalog — so a deck can be planned with cards that aren't
owned yet. Fusion/Synchro/XYZ/Link monsters can only go into the Extra or Side
Deck; every other card only into the Main or Side Deck.

A deck references **catalog** cards, not owned-card rows (see
[`docs/adr/0004-deck-data-model.md`](adr/0004-deck-data-model.md)).
Availability is therefore derived on every read:

- `owned` is the sum of `owned_card.quantity` for that catalog card across all
  collections.
- `usedInDeck` counts the copies used across *all* sections of that deck.
- A deck is physical or virtual
  ([`docs/adr/0036-physical-and-virtual-decks.md`](adr/0036-physical-and-virtual-decks.md)).
  A physical deck holds its copies: `heldElsewhere` sums the card's copies in
  the user's *other* physical decks, `heldBy` names them, and
  `free = max(0, owned - heldElsewhere)`. Each row shows "n im Besitz · m frei"
  and the copies it needs: red when `owned < usedInDeck`, amber when the owned
  copies are enough but the free ones are not. The deck list shows "n fehlen im
  Besitz" and "n in anderen Decks". Nothing is allocated: overlapping physical
  decks all turn amber.
- A virtual deck holds no copies and shows no owned or free counts.

Deck sizes (40–60 main, 15 extra, 15 side) and the 3-copies-per-card rule are
returned as `warnings` rather than enforced. They are only the fallback hints
for a deck without a rule format — once a format is assigned, its rules govern
the limits (see [Formate](#formate)). Only structurally invalid writes (unknown
card, unknown section, negative quantity, more than 99 copies in a single row,
card in a forbidden section) are rejected.

### Test hand

"Testhand" in the deck header (`DecksDeckTestHand`, #195) draws opening hands. It runs only in
the browser: `app/utils/test-hand.ts` expands the Main Deck rows into copies, shuffles them
(Fisher–Yates on `crypto.getRandomValues`) and deals 5 or 6 cards. The rows are the ones the
editor shows, so queued writes count. Every open deals a new hand; nothing is stored.

### Import and export

"Deck importieren" on the deck list creates a deck from a pasted list or a `.ydk`
file; the deck editor and the shared deck view have an "Exportieren" menu. Both use
the four formats players exchange decks in (`shared/decklist.ts`, the reader is
`server/utils/decklist-parse.ts`):

| Format | Shape |
|--------|-------|
| `ydke://` | `ydke://<main>!<extra>!<side>!`, each part base64 (standard or URL-safe) of uint32 LE passcodes, one per copy |
| YGO Omega deck code | base64 of a raw-deflated payload: `uint8` Main + Extra count, `uint8` Side count, then the uint32 LE passcodes (Main and Extra mixed, then Side); current exports append the deck's cover card (import and export carry it as the deck's cover, ADR 0012) |
| YDK | `#created by …`, `#main`, `#extra`, `!side`, one passcode per line and copy (7-digit passcodes lose their leading zero) |
| Text recipe | Omega's "Recipe": `Monster` / `Spell` / `Trap` / `Extra` / `Side` headers (English or German, also `Main Deck:` style) and `3 Name` lines; headerless lists work too |

The import review (`POST /api/decks/import/preview`, read-only) matches every entry like
quick capture does; unresolved lines must be matched or removed, and each resolved card
goes to the section its type allows, because an Omega code doesn't separate Main from
Extra. Omega exports some cards under ids of its own, a little above the passcode (an
artwork, or an errata version at +20); an unknown passcode suggests the nearest card up
to 25 below it (`near_passcode`, never picked automatically). The deck is then created by
`POST /api/decks`. Deck sizes outside the usual limits
only warn. The export needs a passcode per card (`catalog_card.id`); a copy without one is
left out of the passcode formats and a toast says so. The text recipe uses the English names.

## Formate

Rule formats decide which cards and how many copies a deck may play. They live
under `/formats` and are split into two groups:

- **Offizielle Formate** — built-in, globally available, and read-only:
  `TCG Advanced`, `OCG`, `Master Duel` ([ADR 0037](adr/0037-master-duel-format.md)), `GOAT Format`, `Edison` ([ADR 0030](adr/0030-edison-format.md)), `Classic Plus` ([ADR 0022](adr/0022-classic-plus-format.md)), and `Ohne Banliste`. They are upserted
  on every server start (`seedBuiltinFormats`, see `server/plugins/migrate.ts`),
  so improved rules ship with a deploy instead of a data migration. Anybody can
  clone a built-in ("Klonen") to get an editable copy.
- **Meine Formate** — the user's own formats, created in the editor at
  `/formats/new` and editable, duplicable, and deletable. Deleting a format
  keeps every deck that used it and only resets that deck's format to "none".

A format is a list of typed rules (max 50) stored as JSON and evaluated in code
(`shared/rule-formats.ts`, see
[`docs/adr/0005-rule-format-model.md`](adr/0005-rule-format-model.md)):

| Rule | Meaning |
|------|---------|
| `deck_size` | min/max cards in the Main, Extra, or Side Deck |
| `copies` | default copies per card (1–10, normally 3) |
| `card_status` | specific cards are forbidden / limited / semi-limited |
| `banlist` | the official TCG, OCG, Master Duel, GOAT, or Edison banlist, or Classic Plus's own |
| `filter` | restrict all cards matching (or *not* matching) a card filter to 0–3 copies |

A card filter can combine types, frame types, attributes, races, archetypes,
sets, card ids, level/ATK/DEF ranges, a name substring, an effect flag, and a
release cut-off. All provided fields are ANDed, the values inside one field are
ORed, and an empty filter matches every card.

"Liste einfügen" beside the card search of a `card_status` rule takes a pasted
list, one card per line (`app/components/formats/CardListModal.vue`). It is
matched by quick entry's `POST /api/inventory/entry/suggest`, 50 lines per
request. A line that names exactly one card by name (German or English), set
code or passcode goes straight into the rule; similar names, a set code beside
another card's name and lines without a match stay in the dialog until a card
is picked or they are skipped. Quantities are ignored, cards already in the
rule are left out, and a rule holds at most 200 cards (`MAX_FILTER_ENTRIES`).

### Validation semantics

- Copies are counted across **main + extra + side**. The effective limit per
  card is the **lowest** of: the `copies` rule (default 3), an explicit
  `card_status`, the selected banlist, and every applicable `filter` rule.
- `hasEffect` is true for Spell, Trap, and Skill cards (they are nothing but
  effect text) and for every monster whose card type does not contain
  "Normal" — so "Normal Monster", "Normal Tuner Monster", and "Pendulum Normal
  Monster" count as *without* effect.
- `releasedBefore`/`releasedAfter` compare **strictly** (the boundary date
  itself does not match) against the TCG date by default, or the OCG date with
  `region: 'ocg'`. A card **without** a date for that region never matches, so
  a GOAT-style "only cards up to June 2005" rule
  (`not_matching releasedBefore 2005-07-01 → 0 copies`) also disallows cards
  with an unknown release date — the conservative choice.
- Legality is **never stored**. It is recomputed on every deck read and on
  every write response, so a card change, a format edit, or a catalog refresh
  takes effect immediately. A deck without a format is neither legal nor
  illegal (`validation: null`).

In the deck editor a format is picked in the header; the "Regelprüfung" panel
then shows `Legal` / `Nicht legal – n Probleme` with the issue list, and every
affected row is badged (`Verboten`, `Limitiert (1)`, `Semi-limitiert (2)`). The
deck list shows the format name plus a legality badge and can filter by format
and legality. The format editor can check any of the user's decks against the
*unsaved* rules before saving them.

## KI-Deckbau

Deck building with AI help happens in the [Assistent](#assistent) chat:
open it from the navigation and name the deck. The assistant reads your decks
and formats through its tools. See
[`docs/adr/0011-deck-assistance-in-chat.md`](adr/0011-deck-assistance-in-chat.md)
and [`docs/adr/0021-no-deck-link-in-assistant-conversations.md`](adr/0021-no-deck-link-in-assistant-conversations.md).

## Assistent

`/assistant` is a persisted, multi-turn chat with tools over the user's own
catalog, inventory, and decks — it replaced the Foto and Sprache modes of
[Schnellerfassung](#schnellerfassung) and is also the app's deck assistant.
Every conversation is saved and listed beside the thread (titled from its first
message), by age, with deletion in each row's ⋯ menu. "Neuer Chat" opens the
start page (`/assistant?new=1`), which creates a conversation only with its
first message; plain `/assistant` goes on to the newest conversation.

For deck building the assistant prefers the user's inventory — `search_inventory`
reports each owned card's type/stats, whether it's an Extra Deck card, and
its copy limit in a format (format-forbidden cards are left out) — and checks
proposals with `validate_deck` first. A proposed deck or deck change shows,
before `Übernehmen`, the rule engine's legality verdict (see
[Formate](#formate)), the Main/Extra/Side counts, and a separate list of
cards the user doesn't own (enough of).

The assistant can look things up (search the catalog, read a card's full
text and printings, search the inventory, list collections/decks/formats,
read and validate a deck) and, for anything that would change data — adding
cards to the inventory, creating a deck, changing a deck's cards or its
format — it only
ever proposes a **pending action**, shown as a card that lists its changes
(the first five, the rest on demand) with `Übernehmen` / `Verwerfen` buttons;
nothing is written until the user confirms it. If it no longer fits the data
by then, nothing changes and the card says `Veraltet`. A message can include up to 6 photos (resized client-side before upload) that
the model identifies against the catalog. Voice dictation is currently not
offered (it was removed again because it didn't work reliably). The
assistant answers in the interface language (German or English, see
[`docs/adr/0014-ui-internationalisation.md`](adr/0014-ui-internationalisation.md))
and names cards in the card language: with German card names it uses the
official German name (and the English one in parentheses where it helps),
otherwise the English name; it finds cards by either
([`docs/adr/0015-german-card-data.md`](adr/0015-german-card-data.md)).

This works with any OpenAI-compatible Chat Completions endpoint that
supports streaming and tool calls — e.g. OpenAI, OpenRouter, Ollama,
LM Studio, or OpenCode Zen; see [`.env.example`](../.env.example) for
`NUXT_ASSISTANT_BASE_URL` / `NUXT_ASSISTANT_API_KEY` (or `OPENAI_API_KEY`).
Without a configured provider, `/api/assistant/status` reports the assistant
as disabled and the UI shows an "Assistent nicht verfügbar" notice. An optional
`NUXT_ASSISTANT_VISION_MODEL` lets a deployment use a different model
specifically for turns that include an image; see [`.env.example`](../.env.example).
Providers that require OpenCode Go's session header get it automatically —
every request sends
`x-opencode-session` and a `User-Agent` identifying this app, no
configuration needed. Every turn uses one model, by default
`deepseek-v4.1-flash` on OpenCode Go, which reads photos (no separate vision
model needed) and takes `low`, `high` or `max` as
`NUXT_ASSISTANT_REASONING_EFFORT`.
The engine runs on the Vercel AI SDK (`ai` with
`@ai-sdk/openai-compatible`): `streamText` drives the tool loop, each message
is stored as AI SDK `UIMessage` parts (conversations of the former engine are
converted when read), and `POST /api/assistant/chat/:id/stream` streams a turn
with the SDK's UI message protocol. Guards against looping tool calls switch
tools off after two identical failures and stop after three; a tool call
written as text gets one corrective retry. The thread UI uses the SDK's chat
client (`@ai-sdk/vue`) with Nuxt UI's chat components; see
[`docs/adr/0020-assistant-on-the-ai-sdk.md`](adr/0020-assistant-on-the-ai-sdk.md).
Conversations are named by a small title model after the first exchange
(`NUXT_ASSISTANT_TITLE_MODEL`, default `glm-5.3-flash`, `off` to keep the
first message as the title).
The chat's operational limits (tool-calling rounds per turn,
tool result size, history window, model call timeout) are configurable via
`NUXT_ASSISTANT_LIMITS_*`; see [`.env.example`](../.env.example) and
`server/utils/assistant-limits.ts`.

Every model call's tokens and cost are recorded in `assistant_usage`. With
`NUXT_ASSISTANT_LIMITS_BUDGET_5H`, `_WEEK` or `_MONTH` set, each user has a
budget for the last 5 hours, 7 days or 30 days: the composer shows how much of
it is used (`GET /api/assistant/usage`, shares only), and once a window is used
up a new turn is refused (429 `budget_exhausted`) and the composer stays locked
until enough of the oldest usage has dropped out. Without a budget there is no
meter and no limit. The fake provider reports fixed token counts, and
`teure antwort` uses up the 5-hour budget of `pnpm dev:agent` and the E2E
server in one turn. See
[`docs/adr/0039-assistant-usage-budget.md`](adr/0039-assistant-usage-budget.md).

See also [`docs/adr/0010-chat-assistant-with-tools.md`](adr/0010-chat-assistant-with-tools.md),
[`docs/adr/0011-deck-assistance-in-chat.md`](adr/0011-deck-assistance-in-chat.md),
[`docs/adr/0021-no-deck-link-in-assistant-conversations.md`](adr/0021-no-deck-link-in-assistant-conversations.md),
and [`docs/adr/0009-openai-compatible-assistant-provider.md`](adr/0009-openai-compatible-assistant-provider.md).

## Teilen & Profile

Every user has a public profile at `/players/<Nutzername>`, editable under `/profile` (display
name, username/handle, bio). Decks, single collections, and the whole inventory ("Alle Karten")
can each be shared independently by setting a visibility — `Privat`, `Nur über Link`, or
`Öffentlich` — plus, orthogonally, granting access to specific players by username through the
same "Teilen" modal. A link-shared or public resource is reachable at its `/players/<Nutzername>/...`
URL (with `?token=` for link sharing); an unknown, private, or revoked resource always renders the
same "Nicht gefunden oder nicht freigegeben." card, so nothing about its existence leaks through
the UI.

Shared views are strictly read-only and never disclose ownership data: a shared deck shows card
names and quantities, its format, and its legality, but not `owned`/`usedInDeck`/shortfall; a
shared collection or the shared inventory lists cards aggregated per catalog card, searchable and
paginated, without notes. See
[`docs/adr/0007-sharing-and-profile-model.md`](adr/0007-sharing-and-profile-model.md).

## Wunschliste

`/wishlist` is a personal "cards I'm looking for" list, added from the catalog with a
"Zur Wunschliste" toggle on each card, or from the deck editor (#178): the same toggle in each
row's "…" menu and the card overlay, wishing for the deck's shortfall, and "n fehlende auf die
Wunschliste" in the deck's toolbar for every missing card at once (#241, `POST
/api/wishlist/missing`). New entries get the note `Benötigt für <Deck>`; a card already on the list
keeps its note, and its quantity only goes up to the missing count, never down. "Cardmarket-Wants
kopieren" on `/wishlist` copies every entry the search finds, over all pages, as text for
Cardmarket's wants lists: one `<quantity> <English name>` per line (`cardmarketWantsText` in
`shared/cardmarket.ts`; a wants list there holds at most 150 entries, and a longer copy says so).
Each entry has a quantity and an optional note (e.g. "1st
Edition bitte"). A profile setting ("Wunschliste öffentlich zeigen") publishes the list — with its
notes, but never the owned-copy counts that are private inventory information — on the public
profile page for other players to see. Each row of your own wishlist (`/wishlist`), each row and
tile of the inventory and its detail panel link to the card's Cardmarket page in a new tab
(#185, `CardMarketLink`), in the interface language, built from the English card name in `shared/cardmarket.ts` with
a slug rule derived from Cardmarket's own URLs; the cards Cardmarket names differently (about 0.3%
of TCG and 17% of OCG-only cards) land on its not-found page. The link goes to the card, never to
a printing: Cardmarket's per-printing URLs can't be derived from set code and rarity. Bought cards
go into the inventory from the row's "Zum Inventar" (#196): the inventory's add dialog starts at
the wished copies and, unless "Von der Wunschliste abziehen" is unticked, takes the added ones off
the wish (a met wish leaves the list). Trading against a wishlist is
explicitly out of scope for this phase; see
[`docs/adr/0007-sharing-and-profile-model.md`](adr/0007-sharing-and-profile-model.md).

## Turniere

Tournaments live under `/tournaments`. A tournament has one organizer, who creates
it, picks a rule format (or none) and a pairing system (`Schweizer System` or
`Jeder gegen jeden`), and adds participants either as linked app users (by
exact e-mail match) or as free-text guests. Registering a deck for a
participant copies its decklist and legality verdict into a snapshot
(`deck_snapshot`) — later edits to the deck, the format, or the catalog never
change what a tournament recorded, unlike deck legality elsewhere in the app
(see [Formate](#formate)), which is always recomputed live.

Starting a tournament freezes the seed order and creates the first round's
pairings; each round is played, results are entered with the `2:0` / `2:1` /
`1:2` / `0:2` shortcuts or as game counts, and the round is completed once
every match has a result. A match always has a winner: draws (and equal game
counts) are rejected with `draws_not_allowed`. Finishing the tournament makes
it read-only and moves it into the "Abgeschlossen" history list. See
[`docs/adr/0008-tournament-model.md`](adr/0008-tournament-model.md) and, for
everything below, [`docs/adr/0031-tournament-league-scoring.md`](adr/0031-tournament-league-scoring.md).

Standings are computed from the match history on every read, never stored,
under two per-tournament settings chosen at creation (and editable during
registration only):

- **Wertung** (`scoring`): `games` (default) gives 3 points for a win without
  dropping a game, 2 for a win that dropped one, 1 for a loss that won a game,
  0 otherwise, so a 2:0 ranks above a 2:1. `match` is the classic 3/0 and is
  what tournaments from before ADR 0031 were backfilled with.
- **Spielfrei** (`byeScoring`): `none` (default) gives a bye no points, no
  match played and no games ("spielfrei"); `win` scores it as a 2:0 win
  (backfilled for existing tournaments).

Swiss shows `Punkte`, `S-N`, `OMW%`, `GW%`, `OGW%`. A round robin is a league
table (`Pl.`, `Name`, `Sp.`, `S`, `N`, `Spiele`, `Diff.`, `Pkt.`) with rounds
called "Spieltag n", ordered by points, game difference, head-to-head (only
between exactly two), games won, seed; a "Kreuztabelle" view shows every
result. Round-robin pairings follow the fixed circle schedule and cannot be
swapped.

"Aussteigen lassen" (drop) keeps a player's past results. "Aus der Wertung
nehmen" (withdraw, while the tournament runs, reversible) removes *every*
match with that player from everybody's standings, voids their pending
matches (no result needed; the opponent is "spielfrei" without points) and
lists them last.

## Design system ("Duel Arena")

The UI follows a dark-first design system, "Duel Arena · Midnight Arcane": an
indigo-black canvas, arcane violet for actions, Millennium gold for meaning
(focus, the active place, highlights), and card-frame colors as small
stripes and dots next to the written card type. See
[`docs/adr/0016-visual-design-system.md`](adr/0016-visual-design-system.md).

- **Color mode.** Dark by default, with a light mode. The toggle sits in the
  sidebar and in the login and public headers; the choice is stored in the
  `ygo-color-mode` cookie, so the server renders the right theme (no flash)
  and `theme-color` follows it.
- **Tokens only.** Components use Nuxt UI's semantic utilities
  (`text-muted`, `bg-elevated`, `border-default`, `text-error`, …) and the
  building blocks in `app/assets/css/main.css` (`panel`, `arena-canvas`,
  `arena-surface`, `gold-hairline`, `btn-summon`, `frame-stripe`/`frame-dot`,
  `card-back`, `foil`, `lp-counter`, `deck-fan`, `deck-meter`). Raw palette
  classes (`text-gray-500`, `bg-white`, `bg-brand-600`, arbitrary hex
  colors) fail `tests/nuxt/no-raw-palette.test.ts`.
- **Fonts.** Inter (UI), Cinzel (page titles, wordmark) and Oxanium (counters,
  scores), all SIL OFL, bundled from `@fontsource-variable/*` — no font CDN
  at build or run time, and web fonts are not precached by the service
  worker.
- **The assistant is quiet.** Its thread is one column of plain text: the
  user's question in a bubble, tool calls and reasoning as muted lines with a
  small icon, no frames or avatars. Only two things are a surface, the
  composer and an action card, and both have the same one (`bg-default`,
  `ring-default`, `rounded-xl`, `shadow-panel`). A card's state is its badge,
  never a colored frame, glow or stripe, and its one primary button is
  "Übernehmen". Nuxt UI's chat parts are themed in `app/app.config.ts`.
- **Accessibility.** WCAG AA contrast in both modes (checked by
  `e2e/a11y-axe.spec.ts`), a visible focus ring (violet in light, gold in
  dark), the 44px touch targets below `lg` (`tap-target` for buttons,
  `tap-area` for a line of text that opens something), decorative motion only without
  `prefers-reduced-motion`, and a `forced-colors` fallback.

### Controls

The same control looks and behaves the same on every page (#199):

- **Row actions.** Icon-only ghost buttons of one size, each with a tooltip
  (`CardMarketLink` is one). At most two are visible, the rest go in a ⋮ menu.
- **Remove.** Removing something from a list is `LayoutRemoveButton`: a red
  ghost trash icon with a tooltip and a specific `label` ("… entfernen"). "×"
  only closes a dialog, clears a field, or drops a chip or thumbnail from an
  input.
- **Toolbars.** Settings left, actions right, the ⋯ menu last, at most one
  primary button.
- **Surfaces.** No bordered box inside a panel; hairlines separate list items.
- **Feedback.** Changes that save on their own show `LayoutSaveStatus` near the
  page's heading or count, never a toast per change. Toasts are for effects
  out of view (moved, merged, added to another page) or with an undo.
- **Numbers.** Quantities use `CardQuantityStepper`. Other number fields are
  `type="text"` with `inputmode="numeric"`, so no browser arrows show.
- **Wording.** Copies without a collection are "Ohne Sammlung" / "No
  collection" (`inventory.noCollection`), everywhere.

## Quality Checks

```bash
pnpm lint
pnpm typecheck
```

## Tests

Unit/component tests (Vitest, `tests/nuxt/`):

```bash
pnpm test
```

Page tests that mount on a query route must stub `~/utils/session` (the global auth middleware
otherwise sends them to `/login`) and mount with `mountAtRoute` from `tests/nuxt/fixtures/route.ts`,
which fails when the page did not stay on its route.

End-to-end tests (Playwright, Chromium, `e2e/`) build the app and start it against a separate test database in `e2e-data/`:

```bash
pnpm test:e2e
```

The Playwright `webServer` boots with `NUXT_E2E_SEED_CATALOG=1`, which makes `server/plugins/migrate.ts`
upsert a small, deterministic set of ~14 real cards (`server/db/fixtures/catalog-fixture.ts`) after
migrations — this never happens outside of E2E runs. Specs can register a user (see
`e2e/helpers/auth.ts`) and search/filter the catalog (e.g. `/catalog`) against known cards instead of
depending on a full `catalog:sync` import. Set `E2E_PORT` to run the E2E server on a port other than the
default `3300` (useful when running `pnpm test:e2e` alongside `pnpm dev`). After a full page load, call
`waitForHydration(page)` (`e2e/helpers/auth.ts`) before typing or clicking; don't use `networkidle`
(lint rejects it).

## Production

```bash
pnpm build
pnpm preview
```

### Docker

`compose.yaml` runs the published image, `ghcr.io/dinooo13/ygo-alpha`, for amd64 (generic x86-64, no AVX needed) and arm64. You need Docker Compose 2.24 or newer (`docker compose version`), and only two files: `compose.yaml` and your `.env`. CI builds the image natively on both architectures, runs it the way a self-hoster would (`scripts/docker-smoke.sh`), and publishes exactly the image it tested (`.github/workflows/docker.yml`, `scripts/docker-publish.sh`). The tags:

| Tag | What it is |
| --- | --- |
| `latest` | The newest build of `main`. |
| `sha-1a2b3c4` | The build of that commit (the first 7 characters of its SHA), to pin a version or go back to one. |
| `1.2.3` | A release, for a version tag `v1.2.3`. |

**The URL rule:** set `NUXT_PUBLIC_BETTER_AUTH_URL` to exactly the URL people open in the browser, with scheme, host and port, for example `http://192.168.1.10:8080` or `https://ygo.example.com`. Better Auth refuses sign-in and sign-up from any other origin with HTTP 403. The default, `http://localhost:<YGO_ALPHA_PORT>`, only works in a browser on the Docker host itself. If people reach the app under more than one address, put the others in `BETTER_AUTH_TRUSTED_ORIGINS` in `.env` (comma-separated, no spaces, no trailing slash, e.g. `http://192.168.1.10:8080,https://ygo.example.com`). With an `https://` URL the login cookie is marked Secure, so the browser only sends it over HTTPS (behind a reverse proxy). Over plain HTTP on a LAN address, the app works, but browsers turn off what needs a secure context: offline use and installing the app (the service worker), and copying links to the clipboard. For those, put it behind HTTPS (a reverse proxy) or open it as `localhost`.

Start it in a folder of its own (a checkout works too, it already has `compose.yaml`):

```bash
mkdir -p ygo-alpha/data && cd ygo-alpha && sudo chown 1001:1001 data
curl -fsSLO https://raw.githubusercontent.com/dinooo13/ygo-alpha/main/compose.yaml
cat > .env <<EOF
NUXT_BETTER_AUTH_SECRET=$(openssl rand -base64 32)
NUXT_PUBLIC_BETTER_AUTH_URL=http://localhost:3000
NUXT_INVITE_CODE=pick-a-code-for-your-playgroup
NUXT_ADMIN_TOKEN=$(openssl rand -hex 32)
EOF
docker compose up -d
```

Once the app is up, load the catalog with `docker compose exec app sync-catalog` (see "Card catalog" below). These settings in `.env` change how the container is run:

| Setting | Default | Meaning |
| --- | --- | --- |
| `NUXT_BETTER_AUTH_SECRET` | none, required | Signs the login sessions. Without it, `docker compose` stops with "Set NUXT_BETTER_AUTH_SECRET in .env". |
| `NUXT_PUBLIC_BETTER_AUTH_URL` | `http://localhost:<YGO_ALPHA_PORT>` | The URL people open (see the URL rule above). |
| `YGO_ALPHA_PORT` | `3000` | The port on the host. |
| `YGO_ALPHA_DATA_DIR` | `./data` | The host folder for the database (`app.db`), the card artworks and the drawn German images. Start it with `./` or `/`: anything else is read as the name of a Docker volume, and `compose.yaml` declares none. |
| `YGO_ALPHA_USER` | the image's `nuxt` user (`1001:1001`) | The `uid:gid` the app runs as. |
| `YGO_ALPHA_IMAGE` | `ghcr.io/dinooo13/ygo-alpha:latest` | The image to run, for example `ghcr.io/dinooo13/ygo-alpha:sha-1a2b3c4` to stay on one build. A build from source ignores it. |

`.env` is used twice: Compose reads the settings above from it, and the whole file is also handed to the container, so the app's own settings (`NUXT_INVITE_CODE`, `NUXT_ADMIN_TOKEN`, `NUXT_ASSISTANT_*`, see [`.env.example`](../.env.example)) go there too. Inside the container the app always listens on port 3000 and keeps its database in `/app/data`: `compose.yaml` sets `NODE_ENV`, `NITRO_PORT` and `NUXT_DB_FILE_PATH` itself, and the same names in `.env` don't change them (a `PORT` or `NUXT_DB_FILE_PATH` meant for `pnpm dev` has no effect).

**Card catalog:** two ways to keep it up to date, both with the German card data:

- **Every day on its own:** set `NUXT_CATALOG_SYNC_TIME=04:00` in `.env` and run `docker compose up -d` again. The time is in the container's time zone, which is UTC unless you set `TZ`, for example `TZ=Europe/Vienna`. The log (`docker compose logs app`) names the time and zone at startup and has the result of each update. A failed update is tried again the next day; one that was missed while the container was off isn't caught up. An invalid time is reported in the log and leaves the automatic update off. If you already have a task that calls the admin endpoint, remove it when you turn this on.
- **By hand:** `docker compose exec app sync-catalog` (add `-T` in a scheduled task, which has no terminal). It needs no admin token, waits for the update, prints how many cards were synced and exits with an error code if something failed, also when only the German card data did. With `docker run`, it is `docker exec ygo-alpha sync-catalog`.

Only one update runs at a time. The empty file `app.db.sync-lock` in the data folder is used for that; leave it there, it never blocks anything by itself.

**Card prices:** off by default. With `NUXT_CARD_PRICES_TIME=05:00` in `.env` (time zone as above) the app downloads Cardmarket's public price files every day and shows prices in the inventory and on the dashboard ([ADR 0043](adr/0043-cardmarket-prices.md)). `docker compose exec app sync-prices` does it at once, for the first prices; load the catalog first. Removing the setting and running `docker compose up -d` hides all prices again. A failed or incomplete download keeps the old ones. Its lock file is `app.db.price-lock`.

**The data folder:** the app has to be able to write it. Docker creates a missing folder as root, which the app's user can't write, so create the folder before the first start and either give it to the image's user (`sudo chown 1001:1001 <folder>`) or set `YGO_ALPHA_USER` to the folder owner's `uid:gid`. The app creates `app.db` and applies the migrations when it starts. Card artworks are kept in `card-artwork/` in the same folder ([up to about 3 GB](#card-artwork)); they can be fetched again, so a backup doesn't need them. Keep the folder on a local disk: SQLite on a network share (NFS, SMB) can corrupt the database. For a backup, copy `app.db` while the container is stopped.

**Synology (DSM, Container Manager):** over SSH on the NAS (Control Panel → Terminal & SNMP → Enable SSH service), as your own user. Check `sudo docker compose version` first: Container Manager has shipped Compose versions older than 2.24, which can't read this `compose.yaml`; in that case use the `docker run` sketch below. The published image also runs on NAS CPUs without AVX, such as the Celeron J4125 in a DS720+, which can't build the image themselves (see "Building from source"). Replace `192.168.1.10` with the address of your NAS:

```bash
mkdir -p /volume1/docker/ygo-alpha/data && cd /volume1/docker/ygo-alpha
curl -fsSLO https://raw.githubusercontent.com/dinooo13/ygo-alpha/main/compose.yaml
cat > .env <<EOF
NUXT_BETTER_AUTH_SECRET=$(openssl rand -base64 32)
NUXT_PUBLIC_BETTER_AUTH_URL=http://192.168.1.10:8080
YGO_ALPHA_PORT=8080
YGO_ALPHA_DATA_DIR=/volume1/docker/ygo-alpha/data
YGO_ALPHA_USER=$(id -u):$(id -g)
NUXT_INVITE_CODE=pick-a-code-for-your-playgroup
NUXT_ADMIN_TOKEN=$(openssl rand -hex 32)
EOF
sudo docker compose up -d
```

`id -u` and `id -g` print your user's ids (often something like `1026` and `100`); `mkdir` made you the owner of `data`, so the app can write it without a `chown`. The app is then at `http://192.168.1.10:8080`.

**Updating:** pull the new image and restart with it (on Synology with `sudo`):

```bash
docker compose pull
docker compose up -d
```

The database stays in the data folder, and new migrations run on startup. To be able to go back, note which `sha-…` tag `latest` points at before you pull (the [package page](https://github.com/dinooo13/ygo-alpha/pkgs/container/ygo-alpha) lists the tags per version), or run a pinned `sha-…` tag in `YGO_ALPHA_IMAGE` and change it to update. To go back, set `YGO_ALPHA_IMAGE` to the tag you ran before and run `docker compose up -d`; a newer version may have migrated the database already, so copy `app.db` before updating if you want to be able to return. `compose.yaml` itself rarely changes; when it does, download it again (the `curl` line above). Old images pile up; `docker image prune` removes them.

**Building from source:** from a checkout, `compose.build.yaml` builds the image instead of pulling it (as `ygo-alpha:local`). Add it to `.env`, so every `docker compose` command uses it:

```bash
echo 'COMPOSE_FILE=compose.yaml:compose.build.yaml' >> .env
docker compose up --build -d
```

To update, `git pull` (or unpack the new source ZIP over the checkout, keeping `.env` and `data/`), then `docker compose up --build -d` again. The build compiles the app and the SQLite driver, so it needs a few GB of RAM and takes a while, noticeably longer on small or ARM NAS models. On x86-64 it also needs a CPU with AVX: without it, the build tools crash with `Illegal instruction` (for example on the Celeron J4125). Use the published image there.

**Upgrading from an older `compose.yaml`:** it used to fall back to a built-in secret when `NUXT_BETTER_AUTH_SECRET` wasn't set. That fallback is gone, so `docker compose` now stops until `.env` has a secret. Add one (`openssl rand -base64 32`); everyone is logged out once, accounts and data stay. It also used to build the image from the checkout; it now pulls the published one, and `compose.build.yaml` (above) keeps the build.

**Without Compose:** a sketch with `docker run`, with the secret and `NUXT_PUBLIC_BETTER_AUTH_URL=http://192.168.1.10:8080` in `.env`:

```bash
docker run -d --name ygo-alpha --restart unless-stopped \
  -p 8080:3000 -v /srv/ygo-alpha/data:/app/data --user 1001:1001 \
  --env-file .env ghcr.io/dinooo13/ygo-alpha:latest
```

Here nothing pins the container side: the app listens on `PORT` (default 3000) and keeps its database at `NUXT_DB_FILE_PATH` (default `/app/data/app.db`), so leave both out of that `.env` or keep them at those values. To update, `docker pull ghcr.io/dinooo13/ygo-alpha:latest`, then remove the container (`docker rm -f ygo-alpha`) and run the same `docker run` again. To build the image yourself instead, `docker build -t ygo-alpha .` in a checkout and run `ygo-alpha` in place of the GHCR name.

### Plesk (ygo-alpha.de)

Production runs on a Plesk host through its Node.js support (Passenger); see [ADR 0028](adr/0028-plesk-deployment.md) for the layout. Plesk settings: application root = the domain folder, document root = its `httpdocs`, startup file `server.cjs`, Node.js 24, production mode. The server's `.env` holds the settings (`NUXT_BETTER_AUTH_SECRET`, `NUXT_PUBLIC_BETTER_AUTH_URL`, `NUXT_INVITE_CODE`, `NUXT_ADMIN_TOKEN`, `NUXT_ASSISTANT_*`); deploys don't touch it or `data/`.

- **From GitHub:** Actions → Deploy → Run workflow (on `main`). The secrets live in the `production` environment.
- **From a checkout:** `DEPLOY_SSH=user@host DEPLOY_PATH=/example.com DEPLOY_URL=https://example.com scripts/deploy-plesk.sh`
- **Rollback:** Actions → Deploy → Run workflow with "Roll back", or `scripts/deploy-plesk.sh --rollback` from a checkout. It swaps `.output` and `.output.prev` (a second rollback rolls forward again); migrations stay applied. Database backups from before each deploy are in `data/backups/` (last 5).
- **The receive script:** the server side of a deploy is `deploy/plesk/receive.sh`, installed by hand as `$DEPLOY_PATH/deploy-receive.sh`, and the deploy key can run only that ([ADR 0033](adr/0033-deploy-key-forced-command.md)). A deploy stops before building when the installed copy differs from the repository's, so after changing it, install it again with an unrestricted key: `scp deploy/plesk/receive.sh user@host:/example.com/deploy-receive.sh && ssh user@host chmod 700 /example.com/deploy-receive.sh`.
- **Startup errors:** `tmp/startup.log` on the server.
- **Card artworks:** in `data/card-artwork/`. Deploys and the database backups leave them alone; they count towards the subscription's disk quota ([up to about 3 GB](#card-artwork)). The same goes for the [German list images](#german-list-images) in `data/card-images-de/` (about 400 MB).
- **Security headers:** the production build sends a hash-based Content Security Policy, HSTS and the usual hardening headers ([ADR 0029](adr/0029-security-headers.md)). A new external source (image host, script, embed) has to be added to `server/utils/security-headers.ts`.

On a public host, also set `NUXT_INVITE_CODE` (otherwise anyone can register) and, if you want to run the catalog syncs there, `NUXT_ADMIN_TOKEN` (for example `openssl rand -hex 32`); see [ADR 0027](adr/0027-invite-code-and-admin-token.md).

## Project Structure

```
app/                  # Nuxt App (Pages, Layouts, Components, Middleware)
server/
  api/                # Server routes, including the Better Auth handler
  db/                 # Drizzle schema, DB client, and migrations
  plugins/            # Nitro plugins, including automatic migrations
  utils/              # Server-side utilities, including Better Auth setup
  tasks/              # Nitro tasks, including the catalog:sync import job
tests/nuxt/           # Vitest unit/component tests
e2e/                  # Playwright end-to-end tests
docs/                 # Product roadmap, ADRs, and additional documentation
Dockerfile            # Multi-stage build for the production container
compose.yaml          # Docker Compose setup for self-hosting (the published image)
compose.build.yaml    # Compose override that builds the image from the checkout
```

## Outlook

A local copy of the English card images in the lists and the card detail is possible follow-up work; they are hotlinked from YGOPRODeck. Only the artworks for [drawn printings](#drawn-printings) and the [German list images](#german-list-images) come from our own server.
