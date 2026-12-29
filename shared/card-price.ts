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

/** One of the Cardmarket products a stack's copies may be (ADR 0044). */
export interface CardProduct {
  /** Cardmarket's product id. */
  id: number
  /** Its trend price in euro cents; null = none today. */
  cents: number | null
  /** The day Cardmarket added it (`YYYY-MM-DD`); null = not known. */
  addedOn: string | null
  /** From one of the 25th Anniversary reprints of 2023. */
  anniversary: boolean
}

/**
 * What Cardmarket's list says for every product from before 2015-01-22, when it
 * began to keep the day.
 */
export const PRODUCT_DAY_UNKNOWN = '2007-01-01'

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

/** A product's page on Cardmarket; it redirects from the id to the product. */
export function cardmarketProductUrl(productId: number, locale: AppLocale): string {
  return `${cardmarketHomeUrl(locale)}/Products?idProduct=${productId}`
}

/**
 * An amount of euros as typed or in a URL ("5", "1,5", "0.78") in cents;
 * `null` when it is none. Three digits after the separator are refused, not
 * guessed: "1.234" is a thousand in German.
 */
export function parseEuros(text: string): number | null {
  const match = /^(\d{1,7})(?:[.,](\d{1,2}))?$/.exec(text.trim())
  return match ? Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0')) : null
}
