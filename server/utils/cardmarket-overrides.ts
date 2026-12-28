// What the rules in cardmarket-match.ts can't settle, each with its evidence
// (ADR 0043). Checked against the expansion's card list on 2026-12-28.

export interface ExpansionOverride {
  /** `null`: no expansion fits, whatever the card list says. */
  expansionId: number | null
  reason: string
}

const VIDEO_GAME = 'the only Western expansion with exactly the promos of this game'
const OTHER_PROMOS = 'expansion 1365 collects loose promos; the only product of this card there that is not in a set of its own'
const LEAGUE = 'expansions 4446 to 4455 are the Duelist League series 1 to 10, in that order: each has exactly the cards of its series'
const SNEAK_PEEK = 'the four sneak peek promos of 2006 (SP2-EN001 and 002, SP02-EN003 and 004) are the whole expansion'
const JUMP = 'expansion 1066 collects the Shonen Jump and Jump Pack promos and has this card; the card list is too short for the rules'

/** Our set name → expansion. */
export const EXPANSION_OVERRIDES: Record<string, ExpansionOverride> = {
  'War of the Giants: Round 2': { expansionId: 1472, reason: 'sealed as "Battle Pack 2: War of the Giants - Round 2"; all 103 cards. 1473 (Reinforcements) has the same list plus one' },
  'Winner\'s Pack 2026-2027': { expansionId: 6668, reason: 'sealed as "Winner\'s Pack 2026-2027 Judge …"; exactly the 40 cards' },
  'Dark Legion Starter Deck': { expansionId: null, reason: 'Cardmarket has it only sealed, in 1651, whose cards are the 2-player starter deck in other rarities; 4687 has the list but is Japanese' },
  'Saber Force Starter Deck': { expansionId: null, reason: 'as Dark Legion Starter Deck' },
  'Speed Duel Demo Deck 2020': { expansionId: 4402, reason: 'exactly the 21 cards; added in October 2021, so the rules take it for a possible regional one' },
  'Yu-Gi-Oh! Championship Series 2025 prize cards': { expansionId: 6165, reason: 'all 13 cards, added in the summer of 2025; the later products are the 2026 prizes' },
  'Mattel Action Figure promotional cards: Series 1': { expansionId: 1117, reason: 'exactly the one card; 1108 is series 2, 1102 series 3' },
  'Mattel Action Figure promotional cards: Series 3': { expansionId: 1102, reason: 'seven of the eleven cards and nothing else; Cardmarket lacks the other four' },
  'Duelist Pack Collection Tin 2009': { expansionId: 1190, reason: 'one expansion for the Duelist Pack tins of 2008 to 2010' },
  'Yu-Gi-Oh! The Duelists of the Roses promotional cards': { expansionId: 1044, reason: VIDEO_GAME },
  'Yu-Gi-Oh! Reshef of Destruction promotional cards': { expansionId: 1237, reason: VIDEO_GAME },
  'Yu-Gi-Oh! Double Pack promotional cards': { expansionId: 1237, reason: 'a second release of the Reshef promos under the same codes' },
  'San Diego Comic-Con promotional cards': { expansionId: 1255, reason: 'four products, all Sheep Token, for TKN1-EN001 to 004' },
  'Pharaoh Tour 2005 promotional cards': { expansionId: 1242, reason: 'exactly the two cards' },
  'Pharaoh Tour 2006 promotional cards': { expansionId: 1131, reason: 'exactly the two cards' },
  'Pharaoh Tour 2007 promotional cards': { expansionId: 1243, reason: 'exactly the two cards' },
  'Duelist League Series 2 participation cards': { expansionId: 4447, reason: LEAGUE },
  'Duelist League Series 3 participation card': { expansionId: 4448, reason: LEAGUE },
  'Duelist League Series 4 participation card': { expansionId: 4449, reason: LEAGUE },
  'Duelist League Series 5 participation card': { expansionId: 4450, reason: LEAGUE },
  'Duelist League Series 6 participation card': { expansionId: 4451, reason: LEAGUE },
  'Duelist League Series 7 participation card': { expansionId: 4452, reason: LEAGUE },
  'Duelist League Series 8 participation card': { expansionId: 4453, reason: LEAGUE },
  'Duelist League Series 9 participation card': { expansionId: 4454, reason: LEAGUE },
  'Duelist League Series 10 participation card': { expansionId: 4455, reason: LEAGUE },
  'Yu-Gi-Oh! Trading Card Game Tour 2004 promotional card': { expansionId: 1251, reason: 'the other expansion with only Machine King, 4449, is Duelist League series 4' },
  'Shadow of Infinity Sneak Peek Participation Card': { expansionId: 1054, reason: SNEAK_PEEK },
  'Enemy of Justice Sneak Peek Participation Card': { expansionId: 1054, reason: SNEAK_PEEK },
  'Power of the Duelist Sneak Peek Participation Card': { expansionId: 1054, reason: SNEAK_PEEK },
  'Cyberdark Impact Sneak Peek Participation Card': { expansionId: 1054, reason: SNEAK_PEEK },
  'Shonen Jump Championship 2007 Prize Card A': { expansionId: 1183, reason: 'exactly the seven prize cards of 2004 to 2009' },
  'Shonen Jump Championship 2007 Prize Card B': { expansionId: 1183, reason: 'exactly the seven prize cards of 2004 to 2009' },
  'Shonen Jump Vol. 1, Issue 1 promotional card': { expansionId: 1066, reason: JUMP },
  'Shonen Jump Vol. 2, Issue 1 promotional card': { expansionId: 1066, reason: JUMP },
  'Shonen Jump Vol. 3, Issue 1 promotional card': { expansionId: 1066, reason: JUMP },
  'Shonen Jump Vol. 4, Issue 1 promotional card': { expansionId: 1066, reason: JUMP },
  'Swedish Shonen Jump 2004, Issue 2 promotional card': { expansionId: 1066, reason: JUMP },
  'Swedish Shonen Jump 2005, Issue 12 promotional card': { expansionId: 1066, reason: JUMP },
  'Shonen Jump Scholastic Edition Vol. 9, Issue 1 promotional card': { expansionId: 1066, reason: JUMP },
  'WSJ Jump Pack Spring 2016 promotional card': { expansionId: 1066, reason: JUMP },
  'WSJ Jump Pack Fall 2016 promotional card': { expansionId: 1066, reason: JUMP },
  'WSJ Jump Pack Spring 2017 promotional card': { expansionId: 1066, reason: JUMP },
  'WSJ Jump Pack Fall 2017 promotional card': { expansionId: 1066, reason: JUMP },
  'WSJ Jump Pack Spring 2018 promotional card': { expansionId: 1066, reason: JUMP },
  'WSJ Jump Pack Fall 2018 promotional card': { expansionId: 1066, reason: JUMP },
  'WSJ Jump Pack Spring 2019 promotional card': { expansionId: 1066, reason: JUMP },
  'SJ Jump Pack Spring 2020 promotional card': { expansionId: 1066, reason: JUMP },
  'Ultimate Edition': { expansionId: 1066, reason: 'the same card and set code as Shonen Jump Vol. 4, Issue 1' },
  'Ultimate Edition 2': { expansionId: 1238, reason: 'the only card, a promo of its own' },
  'Yu-Gi-Oh! GX Special Edition': { expansionId: 1118, reason: 'sealed as "GX Special Edition"' },
  'Fire Fists: Special Edition': { expansionId: 1644, reason: 'the only card, a promo of its own' },
  'Light and Darkness Power Pack': { expansionId: 1353, reason: 'the only card; the manga promo of the same card is in 1159' },
  'Duel Master\'s Guide promotional cards': { expansionId: 1112, reason: 'the only card, a promo of its own' },
  'Yugi & Kaiba Collector Box': { expansionId: 1831, reason: 'sealed as "Kaiba\'s Collector Box"' },
  'Duel Disk - Yusei Version': { expansionId: 1448, reason: 'the only card, a promo of its own' },
  'Yu-Gi-Oh! 3D Bonds Beyond Time DVD promotional card': { expansionId: 6080, reason: 'two products of the only card, for the cinema and the DVD, under one set code' },
  'Yu-Gi-Oh! 3D Bonds Beyond Time Theater distribution card': { expansionId: 6080, reason: 'two products of the only card, for the cinema and the DVD, under one set code' },
  'Nike collaboration cards': { expansionId: 1365, reason: OTHER_PROMOS },
  'EFootball collaboration cards': { expansionId: 1365, reason: OTHER_PROMOS },
  'Crocs collaboration card': { expansionId: 1365, reason: OTHER_PROMOS },
  'Remote Duel at Home Sweepstakes': { expansionId: 1365, reason: OTHER_PROMOS },
  'Yu-Gi-Oh! at Home Sweepstakes': { expansionId: 1365, reason: OTHER_PROMOS },
  'Blue-Eyes Alternative White Dragon Sweepstakes': { expansionId: 1365, reason: OTHER_PROMOS },
  'Palladium Oracle Mahad Sweepstakes': { expansionId: 1365, reason: OTHER_PROMOS },
  'Yu-Gi-Oh! TCG Remote Duel Extravaganza participation card': { expansionId: 1365, reason: OTHER_PROMOS },
  'Summoned Skull Sample promotional card': { expansionId: null, reason: 'a demo card with a code of Starter Deck: Yugi, whose products are not it' },
}

