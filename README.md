<p align="center">
  <img src="public/icon.svg" alt="" width="96" height="96">
</p>

<h1 align="center">YGO Alpha</h1>

<p align="center">
  <strong>Your binder, your decks and your locals in one place.</strong><br>
  A card collection, deck builder, format checker and tournament organizer for the Yu-Gi-Oh! trading card game.
</p>

<p align="center">
  <a href="#features">Features</a> ·
  <a href="#get-started">Get started</a> ·
  <a href="docs/DEVELOPMENT.md">Developer guide</a> ·
  <a href="docs/Roadmap.md">Roadmap</a>
</p>

> **Disclaimer:** YGO Alpha is an unofficial fan project and is not affiliated with or endorsed by Konami. Yu-Gi-Oh! is a trademark of Konami.

![The dashboard: what the inventory is worth, which decks are ready, the cards they still lack with prices, and the most valuable cards](docs/screenshots/dashboard.webp)

YGO Alpha answers the questions every player asks sooner or later: *Which cards do I own, which box are they
in, and what are they worth? Can I build this deck from my own cards? Is it legal in the format we play? And
who's winning tonight?*

You add your cards once, and the rest of the app builds on them. Decks know which cards you own. Formats check
every deck as you build it. The assistant plans with the cards in your binder, not with a netdeck you'd have to buy.
The dashboard sums it up: which decks are ready, which cards they still lack, and what your best cards are worth.

## Features

### Know what you own

![Inventory in gallery view, sorted by price: card art, printings, total copies, which collection holds them, and the value of everything](docs/screenshots/inventory.webp)

- **One inventory, split into collections the way you store your cards:** binders, boxes, a trade pile.
  Search all of them at once or one at a time. Move copies between them, or let a deck pull its cards into one.
