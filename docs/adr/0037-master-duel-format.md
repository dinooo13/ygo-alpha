# 0037: Master Duel as a built-in format with a hand-refreshed banlist

## Status

Accepted.

## Context

Players asked for Yu-Gi-Oh! Master Duel, the video game, as a format (#184).
Its deck rules are the standard ones (Main 40–60, Extra and Side up to 15,
3 copies), but it has its own Forbidden & Limited list that differs from the
TCG and OCG lists. The catalog's `banlist_info` only carries YGOPRODeck's
`ban_tcg`, `ban_ocg` and `ban_goat`; YGOPRODeck's card API has no Master Duel
status. Konami announces the list in the game, not on a web page.

## Decision

Master Duel follows the Edison pattern ([ADR 0030](0030-edison-format.md)),
which follows Classic Plus ([ADR 0022](0022-classic-plus-format.md)).

- **A banlist source.** `master-duel` is a banlist source next to `tcg` and
  `ocg`. `server/utils/master-duel-banlist.json` lists the Forbidden, Limited
  and Semi-Limited card ids, and `loadCardDataForValidation` adds a card's
  status to its `banlistInfo` as `ban_master_duel`. It is one of Konami's
  lists, so the UI calls it "Offizielle Banliste (Master Duel)".
- **The list in force from 4 Dec 2026** (announced 2026-11-24): 112
  Forbidden, 80 Limited, 21 Semi-Limited (213 cards). It is YGOPRODeck's
  dated list,
  `https://ygoprodeck.com/api/banlist/getBanList.php?list=Master%20Duel&date=2026-11-24`
  (page: `https://ygoprodeck.com/banlist/?list=Master%20Duel&date=2026-11-24`),
  plus the six changes from 4 Dec 2026 (Vanquish Soul Jiaolong 2→3,
  Treasures of the Kings 2→3, Fallen of the White Dragon 3→1, Ketu Dracotail
  2→1, Obedience Schooled 0→1, Secreterion Dragon 3→0). All 213 statuses were
  cross-checked against Master Duel Meta's card API
  (`https://www.masterduelmeta.com/api/v1/cards?banStatus=...`) and its
  announcement
  (`https://www.masterduelmeta.com/articles/news/november-24-2026/master-duel-forbidden-list-update/`).
  Every id is a main catalog id; no passcode resolution was needed.
- **No fetch script.** The list is a static file, refreshed by hand. Nothing
  fetches it at runtime, and a catalog refresh doesn't touch it.
- **A built-in format.** `master-duel` has the standard deck sizes, 3 copies
  and the `master-duel` banlist. Its description names the list's date.

## Refreshing the list

1. Fetch YGOPRODeck's Master Duel list for the new date
   (`getBanList.php?list=Master%20Duel&date=<YYYY-MM-DD>`), group the cards by
   `status_text` into `forbidden`, `limited` and `semiLimited`, and sort the
   ids. Apply changes that YGOPRODeck doesn't have yet from the announcement,
   and cross-check against Master Duel Meta.
2. Replace `server/utils/master-duel-banlist.json`.
3. Update the date in the built-in's description (`server/utils/rule-formats.ts`)
   and in `formats.builtin.master-duel.description` (en and de).
4. Update the date, counts and changes in this ADR.
5. Update the counts in `tests/nuxt/master-duel-banlist.test.ts`.

## Consequences

- Master Duel changes its list about once a month, so the committed list goes
  stale until someone refreshes it. The description's date tells users which
  list they get.
- From 4 Dec 2026 Fallen of the White Dragon shares its copy limit with
  Fallen of Albaz (one copy of either). The engine counts copies per card id,
  so this shared limit is not modeled: each is checked on its own.
- There is no Master Duel card pool: cards that don't exist in the game are
  not excluded. The format description says so.
- A clone of Master Duel keeps following the committed list; its copy limits
  can be tightened with the format's own rules, not loosened.
