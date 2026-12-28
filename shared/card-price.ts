import type { AppLocale } from './locale'

// Cardmarket prices of owned printings (ADR 0043).

/** Short prints are commons: Cardmarket has one product for both. */
export const COMMON_RARITIES = ['c', 'nr', 'sp', 'ssp']

/** The rarity a price is looked up by; `''` without a known rarity. */
export function cardPriceRarity(rarity: string | null): string {
  return rarity && COMMON_RARITIES.includes(rarity) ? 'c' : rarity ?? ''
}

/** What one copy costs. */
export interface CardPrice {
  /** Euro cents: Cardmarket's trend price. */
  cents: number
  /** Several products fit, and this is the cheapest: "from €0.78". */
  from: boolean
}

/** What a group of copies is worth. */
export interface CopiesValue {
  /** Euro cents; a range counts with its lowest price. */
  cents: number
  /** At least one of the copies counts with the lowest price of a range. */
  from: boolean
  /** Copies without a price, not in `cents`. */
  unpriced: number
}

/** Cardmarket's Yu-Gi-Oh! page, the source named next to the prices. */
export function cardmarketHomeUrl(locale: AppLocale): string {
  return `https://www.cardmarket.com/${locale}/YuGiOh`
}