- **Record the printing if you care:** set code, rarity and artwork, all optional.
- **See what it's worth.** Cardmarket's trend price for each printing with a set code, and the value of every
  collection. Only you see prices. (Self-hosting? They are [off until you turn them on](#get-started).)
- **Find anything.** Filter by card kind, attribute, level, set, rarity or price, list the cards you have more
  than three of, search card texts and your own notes, and sort by price or total value.
- **Keep a backup.** Export the whole inventory as a CSV file, edit it if you like, and import it again,
  here or in another installation. It shows what will change before anything is saved.
- **English and German.** Search finds a card by either name, and cards show the official German names and
  texts if you prefer them.

### See your printing, foil and all

<p align="center">
  <img src="docs/screenshots/card-detail.webp" alt="Card detail: Slifer the Sky Dragon drawn as a Starlight Rare with its set code, next to the owned copies, their price and the card text" width="70%">
</p>

Open a card in the inventory or the catalog, and a copy with a set code is drawn as the printing you own: with that
code, the artwork you picked and the look of its rarity, from a stamped gold name to Ghost, Starlight and Ultimate
Rare. The foil follows your mouse. With German as the card language, name, text and labels are in German; only the
set code stays the English one.

### Add a stack of cards in seconds

![Quick entry: a pasted list is matched by name and set code, with set code and rarity to pick, and every line is reviewed before saving](docs/screenshots/quick-entry.webp)

Paste or type a list, one card per line: `3x Dark Magician`, `Pot of Greed x2`, `Blue-Eyes White Dragon (SDK-001)`,
or the 8-digit passcode from the card. Quick entry matches each line to the catalog, shows how sure the match
is, catches typos, and saves nothing until you've checked the list. A set code also keeps the printing; when
the code comes in several rarities, quick entry asks which one you have. Deck lists work too, up to 50 different cards at a time.
To add a card from a photo, send the photo to the assistant.

### Every card, one search away

![The catalog searching for "dark magician", with card art, type, attribute, level and how many copies you own](docs/screenshots/catalog.webp)

The full card catalog, synced from YGOPRODeck, with filters for card kind, type, attribute, monster type,
level/rank, set and rarity. Cards you own show how many copies you
have, and any card goes to your inventory or your wishlist from there.

### Build decks from the cards you actually have

![The deck editor with the GOAT rule check, owned and free copies on every card, limited-card badges and the inventory panel](docs/screenshots/deck-editor.webp)

- **Main, Extra and Side Deck**, with a live count and a breakdown by card type.
- **Knows what's free, not just what you own.** A physical deck holds its cards, so you see when a copy already sits
  in another deck, and in which one. A virtual deck is for trying things out and holds nothing.
- **Add from your inventory**, or switch on the whole catalog to plan a deck you don't own yet.
- **Missing cards go to your wishlist in one step**, and the wishlist copies as text for a Cardmarket wants list.
- **Import and export** YDK files, `ydke://` links, YGO Omega codes and plain text lists.
- **Draw test hands**, going first or second, without leaving the editor.

### Formats and live legality checks

![The deck list: every deck with its format, whether it is legal, and how many cards are missing or in other decks](docs/screenshots/decks.webp)

Pick a format and the rule check shows at once whether the deck is legal. Forbidden, limited and
semi-limited cards are badged right in the list.

- **Built in:** TCG Advanced, OCG, Master Duel, GOAT Format, Edison, Classic Plus and No banlist.
- **Make your own house rules:** clone a format or start from scratch. Combine deck sizes, copy limits,
  an official banlist, specific banned or limited cards (paste a whole list at once), and filters such as
  *"only cards released before 2006"* or *"effect monsters limited to one copy"*.
- Legality is **never stored**. It is recomputed on every read, so a changed card, format or catalog shows up at once.

### An assistant that knows your binder

![The assistant proposes a legal 40-card GOAT deck from the user's inventory and waits for confirmation](docs/screenshots/assistant.webp)

Ask it things like *"Build me a GOAT deck around Dark Magician from my cards"* or *"Which Blue-Eyes cards
do I have?"*. The assistant searches your inventory, reads card texts and checks its deck against the rule
engine before it answers. It can also recognize cards in photos.

It **never changes anything on its own**. Adding cards and creating or editing decks show up as proposals with
the legality verdict and a list of cards you'd be missing. Nothing is saved until you choose **Apply**.
It works with any OpenAI-compatible model (OpenAI, OpenRouter, Ollama, LM Studio, OpenCode, …).

### Run your locals

![A running Swiss tournament: round 3 pairings with quick result buttons, and standings with points, OMW%, GW% and OGW%](docs/screenshots/tournament.webp)

- **Swiss, or a round-robin league** with a league table and a crosstable, for players with an account or for guests
  added by name.
- **Deck registration takes a snapshot**, so later edits don't change what was played.
- **One-click results** (`2:0`, `2:1`, `1:2`, `0:2`) and, in Swiss, **standings with official-style tiebreakers**
  (OMW%, GW%, OGW%).
- **Your scoring:** let a 2:0 count more than a 2:1, or play classic 3 points per win. You also choose whether
  sitting out a round gives points.

### Share with your playgroup

![A public player profile with shared decks, the inventory and the wishlist](docs/screenshots/profile.webp)

Every player gets a profile at `/players/<handle>`. You can share each deck, each collection and your whole
inventory on its own: private, link only, or public, plus access for specific players. Shared views are
read-only and leave out your prices and the notes on your cards, and a shared deck doesn't say which of its cards you
own. A public wishlist lets friends know what you're looking for; its notes aren't private.

### At the table, too

<p align="center">
  <img src="docs/screenshots/mobile-deck.webp" alt="Deck editor on a phone" width="30%">
  &nbsp;
  <img src="docs/screenshots/mobile-inventory.webp" alt="Inventory gallery on a phone" width="30%">
  &nbsp;
  <img src="docs/screenshots/mobile-decks.webp" alt="Deck list on a phone" width="30%">
</p>

YGO Alpha is an installable web app (PWA) with layouts for phones and tablets. It comes in dark and light
mode and in English and German.

## Get started

You need Node.js 22+ and pnpm (via [Corepack](https://nodejs.org/api/corepack.html)).

```bash
corepack enable
pnpm install
pnpm dev                     # http://localhost:3000
```

Register an account, then load the card catalog once. It is fetched from YGOPRODeck and takes a moment:

```bash
curl -X POST http://localhost:3000/_nitro/tasks/catalog:sync
```

**Self-hosting with Docker:** the image is published for amd64 and arm64 (`ghcr.io/dinooo13/ygo-alpha`), so all you
need is `compose.yaml` and a `.env`:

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

# once the app is up: load the catalog (and again whenever you want new cards)
docker compose exec app sync-catalog
```

To update the catalog every day on its own, add `NUXT_CATALOG_SYNC_TIME=04:00` to `.env` and run
`docker compose up -d` again. The time is UTC unless you also set `TZ`, for example `TZ=Europe/Vienna`.
`NUXT_CARD_PRICES_TIME=05:00` does the same for Cardmarket prices in the inventory and on the dashboard, which are off without it;
`docker compose exec app sync-prices` gets the first ones at once. On a public host, read
[ADR 0043](docs/adr/0043-cardmarket-prices.md) on Cardmarket's terms first.

Set `NUXT_PUBLIC_BETTER_AUTH_URL` to exactly the address people open, such as `http://192.168.1.10:8080`: from any
other address, login fails. `YGO_ALPHA_PORT`, `YGO_ALPHA_DATA_DIR` and `YGO_ALPHA_USER` in `.env` choose the host
port, the folder for the SQLite database and the user the app runs as. The [Docker guide](docs/DEVELOPMENT.md#docker)
explains them, with a Synology example, how to update, and how to build the image from source instead. With
`NUXT_INVITE_CODE` set, only people who know the code can register; without it, anyone can. Migrations run on startup. For the assistant, set an OpenAI-compatible endpoint,
key and model in `.env` (see [`.env.example`](.env.example)). Without them, only the assistant is turned off; the rest
of the app works. If you like, give each player a usage budget there, too.

The [**Developer guide**](docs/DEVELOPMENT.md) covers configuration, German card data, the rule engine in
detail, tests and the project structure.

## Built with

[Nuxt 4](https://nuxt.com) and [Nuxt UI](https://ui.nuxt.com), SQLite with [Drizzle](https://orm.drizzle.team),
[Better Auth](https://www.better-auth.com), and the [Vercel AI SDK](https://ai-sdk.dev) for the assistant.

## Documentation

- [Developer guide](docs/DEVELOPMENT.md): setup, configuration, feature internals, testing, deployment
- [Roadmap](docs/Roadmap.md): product vision and phases
- [Workflow](docs/WORKFLOW.md): branching, pull requests, CI gates
- [Architecture decisions](docs/adr/): the ADRs behind the data model, rule engine, assistant and design system

## Credits

- Card data and images: [YGOPRODeck](https://ygoprodeck.com/api-guide/).
- German card names and texts: [ygoresources.com](https://db.ygoresources.com/)
  ([card-history repo](https://github.com/db-ygoresources-com/yugioh-card-history)). The texts are Konami's.
- Card prices: [Cardmarket](https://www.cardmarket.com/en/YuGiOh), from its public price guide.
- Card frames for drawn printings: [yugioh-card](https://github.com/kooriookami/yugioh-card).
- Card names, texts and artwork are © Konami.
