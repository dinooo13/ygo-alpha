// Which look a rarity gives the drawn card (ADR 0045). The looks themselves are
// in app/assets/css/card-effect.css.

import { isRarityKey } from '~~/shared/rarity'
import type { RarityKey } from '~~/shared/rarity'

/** What shines on the card, besides its name. */
export type CardFoil
  = | 'smooth' // Super and Ultra: a smooth foil on the artwork
    | 'collector' // the same, and a fine grain on frame and border
    | 'gold' // the same, with a gold border and a gold artwork frame
    | 'secret' // tiny dots in diagonal rows on the artwork
    | 'platinum' // like Secret, and frame, stars and attribute sparkle
    | 'prismatic' // like Platinum, with level rows
    | 'quarter' // level rows over the whole card, warm
    | 'starlight' // level rows over the whole card, all colours
    | 'grandMaster' // the same with upright bands of light, and silver lines
    | 'ultimate' // engraved
    | 'ghost' // pale, with a cold shine
    | 'starfoil'
    | 'shatterfoil'
    | 'mosaic'
    | 'duelTerminal'

/** The metal of the stamped name. */
export type CardNameMetal = 'silver' | 'gold' | 'rainbow'

export interface RarityEffect {
  /** Null: only the name is special. */
  foil: CardFoil | null
  /** Null: the name stays black or white and flat, as drawn. */
  name: CardNameMetal | null
}

const effect = (foil: CardFoil | null, name: CardNameMetal | null = null): RarityEffect => ({ foil, name })

const RARE = effect(null, 'silver')
const SUPER = effect('smooth')
const ULTRA = effect('smooth', 'gold')
const SECRET = effect('secret', 'rainbow')
const PLATINUM = effect('platinum', 'rainbow')
const QUARTER_CENTURY = effect('quarter', 'gold')
const STARLIGHT = effect('starlight', 'rainbow')
const GOLD = effect('gold', 'gold')
const GHOST = effect('ghost', 'silver')

/** Every rarity, so a new one can't be forgotten. Null: the plain card. */
const EFFECTS: Record<RarityKey, RarityEffect | null> = {
  'c': null,
  'nr': null,
  'sp': null,
  'ssp': null,
  'r': RARE,
  'sr': SUPER,
  'ur': ULTRA,
  'utr': effect('ultimate', 'gold'),
  'gr': GHOST,
  // The Japanese name of the Ghost Rare.
  'hgr': GHOST,
  'scr': SECRET,
  'pscr': effect('prismatic', 'rainbow'),
  'uscr': SECRET,
  'scur': SECRET,
  'escr': SECRET,
  '20scr': QUARTER_CENTURY,
  '10000scr': QUARTER_CENTURY,
  'qcscr': QUARTER_CENTURY,
  'str': STARLIGHT,
  // Only drawn with extended art (ADR 0046).
  'gmr': effect('grandMaster', 'silver'),
  'gur': GOLD,
  'gscr': GOLD,
  // Both at once. The pale artwork is what tells it from the Gold Rares of its
  // set, so that wins, with the gold name.
  'ggr': effect('ghost', 'gold'),
  'pgr': GOLD,
  'plr': PLATINUM,
  'plscr': PLATINUM,
  // Millennium, parallel and Kaiba: the rarity below it.
  'mlr': RARE,
  'mlsr': SUPER,
  'mlur': ULTRA,
  'mlscr': SECRET,
  'mlgr': GOLD,
  'npr': null,
  'rpr': RARE,
  'spr': SUPER,
  'upr': ULTRA,
  'scpr': SECRET,
  'escpr': SECRET,
  'hgpr': GHOST,
  'dnpr': effect('duelTerminal'),
  'dnrpr': effect('duelTerminal'),
  'drpr': effect('duelTerminal', 'silver'),
  'dspr': effect('duelTerminal'),
  'dupr': effect('duelTerminal', 'gold'),
  'dscpr': effect('duelTerminal', 'rainbow'),
  'kcc': null,
  'kcr': RARE,
  'kcsr': SUPER,
  'kcur': ULTRA,
  // Rush Duel cards shine all over, except the Gold Rush Rare.
  'rr': STARLIGHT,
  'grr': GOLD,
  'orr': STARLIGHT,
  'forr': STARLIGHT,
  'urblue': ULTRA,
  'urpurple': ULTRA,
  'urred': ULTRA,
  'scrblue': SECRET,
  'scrred': SECRET,
  'rrred': STARLIGHT,
  'orrblack': STARLIGHT,
  'qcscrtdgreen': QUARTER_CENTURY,
  'qcscrsv': QUARTER_CENTURY,
  'hfr': SUPER,
  'sfr': effect('starfoil'),
  'msr': effect('mosaic'),
  'shr': effect('shatterfoil'),
  'cr': effect('collector', 'silver'),
  'urpr': ULTRA,
}

/** The effect of a rarity key, or null for none, an unknown and a missing rarity. */
export function rarityEffect(key: string | null | undefined): RarityEffect | null {
  return isRarityKey(key) ? EFFECTS[key] : null
}
