import { foldCardName } from '../../shared/card-name-fold'
import { cardPriceRarity } from '../../shared/card-price'
import { EXPANSION_OVERRIDES, RARITY_COLLECTION_ORDER, RUN_OVERRIDES, SINGLE_PRINT_EXPANSIONS, type RunOverride } from './cardmarket-overrides'
import { createPace } from './pace'

// Finds the Cardmarket products of our printings (ADR 0043). Cardmarket's
// files name neither the set nor the rarity of a product, so both are derived:
// the set from the card lists and the names of the sealed products, the rarity
// from how many products a card has in the set, the order of their ids and
// their prices. What can't be settled stays a range: every product that may be
// the printing is a candidate.

export interface MatchPrinting {
  cardId: number
  cardName: string
  setName: string
  setCode: string
  rarityKey: string | null
}

export interface MatchProduct {
  id: number
  name: string
  expansionId: number
  /** `YYYY-MM-DD…`; everything from before mid 2015 says 2007-01-01. */
  addedOn: string
  /**
   * Only compared with other products of the same card and set. The 30-day
   * average: a single odd sale moves the daily trend price.
   */
  price: number | null
}

/** A sealed product: its name tells which set an expansion is. */
export interface MatchSealedProduct {
  name: string
  expansionId: number
}

/** How a candidate was found; for the measurements, not stored. */
export type MatchRule = 'only' | 'price' | 'order' | 'price+order' | 'layout' | 'range'

/** `productId` may be the card's printing `setCode` in `rarity`. */
export interface PriceCandidate {
  cardId: number
  setCode: string
  /** `cardPriceRarity` of the printing; '' = a rarity the catalog doesn't list. */
  rarity: string
  productId: number
  rule: MatchRule
}

/** With what tells the products of a range apart (ADR 0044). */
export interface MatchedCandidate extends PriceCandidate {
  /** `YYYY-MM-DD` */
  addedOn: string
  /** From one of the 25th Anniversary reprints. */
  anniversary: boolean
}

export interface MatchResult {
  candidates: MatchedCandidate[]
  /** Our set name → Cardmarket expansion. */
  expansions: Map<string, number>
}

/** Regional versions carry a language or a three-letter code: "(Japanese)", "(PMT)". */
const REGIONAL_NAME = /\((?:Japanese|OCG|Korean|Chinese|Simplified Chinese|Asian[- ]English|[A-Z]{3})\)/
/**
 * Cardmarket began to add the Japanese, Korean and other regional expansions
 * in October 2021. Many have no telling name, so from then on a set only
 * matches by the name of its sealed products.
 */
const REGIONAL_SINCE = '2021-10-01'
/** Reprints of old sets under the very same set codes ("MRD-EN001"). */
const SAME_CODE_REPRINT = /\s*\(Legendary Collection: 25th Anniversary Edition\)|(?<=^Legendary Collection): 25th Anniversary Edition$/

/**
 * How much of two card lists must be the same, and how far the next best
 * expansion must be behind. A short list has to be in the expansion as a whole:
 * the three promos of a video game.
 */
const CARD_LIST = { cards: 5, covered: 0, overlap: 0.8, lead: 0.05 }
const SHORT_CARD_LIST = { cards: 3, covered: 1, overlap: 0.6, lead: 0.1 }
/** A dearer rarity must cost at least this many times the cheaper one. */
const PRICE_RATIO = 2

const GREEK: Record<string, string> = { α: 'alpha', β: 'beta', γ: 'gamma', Ω: 'omega', ω: 'omega' }

type Pace = () => Promise<void>

/** The same for both sources' spelling of a card name. */
export function cardKey(name: string): string {
  return foldCardName(name.replace(/\s*\(Skill(?: Card)?\)\s*$/i, '').replace(/[αβγΩω]/g, letter => GREEK[letter]!))
}

const PACKAGING = /[\s:]*(?:\((?:\d+x? [^)]*|[^)]*Boost[^)]*|[^)]*Boxes[^)]*|non-sealed|(?:EU|US) Version[^)]*|POR)\)|\b(?:Booster Box|Booster|Mini Box|Box Set|Box|Case|Display|Card Pack|Tuckbox|Special 3-Pack|Sleeved|Special Edition|Deluxe Edition|Super Edition|Mega[- ]Pack|Tins?))\s*$/i

