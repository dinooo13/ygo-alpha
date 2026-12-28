# 0038: Drawn printing cards in the card language

## Status

Accepted, implemented in three steps (#180): the assets, the type line and the
mapping; the artwork on our own site; the drawing in the card detail.

Extends [0001](0001-card-catalog-data-model.md): the catalog stores the
monster type line, and artwork gets a local copy, which 0001 deferred. Uses
the primary artwork of [0025](0025-primary-artwork-and-set-facet.md). The
Content Security Policy of [0029](0029-security-headers.md) stays as it is.

Decision 8 changed later: with the German card language, the standard image is
drawn as well. "No foil" in decision 9 is replaced by
[0045](0045-rarity-effects.md).

## Context

The inventory knows which printing somebody owns
([0034](0034-inventory-printings.md)), but every card still shows the same
English scan. Testers asked for the image of their printing (#176), and for
German cards (#180). No source has them: YGOPRODeck has one English scan per
artwork, not per printing, and none in German. The names, texts and data of a
card are in the catalog in both languages
([0015](0015-german-card-data.md)), so the card can be drawn from them.

What we checked before deciding:

- `yugioh-card` (MIT) draws a card on a canvas in the browser. Its English
  layout fits German text; its fonts have every character of the German and
  English names, and all but one card's text characters. It has no German
  labels and no German attribute icons.
- Its assets are 140 files and 88 MB. The part we need, at half size as WebP,
  is under 1.5 MB.
- A page with our production CSP draws cards without a violation, provided the
  drawing library's background worker is off.
- `images.ygoprodeck.com` sends no CORS header. A canvas that drew a
  hotlinked artwork can't be exported, so the drawn card could not be cached.
- "Synchro Monster" doesn't say whether the card prints
  "Dragon/Synchro/Effect" or "Dragon/Synchro". YGOPRODeck sends the printed
  line as `typeline`; we didn't store it.

## Decision

1. **Drawn in the browser, on demand.** Choosing a printing in the card detail,
   or opening it in German (decision 8), draws the card with `yugioh-card`
   2.0.0-beta.4, pinned exactly, without a fork, loaded only then. Nothing of
   it reaches the server, and there is no native canvas addon
   ([0035](0035-published-docker-image.md) keeps the image free of them).
2. **Our own assets, no CDN.** `pnpm assets:cards`
   (`scripts/build-card-assets.mjs`) builds `public/card-assets/v1/` from a
   pinned upstream commit: the frames, icons and fonts we use, half-size, WebP
   at quality 0.9. The output is committed, so neither a build nor a deploy
   needs the network. `manifest.json` lists every file with its source and
   checksums. The version is part of the path (`PRINTING_CARD_VERSION`),
   because on Plesk the web server serves these files with its own cache
   headers; a changed asset gets a new folder and can't be stale. The service
   worker doesn't precache them.
3. **German labels without a fork.** Cards are drawn in the library's English
   layout. In German, "Zauberkarte" and "Fallenkarte" replace the label and
   our own nine attribute icons replace the English ones: the English icon
   with FINSTERNIS, LICHT, ERDE, WASSER, FEUER, WIND, GÖTTLICH, ZAUBER or
   FALLE in place of its word. Card texts that don't fit their box, most of
   them German, are printed smaller; the library alone only condenses the last
   paragraph and let about 500 texts run over ATK/DEF.
4. **The drawn language is the card language** (`card_locale`, else the
   interface language; 0015), with the usual fallback to English for a card
   without German data.
5. **The type line is stored.** `catalog_card.type_line` (migration 0022, a
   nullable JSON list) holds YGOPRODeck's `typeline`, filled by the next
   catalog sync. The first word is the monster type, the others are card kinds;
   German uses the words Konami prints, through the i18n catalogues.
6. **Artwork from our own site.** A route for signed-in users serves the
   primary artwork from a folder next to the database and fetches a missing
   one once from YGOPRODeck, for known catalog ids only. A script copies
   all of them once, ahead of time; the operator runs it, and the route covers
   cards added later. `data/` survives deploys
   ([0028](0028-plesk-deployment.md)) and is the volume of the Docker image.
7. **Drawn cards are cached in the browser** (Cache API, a limited number).
   The key contains the card, language, set code and a hash of everything
   drawn, so a corrected text is drawn again; the cache name contains the
   version of decision 2.
8. **The user's own printing comes first, the standard image is the fallback.**
   The card detail starts with the printing it was opened from (an inventory
   row, a quick entry line), else with the owned one with the most copies. The
   standard image shows when the user owns no known printing and when they choose
   it. An inventory entry whose printing or artwork is edited stays the one shown.

   In the English card language, the standard image is the scan, and nothing is
   drawn for it. In German, it is the same card drawn without a set code, with
   the chosen artwork, also where no printing can be chosen (the deck editor,
   copies without a set code). Testers read an English standard image in a German
   app as a bug.

   The scan also shows for a card without German data, when drawing fails, and
   for cards we can't draw correctly: Skill Cards and Tokens (no frame or no
   stats), a monster without a type line, a card without artwork, a Link Monster
   whose arrows don't match its rating. We never guess a missing value. While a
   German card is drawn for the first time, and when that fails, the German list
   image of the artwork takes the place of the scan if the server has one
   ([0042](0042-german-list-images.md)).
9. **It doesn't pretend to be a scan.** No hologram, no copyright line, no
   foil (since [0045](0045-rarity-effects.md), the drawn card has the look of its
   rarity); the rarity is text next to the card. The UI has no note saying so:
   the owner found it distracting.

## Alternatives considered

- **A fork of the library with a German layout.** More to maintain for two
  labels and nine icons. A pull request upstream stays possible.
- **Drawing on the server.** It needs a native canvas addon on Plesk and in the
  Docker image, and CPU per card on small hosts.
- **Assets from a CDN or straight from GitHub.** The full-size files are 1 to
  2 MB per frame, and the CSP would have to allow another host.
- **Deriving the type line from the card type.** Wrong for Extra Deck monsters
  without an effect.

## Consequences

- **Rights.** The upstream repository is MIT-licensed, but its frames reproduce
  the design of the cards and the origin of its fonts is unclear. This
  repository is public, so committing the subset publishes them. This is
  accepted knowingly; `public/card-assets/NOTICE.md` names the source, the
  licence and the open question.
- Monsters can't be drawn until a catalog sync has run after the deploy. A
  monster that was retired ([0019](0019-retired-catalog-cards.md)) before that
  sync gets no type line and keeps the scan.
- A drawn card is as correct as the catalog. YGOPRODeck leaves a word out of a
  few type lines (Scapeghost lacks "Flip") and has a wrong Pendulum Scale for
  D/D/D Vice King Requiem. We don't keep a list of corrections.
- The set code is the one in the catalog, which is English, also on a German
  card (`LOB-EN001`, not `LOB-DE001`).
- With the German card language, opening a card loads the drawing library and its
  assets, unless the drawing is in the browser cache.
- All printings of a card show its primary artwork, also when the real one has
  another, unless the user picks one
  ([0041](0041-artwork-of-owned-copies.md)).
- The library is a beta and we rely on some of its internals. An upgrade is a
  deliberate change: new assets from the matching commit and a higher
  `PRINTING_CARD_VERSION`. `leafer`, the canvas library below it, is pinned to
  the version it uses, because we change two of its global settings.
- The assets add about 0.6 MB to the repository and to every deploy.
