# 0043: Cardmarket prices for owned printings

## Status

Accepted (#229, step 1). Prices for the inventory only; picking the exact
product by hand is step 2: [0044](0044-picked-cardmarket-product.md).

## Context

People want to know what a card and their collection are worth. In Europe that
means Cardmarket. Its API needs an approved account, but it publishes three
files for everyone, without a key:

| File (`https://downloads.s3.cardmarket.com/productCatalog/`) | What is in it (2026-12-28) |
| --- | --- |
| `productList/products_singles_3.json` | 88,482 single cards: product id, name, expansion id, date added |
| `productList/products_nonsingles_3.json` | 2,439 sealed products: name, expansion id |
| `priceGuide/price_guide_3.json` | the prices per product id, made anew every day |

They name neither the expansion, nor the set code, nor the rarity of a
product. We know exactly those three of a printing and no product id. So the
work is finding the products of a printing.

**Permission.** Cardmarket's article "The State of Cardmarket 2024" (Robert
Giel, 2024-03-25,
<https://www.cardmarket.com/en/Insight/Articles/the-state-of-cardmarket-2024>)
says about these files: "you can always access and download them on demand and
use them however you see fit. Do you want to fetch Cardmarket prices for your
own website or app? […] no approval or API access needed." Its newer general
terms ask for a prior written agreement before prices are shown on external
websites, in the section about the API, which we don't use. We go by the
article, name and link Cardmarket wherever a price is shown, and can switch the
prices off at once (below).

## Decision

### Where and what

1. **The inventory shows Cardmarket's trend price per card**, in the list and
   per stack in the card's detail panel, and what each collection and the
   inventory are worth, counting copies. Where several products fit, the price
   is the lowest: "ab 0,78 €". It counts with that in a sum, which then reads
   "ab …" too, and the sum says how many cards have no price. The date of the
   prices stands next to them.
2. **A wrong price is worse than a range, and a range better than nothing.**
   No set code, no price. A set code without a rarity: all products of that
   set code; if only one fits, its price is exact.
3. **Only the owner sees prices.** They are in the answers of `/api/inventory`
   and `/api/collections` and nowhere else, so no shared page or public
   profile can show them.

### Update and switch

4. **One download a day for everybody, in the way of
   [ADR 0040](0040-automatic-catalog-update.md):** `NUXT_CARD_PRICES_TIME=05:00`,
   off by default; `sync-prices` does it by hand; one at a time, by a lock on
   `app.db.price-lock`. The timer is now shared (`server/utils/daily-update.ts`,
   `catalog-schedule.ts` before), and so are the lock and the command script.
5. **The setting is also the switch.** Without a valid time the server sends no
   prices, even with prices in the database, and `sync-prices` refuses.
6. **A bad download changes nothing.** All three files are read and checked
   before the first write: complete JSON; at least 75,000 singles and 2000 sealed
   products, and a price for 80 % of the singles (89 % have one); 90 % of each
   of these three counts of the last time; not older than the prices we have.
7. **The files are read as a stream, row by row**, and the matching lets
   waiting requests through every 20 ms.

### Storage

8. `cardmarket_candidate` has, per card, set code and rarity, every product
   that may be it: one row is an exact match, several are a range.
   `cardmarket_price` has the trend price per product. Nothing is stored on a
   user's entry. Both tables are worked out again with every price update, so a
   catalog update counts from the next price update on.
9. Where the price is a range, the user can pick one of the entry's rows in
   `cardmarket_candidate`; [0044](0044-picked-cardmarket-product.md) stores that
   product id on the entry.

### Which expansion is a set

In this order (`server/utils/cardmarket-match.ts`):

1. A **listed exception** with its reason
   (`server/utils/cardmarket-overrides.ts`).
2. The **name of a sealed product**: "Metal Raiders Booster Box" is Metal
   Raiders, if half of the set's cards are in it as well.
3. The **card list**: 80 % overlap and 5 points ahead of the next, or for
   sets from 3 cards on all of the cards, 60 % overlap and 10 points ahead.
4. The card list of a **group of sets** that Cardmarket keeps as one
   expansion (the waves of a tin).

**Japanese, Korean and other regional expansions** share card lists with ours.
Cardmarket began to add them in October 2021. So an expansion that is named as
regional, "(Japanese)" or "(PMT)", never matches, and one added since then
matches only by name or exception, not by its card list. Without this,
Duelist's Advance would get the OCG edition (60 % overlap against 48 %), and
the Dark Legion Starter Deck of 2015 the Japanese one, though Cardmarket
doesn't have the single cards of ours at all.

**The 25th Anniversary reprints** of LOB, MRD, SRL, PSV, DCR and IOC carry the
same `-EN` set codes *and* rarities as the originals. Our catalog has both as
one printing, so nothing in an entry tells them apart, and a price for one of
the two would be a guess. Those codes are a range over both.

### Which product is a rarity

Each rule was checked against a signal it doesn't use, on all printings.
Where a rule doesn't hold, the range stays.

| Rule | Checked against | Held in |
| --- | --- | --- |
| **Price:** of the products of one card in one set, the ones for a premium rarity (Ultimate, Collector's, Ghost, Starlight, Quarter Century, Platinum Secret, …) cost at least twice as much as the ones for Rare, Super, Ultra or Secret; a parallel foil (Starfoil, Shatterfoil, Mosaic, Duel Terminal) twice the Common or Rare it is a version of | the order of the product ids that the other cards of the expansion with the same two rarities show | 1,357 of 1,369 cards (99.1 %) |
| The same for Common and Ultra Rare, Rare and Super Rare, Platinum and Quarter Century Secret Rare | their order of ids within an expansion | 458 of 458 cards |
| The same for Common and Secret Rare (Speed Duel boxes) | their ids | 80 of 92 cards in the usual order; in the other 12 the Secret Rares stand in a block of their own |
| **Order:** where the prices of at least 8 cards of an expansion with the same two rarities agree by 95 % on which was entered first, that also holds for its cards with closer prices | the same comparison, the card itself left out | as the first row |
| **Rarity Collections:** seven products per card, entered as Super, Ultra, Secret, Platinum Secret, Quarter Century Secret (Starlight in RA05), then Collector's and Ultimate in the order of the set (below) | the fifth is the dearest of the seven; in RA03 the five cards without a Quarter Century Secret are missing from exactly the fifth block | 364 of 365 cards |
| **Region of an early set:** a run of products with exactly the cards of one region, LOB-E's 103 of 126 | an exact list match, no measurement needed | LOB-E, SDY-E, SDK-E, MRL-### |
| **Number:** a card that is in a set twice has its products next to those of the numbers before and after | the neighbour before against the neighbour after; if they disagree, the rule isn't used | 107 of 108 products |
| **Movie Pack versions:** four runs of products | their dates against the release dates | all four |

Of the 12 misses of the price rule, 9 are in two expansions whose ids are in no
clear order (Monstrous Revenge, Phantom Nightmare) and whose prices are 4 to
100 times apart: the price is right there, and the order rule mostly isn't
used. If the price of a card contradicts the order that all others show, it
stays a range (PHNI-EN051, SOI-EN011, DOOD-EN051, HAC1-EN020). The order is
learned for each two rarities on their own: Battle Pack 2 has the Mosaic Rare
after a Common, but before a Rare.

**Collector's and Ultimate Rare in the Rarity Collections** cost about the
same, so their order comes from Cardmarket's product pages. One card per set
was looked up by hand on 2026-12-28 (`RARITY_COLLECTION_ORDER`):

| Set | Card | Its sixth product | So the last two are | 6th cheaper than the 7th |
| --- | --- | --- | --- | --- |
| RA01 | Ash Blossom & Joyous Spring | 741207: Collector's Rare | Collector's, Ultimate | 64 of 76 |
| RA02 | Red-Eyes Dark Dragoon | 770110: Collector's Rare | Collector's, Ultimate | 63 of 77 |
| RA03 | Triple Tactics Thrust | 798239: Collector's Rare | Collector's, Ultimate | 48 of 64 |
| RA04 | Ash Blossom & Joyous Spring | 820818: Collector's Rare | Collector's, Ultimate | 50 of 72 |
| RA05 | Primite Dragon Ether Beryl | 880877: Ultimate Rare | Ultimate, Collector's | 35 of 76 |

Does one card speak for its set?

- **RA02, RA03, RA04: yes.** The sixth and the seventh products are two
  separate blocks of ids (770090–770168 and 770171–770249, 798149–798246 and
  798257–798381, 820799–820879 and 820880–820960), entered one after the
  other. A block is one rarity.
- **RA01: very likely.** The seven products of a card were entered together,
  card by card, so a single card could be the other way round. But it was one
  sitting, the third to fifth products are in the same order for every card
  but one, and the prices of the last two lean to one side as clearly as in
  RA02.
- **RA05: likely.** Also card by card, and the third to fifth products are in
  the same order for every card. But it was entered in three sittings: 15 cards
  and then 50 on 2026-04-01, 11 on the next day. The card looked up is from the
  second, and prices say nothing about the last two products in any of them.
  A look at 880565 and 881205 would cover the other two: both should be the
  Ultimate Rare. Super before Ultra Rare rests on the other sets here, too: the
  first product is cheaper for only 40 of 76 cards (66 of 77 in RA01).

The card out of order is Nibiru, RA01-EN015: its fifth to seventh products cost 2.81,
16.71 and 2.67 €, so the Quarter Century Secret is probably the sixth. **Where
the sixth or seventh product is dearer than the fifth, the three stay a
range.** So do the last two in a Rarity Collection nobody has looked up.

**A rarity never borrows a price.** With fewer products than rarities a card
has no price. That also holds across two set codes of one card: the catalog
lists "DB46" as a Common next to "DB1-EN083", and Cardmarket has one product.
The code written like the rest of the set keeps it.

**Not decided, a range on purpose:** Super, Ultra and Secret Rare of the same
card (their prices aren't in a fixed order), several artworks in one rarity
(LCKC-EN001), and the early sets whose products have no provable region.

**The 30-day average decides, the trend is shown.** One odd sale moves the
trend. Deciding rarities by trend instead of by the average changes 16 of
5,315 cards (0.3 %) and holds slightly less often (98.3 % against 99.1 %).

### The result

Of 44,971 printings: **89.7 % exact, 9.6 % a range, 0.7 % none**. Of those
with a rarity, 89.8 % exact. 1,012 of 1,034 sets have an expansion.

### Not used

- **The `-foil` columns.** `avg-foil` and `low-foil` are empty for every
  product. `trend-foil` and the averages have a number only for products with
  an id below about 375,000, added before mid 2019, and 0 for all newer ones.
  That looks like a leftover, and nothing says what it measured.
- **YGOPRODeck's prices**, also not where Cardmarket has none: a different
  source and mostly 0. The catalog API returned them and nothing showed them,
  so it no longer does.
- Condition, language and edition of a copy. The trend price covers all of
  them, so it is a guide and not an offer.

## Consequences

- An update of the full catalog takes 2.5 to 5 seconds plus the download and
  blocks the server for at most 0.1 seconds at a time. It needs about 250 MB
  more memory while it runs, and works with a heap limited to 200 MB.
- If Cardmarket's list ever shrinks by more than 10 % for good, every update is
  refused until `PRICE_LIMITS` is changed. The log says why, and the shown date
  gets old. That is preferred to losing prices to half a file.
- A new set has prices once Cardmarket has its expansion and it matches. Until
  then its cards count as "without a price".
- The rules are derived from data that can change. The counts per rule can be
  measured again by calling `matchCardmarketProducts` with the full files.