/** A set or sealed product name without its packaging: "Metal Raiders Booster Box" → "metalraiders". */
export function setKey(name: string): string {
  let rest = name.replaceAll('&apos;', '\'').trim()
  while (PACKAGING.test(rest) && rest.replace(PACKAGING, '') !== '') {
    rest = rest.replace(PACKAGING, '')
  }
  return foldCardName(rest)
}

interface Code {
  /** "MRD" */
  prefix: string
  /** "EN", "E", "" (North America), or with a section: "ENS" */
  region: string
  number: number
}

export function parseSetCode(setCode: string): Code {
  const [, prefix, region, digits] = /^([^-]*)-?([A-Za-z]*)(\d*)/.exec(setCode)!
  return { prefix: prefix!, region: region!, number: Number(digits) }
}

interface Expansion {
  id: number
  products: MatchProduct[]
  /** Card → product ids, ascending. */
  cards: Map<string, number[]>
  names: Set<string>
  /** The name of one of its sealed products marks it as Japanese, Korean, … */
  regional: boolean
  addedOn: string
}

async function readExpansions(products: MatchProduct[], sealed: MatchSealedProduct[], pace: Pace) {
  const expansions = new Map<number, Expansion>()
  for (const product of products) {
    await pace()
    let expansion = expansions.get(product.expansionId)
    if (!expansion) {
      expansion = { id: product.expansionId, products: [], cards: new Map(), names: new Set(), regional: false, addedOn: product.addedOn }
      expansions.set(product.expansionId, expansion)
    }
    expansion.products.push(product)
    if (product.addedOn < expansion.addedOn) {
      expansion.addedOn = product.addedOn
    }
  }
  await pace()
  for (const expansion of expansions.values()) {
    await pace()
    expansion.products.sort((a, b) => a.id - b.id)
    for (const product of expansion.products) {
      const key = cardKey(product.name)
      const ids = expansion.cards.get(key)
      if (ids) {
        ids.push(product.id)
      }
      else {
        expansion.cards.set(key, [product.id])
      }
    }
  }

  /** Name of an old set → the expansion of its reprint. */
  const reprints = new Map<string, number>()
  for (const { name, expansionId } of sealed) {
    const expansion = expansions.get(expansionId)
    if (!expansion) {
      continue
    }
    expansion.names.add(setKey(name))
    expansion.regional ||= REGIONAL_NAME.test(name)
    if (SAME_CODE_REPRINT.test(name)) {
      expansion.names.add(setKey(name.replace(SAME_CODE_REPRINT, ' (25th Anniversary Edition)')))
      reprints.set(setKey(name.replace(SAME_CODE_REPRINT, '')), expansionId)
    }
  }
  return { expansions, reprints }
}

interface OurSet {
  name: string
  prefixes: Set<string>
  cards: Set<string>
}

/**
 * Our sets → expansions. In this order: a listed exception, the name of a
 * sealed product, the card list, the card list of its group of sets.
 */