export interface RunOverride {
  /** The letters of the set code: "MVP1-ENG01" → "ENG". */
  region: string
  /** Product ids, both included. */
  from: number
  to: number
  reason: string
}

/**
 * Expansion → which products belong to which set codes, where one expansion
 * holds several releases of the same cards in the same number of rarities.
 */
export const RUN_OVERRIDES: Record<number, RunOverride[]> = {
  // The Dark Side of Dimensions Movie Pack
  1711: [
    { region: 'EN', from: 291301, to: 291357, reason: 'exactly the 57 cards, added 2016-07-19; released 2016-07-21' },
    { region: 'ENG', from: 294931, to: 294987, reason: 'exactly the 57 cards, added 2017-01-11; the Gold Edition came out 2017-01-12' },
    { region: 'ENGV', from: 294990, to: 294993, reason: 'exactly its four cards, added with the Gold Edition' },
    { region: 'ENSE', from: 368144, to: 368147, reason: 'exactly its four cards, added 2019-01-04; the Special Edition came out in September 2018' },
    { region: 'ENS', from: 406264, to: 406544, reason: 'exactly the 57 cards, added 2019-10-08; the Secret Edition came out 2020-01-23' },
    { region: 'ENSV', from: 406549, to: 406574, reason: 'exactly its six cards, added with the Secret Edition' },
  ],
}