async function matchExpansions(sets: Map<string, OurSet>, expansions: Map<number, Expansion>, pace: Pace): Promise<Map<string, number>> {
  const containing = new Map<string, Expansion[]>()
  for (const expansion of expansions.values()) {
    await pace()
    for (const card of expansion.cards.keys()) {
      const list = containing.get(card)
      if (list) {
        list.push(expansion)
      }
      else {
        containing.set(card, [expansion])
      }
    }
  }

  /** Expansions by how much of both card lists they share, best first. */
  function overlaps(cards: Set<string>) {
    const shared = new Map<Expansion, number>()
    for (const card of cards) {
      for (const expansion of containing.get(card) ?? []) {
        shared.set(expansion, (shared.get(expansion) ?? 0) + 1)
      }
    }
    return [...shared]
      .map(([expansion, count]) => ({
        expansion,
        covered: count / cards.size,
        overlap: count / (cards.size + expansion.cards.size - count),
      }))
      .sort((a, b) => b.overlap - a.overlap || a.expansion.id - b.expansion.id)
  }

  /** The one expansion whose card list clearly fits; never a regional one. */
  function byCards(cards: Set<string>): Expansion | undefined {
    const [best, second] = overlaps(cards).filter(({ expansion }) => !expansion.regional && expansion.addedOn < REGIONAL_SINCE)
    const fits = best && [CARD_LIST, SHORT_CARD_LIST].some(rule =>
      cards.size >= rule.cards
      && best.covered >= rule.covered
      && best.overlap >= rule.overlap
      && best.overlap - (second?.overlap ?? 0) >= rule.lead)
    return fits ? best.expansion : undefined
  }

  // YGOPRODeck splits what is one expansion on Cardmarket: the waves of a tin
  // share the code prefix, "GX Volume 1 … 9 promotional card" the name.
  const groupsOf = (set: OurSet) => [
    ...set.prefixes.size === 1 ? [`code ${[...set.prefixes][0]}`] : [],
    `name ${set.name.toLowerCase().replace(/\d+/g, '#')}`,
  ]
  const groups = new Map<string, Set<string>>()
  for (const set of sets.values()) {
    for (const group of groupsOf(set)) {
      const cards = groups.get(group) ?? new Set()
      set.cards.forEach(card => cards.add(card))
      groups.set(group, cards)
    }
  }
  const groupMatch = new Map<string, Expansion | undefined>()
  for (const [group, cards] of groups) {
    await pace()
    groupMatch.set(group, byCards(cards))
  }

  const matched = new Map<string, number>()
  for (const set of sets.values()) {
    await pace()
    if (set.name in EXPANSION_OVERRIDES) {
      const { expansionId } = EXPANSION_OVERRIDES[set.name]!
      if (expansionId !== null && expansions.has(expansionId)) {
        matched.set(set.name, expansionId)
      }
      continue
    }
    const key = setKey(set.name)
    const named = overlaps(set.cards).find(({ expansion, covered }) =>
      !expansion.regional && covered >= 0.5 && expansion.names.has(key))
    const fitting = named?.expansion ?? byCards(set.cards) ?? groupsOf(set)
      .map(group => groupMatch.get(group))
      .find(shared => shared && [...set.cards].every(card => shared.cards.has(card)))
    if (fitting) {
      matched.set(set.name, fitting.id)
    }
  }
  return matched
}

/** One card in one expansion: our set codes with the rarities listed for them. */
interface CardInExpansion {
  codes: Map<string, { cardId: number, code: Code, rarities: Set<string>, unknownRarity: boolean, setNames: Set<string> }>
}

const MAX_RUN_GAP = 1000

/** Products entered in one go: ids close together, no card twice. */
function runsOf(products: MatchProduct[]): MatchProduct[][] {
  const runs: MatchProduct[][] = []
  let run: MatchProduct[] = []
  let seen = new Set<string>()
  for (const product of products) {
    const key = cardKey(product.name)
    if (run.length > 0 && (seen.has(key) || product.id - run.at(-1)!.id > MAX_RUN_GAP)) {
      runs.push(run)
      run = []
      seen = new Set()
    }
    run.push(product)
    seen.add(key)
  }
  return run.length > 0 ? [...runs, run] : runs
}

const PRINT_REGIONS = ['', 'E', 'EN']

/**
 * The early sets were printed with "LOB-001", "LOB-E001" and "LOB-EN001", and
 * Cardmarket has a product for each. A run of products belongs to one of the
 * regions when it holds exactly the cards of that region, and the others have
 * cards it lacks: LOB-E has 103 of the 126 cards.
 */
function productRegions(expansion: Expansion, cards: Map<string, CardInExpansion>): Map<number, string> {
  const regions = new Map<string, Set<string>>()
  for (const [key, { codes }] of cards) {
    for (const { code } of codes.values()) {
      if (PRINT_REGIONS.includes(code.region)) {
        const list = regions.get(code.region) ?? new Set()
        regions.set(code.region, list.add(key))
      }
    }
  }
  const found = new Map<number, string>()
  if (regions.size < 2) {
    return found
  }
  const runs = runsOf(expansion.products)
  for (const [region, list] of regions) {
    const others = [...regions].filter(([other]) => other !== region)
    const telling = list.size >= 20 && others.every(([, other]) => [...other].filter(card => !list.has(card)).length >= 4)
    if (!telling) {
      continue
    }
    const own = runs.filter(run => run.length === list.size && run.every(product => list.has(cardKey(product.name))))
    if (own.length === 1) {
      own[0]!.forEach(product => found.set(product.id, region))
    }
  }
  return found
}

/**
 * A card can be in a set twice under different numbers (once per deck of a
 * box). The products are entered in the order of the numbers, so the product
 * next to number 19 is 20.
 */
function productCodes(expansion: Expansion, cards: Map<string, CardInExpansion>): Map<number, string> {
  // Another product of the same card says nothing about which is which.
  const codesOf = (product: MatchProduct | undefined, ofCard: string) => {
    const key = product && cardKey(product.name)
    return key === undefined || key === ofCard ? [] : [...cards.get(key)?.codes.values() ?? []].map(({ code }) => code)
  }
  const isNext = (code: Code, next: Code) =>
    code.prefix === next.prefix && code.region === next.region && code.number + 1 === next.number
  const found = new Map<number, string>()
  expansion.products.forEach((product, index, products) => {
    const key = cardKey(product.name)
    const codes = cards.get(key)?.codes
    // One product for two numbers: Cardmarket doesn't tell them apart.
    if (!codes || codes.size < 2 || expansion.cards.get(key)!.length < codes.size) {
      return
    }
    // The regions of an early set repeat the numbers: productRegions has them.
    if (new Set([...codes.values()].map(({ code }) => code.region).filter(region => PRINT_REGIONS.includes(region))).size > 1) {
      return
    }
    // Where one rarity ends and the next begins, 105 stands next to 1: one
    // neighbour says 106, the other 1, and neither counts.
    const before = codesOf(products[index - 1], key)
    const after = codesOf(products[index + 1], key)
    const entries = [...codes]
    const [some = [], others = some] = [
      entries.filter(([, { code }]) => before.some(other => isNext(other, code))),
      entries.filter(([, { code }]) => after.some(other => isNext(code, other))),
    ].filter(fits => fits.length > 0)
    const fitting = some.filter(entry => others.includes(entry))
    if (fitting.length === 1) {
      found.set(product.id, fitting[0]![0])
    }
  })
  return found
}

// How dear a rarity is next to the others of the same card in the same set.
// Only pairs for which the measurements in ADR 0043 hold are compared:
// Super, Ultra and Secret Rares are not told apart by price.
// The foil versions of a battle pack (Starfoil, Mosaic, …) are dearer than the
// Common or Rare they are a version of, and cost less than some Super Rares.
const FOIL = 2
const LEVELS: Record<string, number> = {
  c: 0, r: 1, sfr: FOIL, msr: FOIL, shr: FOIL, dnpr: FOIL, sr: 3, ur: 3, scr: 3, pscr: 3, gur: 3,
  utr: 5, cr: 5, plscr: 5, gr: 6, str: 6, qcscr: 6, gmr: 7,
}

/** Whether `b` is reliably dearer than `a`. */
function dearer(a: string, b: string): boolean {
  const low = LEVELS[a]
  const high = LEVELS[b]
  return low !== undefined && high !== undefined && high > low && low !== FOIL
}

type Assigned = Map<number, string>

/**
 * Splits the products by price where every rarity below the gap is known to be
 * cheaper than every rarity above it: Ultra Rare 3 €, Starlight Rare 40 €.
 * A side with one product and one rarity is settled.
 */
export function assignByPrice(ids: number[], rarities: string[], priceOf: (id: number) => number | null): Assigned {
  const assigned: Assigned = new Map()
  if (ids.length !== rarities.length || ids.some(id => !priceOf(id))) {
    return assigned
  }
  const products = [...ids].sort((a, b) => priceOf(a)! - priceOf(b)!)
  const ladder = [...rarities].sort((a, b) => (LEVELS[a] ?? -1) - (LEVELS[b] ?? -1))
  const cuts = [0]
  for (let i = 1; i < ladder.length; i++) {
    const splits = ladder.slice(0, i).every(low => ladder.slice(i).every(high => dearer(low, high)))
    if (splits && priceOf(products[i]!)! >= PRICE_RATIO * priceOf(products[i - 1]!)!) {
      cuts.push(i)
    }
  }
  cuts.push(ladder.length)
  for (let i = 1; i < cuts.length; i++) {
    if (cuts[i]! - cuts[i - 1]! === 1) {
      assigned.set(products[cuts[i - 1]!]!, ladder[cuts[i - 1]!]!)
    }
  }
  return assigned
}