/**
 * Expansions whose cards were each printed once, though the catalog lists two
 * rarities: one product is the price of both.
 */
export const SINGLE_PRINT_EXPANSIONS: Record<number, string> = {
  2074: 'The Lost Art Promotion: one print per card; YGOPRODeck lists each under two set names, as Common and as Ultra Rare',
}

export interface RarityCollectionOrder {
  /** The rarities of a card's sixth and seventh product, by id. */
  lastTwo: ['cr', 'utr'] | ['utr', 'cr']
  reason: string
}

/**
 * Cardmarket's files don't show whether Collector's or Ultimate Rare comes
 * first in a Rarity Collection. One card per set was looked up by hand on
 * Cardmarket, on 2026-12-28; ADR 0043 says why it holds for the whole set.
 */
export const RARITY_COLLECTION_ORDER: Record<number, RarityCollectionOrder> = {
  5404: { lastTwo: ['cr', 'utr'], reason: 'RA01: 741207, the sixth Ash Blossom & Joyous Spring, is the Collector\'s Rare' },
  5604: { lastTwo: ['cr', 'utr'], reason: 'RA02: 770110, the sixth Red-Eyes Dark Dragoon, is the Collector\'s Rare' },
  5848: { lastTwo: ['cr', 'utr'], reason: 'RA03: 798239, the sixth Triple Tactics Thrust, is the Collector\'s Rare' },
  5989: { lastTwo: ['cr', 'utr'], reason: 'RA04: 820818, the sixth Ash Blossom & Joyous Spring, is the Collector\'s Rare' },
  6424: { lastTwo: ['utr', 'cr'], reason: 'RA05: 880877, the sixth Primite Dragon Ether Beryl, is the Ultimate Rare' },
}