// "Rarity Collection" sets: every card in the same seven rarities, and seven
// products each, always in this order of ids (ADR 0043 has the evidence).
// Ultimate and Collector's Rare cost about the same, so prices don't tell which
// comes first. It differs per set and was looked up by hand; in a set that
// nobody has looked up, the two stay a range of two products.
const LAYOUT: string[][] = [['sr'], ['ur'], ['scr'], ['plscr'], ['qcscr', 'str'], ['utr', 'cr'], ['utr', 'cr']]
const LAYOUT_TOP = 4

function layoutFor(rarities: Set<string>, expansionId: number): string[][] | undefined {
  const lastTwo = RARITY_COLLECTION_ORDER[expansionId]?.lastTwo.map(rarity => [rarity])
  const layout = (lastTwo ? [...LAYOUT.slice(0, LAYOUT_TOP + 1), ...lastTwo] : LAYOUT)
    .map(slot => slot.filter(rarity => rarities.has(rarity)))
  const complete = layout.every((slot, index) => index === LAYOUT_TOP ? slot.length <= 1 : slot.length > 0)
  const slots = layout.filter(slot => slot.length > 0)
  return complete && slots.length === rarities.size && new Set(slots.flat()).size === rarities.size ? slots : undefined
}

/**
 * The rarity on top costs the most. A card where one of the two after it is
 * dearer was entered in another order: RA01-EN015 has 2.81, 16.71 and 2.67 €.
 */
function topMisplaced(ids: number[], priceOf: (id: number) => number | null): boolean {
  const [top, ...lastTwo] = ids.slice(LAYOUT_TOP).map(priceOf)
  return ids.length === LAYOUT.length && top != null && lastTwo.some(price => price != null && price > top)
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0

/** Whether the prices of the whole expansion show the layout's order. */
function layoutHolds(columns: number[][]): boolean {
  if (columns.length < 20) {
    return false
  }
  const medians = LAYOUT.map((_, slot) => median(columns.map(prices => prices[slot]!)))
  const topIsDearest = columns.filter(prices => Math.max(...prices) === prices[LAYOUT_TOP]).length / columns.length
  return topIsDearest >= 0.9
    && medians.slice(1, LAYOUT_TOP + 1).every((price, index) => price > medians[index]!)
}

/** A card with exactly two rarities and two products, with the special one last. */
interface Pair { ids: number[], low: string, special: string, byPrice: Assigned }

const MIN_ORDER_VOTES = 8
const ORDER_AGREEMENT = 0.95

const pairKey = ({ low, special }: Pair) => `${low}|${special}`

/**
 * Per two rarities: whether the special one comes first or last in this
 * expansion, when the prices of its cards agree on it. Then it holds for the
 * cards whose prices don't show it, too. Battle Pack 2 has the Mosaic Rare
 * after a Common, but before a Rare.
 */
function idOrder(pairs: Pair[]): (pair: Pair) => 'first' | 'last' | undefined {
  const votes = new Map<string, { first: number, last: number }>()
  const voteOf = ({ ids, special, byPrice }: Pair) =>
    byPrice.size === 2 ? byPrice.get(ids[0]!) === special ? 'first' : 'last' : undefined
  for (const pair of pairs) {
    const vote = voteOf(pair)
    if (vote) {
      const count = votes.get(pairKey(pair)) ?? { first: 0, last: 0 }
      count[vote] += 1
      votes.set(pairKey(pair), count)
    }
  }
  return (pair) => {
    const { first, last } = { first: 0, last: 0, ...votes.get(pairKey(pair)) }
    // Without its own vote: a card can't outvote the others about itself.
    const own = voteOf(pair)
    const others = { first: first - Number(own === 'first'), last: last - Number(own === 'last') }
    const total = others.first + others.last
    const place = others.first > others.last ? 'first' : 'last'
    return total >= MIN_ORDER_VOTES && others[place] / total >= ORDER_AGREEMENT ? place : undefined
  }
}

/** The special rarity of two, if one is: "Common / Starfoil Rare", "Ultra Rare / Starlight Rare". */
function asPair(ids: number[], rarities: string[], priceOf: (id: number) => number | null): Pair | undefined {
  if (ids.length !== 2 || rarities.length !== 2) {
    return undefined
  }
  const isSpecial = (rarity: string) => LEVELS[rarity] === FOIL || (LEVELS[rarity] ?? 0) >= 5
  const [low, special] = [...rarities].sort((a, b) => Number(isSpecial(a)) - Number(isSpecial(b)))
  return !isSpecial(low!) && isSpecial(special!)
    ? { ids, low: low!, special: special!, byPrice: assignByPrice(ids, rarities, priceOf) }
    : undefined
}

interface Slot { cardId: number, setCode: string, rarities: Set<string>, unknownRarity: boolean, ids: number[] }

/** The products each set code of the expansion's cards may be. */
function slotsOf(expansion: Expansion, cards: Map<string, CardInExpansion>): Slot[] {
  const regionOf = productRegions(expansion, cards)
  const codeOf = productCodes(expansion, cards)
  const formats = new Map<string, number>()
  for (const { codes } of cards.values()) {
    for (const setCode of codes.keys()) {
      formats.set(formatOf(setCode), (formats.get(formatOf(setCode)) ?? 0) + 1)
    }
  }
  const usualFormat = [...formats].sort((a, b) => b[1] - a[1])[0]?.[0]
  const slots: Slot[] = []
  for (const [key, { codes }] of cards) {
    const ids = expansion.cards.get(key) ?? []
    // How many products a set code has when Cardmarket has all of them.
    const printsOf = (rarities: Set<string>) => expansion.id in SINGLE_PRINT_EXPANSIONS ? 1 : rarities.size
    const wanted = [...codes.values()].reduce((sum, { rarities }) => sum + printsOf(rarities), 0)
    const ofCard: Slot[] = []
    for (const [setCode, { cardId, code, rarities, unknownRarity }] of codes) {
      const ofRegion = ids.filter(id => regionOf.get(id) === code.region)
      const own = ids.filter(id => codeOf.get(id) === setCode)
      let left = ofRegion.length > 0
        ? ofRegion
        : ids.filter(id => (regionOf.get(id) ?? code.region) === code.region && (codeOf.get(id) ?? setCode) === setCode)
      if (ids.length === wanted && own.length === printsOf(rarities)) {
        left = own
      }
      ofCard.push({ cardId, setCode, rarities, unknownRarity, ids: left })
    }
    slots.push(...expansion.id in SINGLE_PRINT_EXPANSIONS ? ofCard : withoutConflicts(ofCard, usualFormat))
  }
  return slots
}

const formatOf = (setCode: string) => setCode.replace(/\d+$/, digits => '#'.repeat(digits.length))

/**
 * One product for "DB1-EN083" in Super and "DB46" in Common would show the
 * price of one for the other. The code written like the others of the set
 * keeps it; if that doesn't settle it, none does.
 */
function withoutConflicts(slots: Slot[], usualFormat: string | undefined): Slot[] {
  const conflicts = ({ ids }: Slot, among: Slot[]) =>
    new Set(among.filter(other => other.ids.length > 0 && other.ids.every(id => ids.includes(id))).flatMap(({ rarities }) => [...rarities])).size > ids.length
  const usual = slots.filter(({ setCode }) => formatOf(setCode) === usualFormat)
  return slots.filter(slot => !conflicts(slot, slots) || (usual.includes(slot) && !conflicts(slot, usual)))
}

function candidatesOf(expansion: Expansion, cards: Map<string, CardInExpansion>, priceOf: (id: number) => number | null, runs: RunOverride[]): PriceCandidate[] {
  const slots = slotsOf(expansion, cards)
  const settled = (slot: Slot) => !slot.unknownRarity && slot.ids.length === slot.rarities.size

  const pairs = new Map<Slot, Pair>()
  const columns: number[][] = []
  for (const slot of slots) {
    if (settled(slot)) {
      const pair = asPair(slot.ids, [...slot.rarities], priceOf)
      if (pair) {
        pairs.set(slot, pair)
      }
      if (slot.ids.length === LAYOUT.length && layoutFor(slot.rarities, expansion.id)) {
        columns.push(slot.ids.map(id => priceOf(id) ?? 0))
      }
    }
  }
  const orderOf = idOrder([...pairs.values()])
  const useLayout = layoutHolds(columns)

  const candidates: PriceCandidate[] = []
  for (const slot of slots) {
    const { cardId, setCode, ids, unknownRarity } = slot
    const add = (rarity: string, productIds: number[], rule: MatchRule) =>
      productIds.forEach(productId => candidates.push({ cardId, setCode, rarity, productId, rule }))
    const rarities = [...slot.rarities]
    const run = runs.find(({ region }) => region === parseSetCode(setCode).region)
    if (run) {
      const own = ids.filter(id => id >= run.from && id <= run.to)
      rarities.forEach(rarity => add(rarity, own, own.length === 1 && rarities.length === 1 ? 'order' : 'range'))
      continue
    }
    if (expansion.id in SINGLE_PRINT_EXPANSIONS) {
      rarities.forEach(rarity => add(rarity, ids, ids.length === 1 ? 'only' : 'range'))
      continue
    }
    // Fewer products than rarities: one of them would show another's price.
    if (ids.length < rarities.length) {
      continue
    }
    if (rarities.length < 2) {
      rarities.forEach(rarity => add(rarity, ids, ids.length === 1 ? 'only' : 'range'))
    }
    else if (!settled(slot)) {
      rarities.forEach(rarity => add(rarity, ids, 'range'))
    }
    else {
      const layout = useLayout ? layoutFor(slot.rarities, expansion.id) : undefined
      const pair = pairs.get(slot)
      if (layout) {
        const open = topMisplaced(ids, priceOf) ? ids.slice(LAYOUT_TOP) : []
        layout.forEach((slotRarities, index) => slotRarities.forEach((rarity) => {
          const id = ids[index]!
          if (open.includes(id)) {
            add(rarity, open, 'range')
          }
          else {
            add(rarity, [id], slotRarities.length === 1 ? 'layout' : 'range')
          }
        }))
        continue
      }
      let assigned = pair?.byPrice ?? assignByPrice(ids, rarities, priceOf)
      let rule: MatchRule = 'price'
      const place = pair && orderOf(pair)
      if (pair && place) {
        const byOrder: Assigned = new Map(place === 'last'
          ? [[ids[0]!, pair.low], [ids[1]!, pair.special]]
          : [[ids[0]!, pair.special], [ids[1]!, pair.low]])
        const agrees = assigned.size === 0 || assigned.get(ids[0]!) === byOrder.get(ids[0]!)
        rule = assigned.size === 0 ? 'order' : 'price+order'
        // The order and the prices contradict each other: don't guess.
        assigned = agrees ? byOrder : new Map()
      }
      const openIds = ids.filter(id => !assigned.has(id))
      const taken = new Set(assigned.values())
      assigned.forEach((rarity, id) => add(rarity, [id], rule))
      rarities.filter(rarity => !taken.has(rarity)).forEach(rarity => add(rarity, openIds, 'range'))
    }
    // More products than rarities, or a rarity the catalog doesn't name.
    if (unknownRarity || ids.length > rarities.length) {
      add('', ids, 'range')
    }
  }
  return candidates
}

export async function matchCardmarketProducts(
  printings: Iterable<MatchPrinting>,
  products: MatchProduct[],
  sealed: MatchSealedProduct[],
): Promise<MatchResult> {
  const pace = createPace()
  const { expansions, reprints } = await readExpansions(products, sealed, pace)

  const sets = new Map<string, OurSet>()
  const all: Array<MatchPrinting & { key: string, code: Code }> = []
  for (const printing of printings) {
    await pace()
    const key = cardKey(printing.cardName)
    const code = parseSetCode(printing.setCode)
    const { setName } = printing
    all.push({ ...printing, key, code })
    const set = sets.get(setName) ?? { name: setName, prefixes: new Set(), cards: new Set() }
    set.prefixes.add(code.prefix)
    set.cards.add(key)
    sets.set(setName, set)
  }
  const matched = await matchExpansions(sets, expansions, pace)

  const byExpansion = new Map<number, Map<string, CardInExpansion>>()
  for (const { setName, setCode, cardId, key, code, rarityKey } of all) {
    await pace()
    const expansionId = matched.get(setName)
    if (expansionId === undefined) {
      continue
    }
    const cards = byExpansion.get(expansionId) ?? new Map<string, CardInExpansion>()
    byExpansion.set(expansionId, cards)
    const card = cards.get(key) ?? { codes: new Map() }
    cards.set(key, card)
    const entry = card.codes.get(setCode) ?? { cardId, code, rarities: new Set<string>(), unknownRarity: false, setNames: new Set<string>() }
    card.codes.set(setCode, entry)
    entry.setNames.add(setName)
    const rarity = cardPriceRarity(rarityKey)
    if (rarity) {
      entry.rarities.add(rarity)
    }
    else {
      entry.unknownRarity = true
    }
  }

  const productOf = new Map(products.map(product => [product.id, product]))
  const priceOf = (id: number) => productOf.get(id)?.price ?? null
  const candidates = new Map<string, PriceCandidate>()
  const keep = (candidate: PriceCandidate) => {
    const id = `${candidate.cardId}|${candidate.setCode}|${candidate.rarity}|${candidate.productId}`
    if (!candidates.has(id)) {
      candidates.set(id, candidate)
    }
  }

  /** Set code of a card → the products of each expansion it is in that no listed rarity explains. */
  const unexplained = new Map<string, Map<number, PriceCandidate[]>>()
  for (const [expansionId, cards] of byExpansion) {
    await pace()
    const expansion = expansions.get(expansionId)!
    const found = candidatesOf(expansion, cards, priceOf, RUN_OVERRIDES[expansionId] ?? [])
    for (const candidate of found) {
      keep(candidate)
      const id = `${candidate.cardId}|${candidate.setCode}`
      const byExpansionId = unexplained.get(id) ?? new Map<number, PriceCandidate[]>()
      unexplained.set(id, byExpansionId)
      const list = byExpansionId.get(expansionId) ?? []
      byExpansionId.set(expansionId, candidate.rarity === '' ? [...list, candidate] : list)
    }
    // "MRD-EN001" is also the code of the 2023 reprint: both may be it.
    const originals = new Set<string>()
    for (const candidate of found) {
      if (parseSetCode(candidate.setCode).region === 'EN') {
        originals.add(`${candidate.cardId}|${candidate.setCode}|${candidate.rarity}`)
      }
    }
    for (const [key, { codes }] of cards) {
      for (const [setCode, { cardId, setNames }] of codes) {
        const reprint = [...setNames].map(name => reprints.get(setKey(name))).find(id => id !== undefined && id !== expansionId)
        for (const productId of (reprint !== undefined && expansions.get(reprint)?.cards.get(key)) || []) {
          for (const rarity of ['', ...codes.get(setCode)!.rarities]) {
            if (originals.has(`${cardId}|${setCode}|${rarity}`)) {
              keep({ cardId, setCode, rarity, productId, rule: 'range' })
            }
          }
        }
      }
    }
  }

  // "LC01-EN004" is an Ultra Rare of 2010, and the reprint of 2023 under the
  // same code has a product more than the catalog has rarities: another Ultra
  // Rare. So such products count for the rarities of the other expansion too.
  const rows = [...candidates.values()]
  for (const { cardId, setCode, rarity, productId } of rows) {
    await pace()
    const byExpansionId = unexplained.get(`${cardId}|${setCode}`)
    if (rarity !== '' && byExpansionId && byExpansionId.size > 1) {
      for (const [expansionId, open] of byExpansionId) {
        if (productOf.get(productId)?.expansionId !== expansionId) {
          open.forEach(other => keep({ ...other, rarity, rule: 'range' }))
        }
      }
    }
  }

  const anniversary = new Set(reprints.values())
  return {
    candidates: [...candidates.values()].map((candidate) => {
      const { addedOn, expansionId } = productOf.get(candidate.productId)!
      return { ...candidate, addedOn: addedOn.slice(0, 10), anniversary: anniversary.has(expansionId) }
    }),
    expansions: matched,
  }
}
