/**
 * Links to a card's page on Cardmarket (#185) and text for its wants lists
 * (#241). Pure: built from the English catalog name only, with no request to
 * Cardmarket.
 *
 * Cardmarket's card pages live at `/<lang>/YuGiOh/Cards/<slug>`. The slug
 * rule is derived from Cardmarket's own URLs:
 *
 * 1. German umlauts are spelled out (`ä` → `ae`, `ß` → `ss`), other accents
 *    lose their marks (`é` → `e`);
 * 2. everything but ASCII letters, digits, spaces and hyphens goes
 *    ("Magician's Rod" → "Magicians Rod", "D.D. Crow" → "DD Crow");
 * 3. each run of spaces and hyphens that contains a space becomes one hyphen
 *    ("Fire Formation - Tenki" → "Fire-Formation-Tenki"); a hyphen between
 *    letters stays ("Blue-Eyes").
 *
 * Cardmarket names some cards differently (about 0.3% of TCG cards, more of
 * the OCG-only ones); those links land on its not-found page.
 *
 * The link goes to the card, never to a printing, even where a stack knows
 * its set code and rarity (ADR 0034): Cardmarket's product URLs carry its own
 * version counter (`-V<n>-<Rarity>`), which depends on artwork and variant;
 * its expansion slugs don't follow the set names; and the card page's rarity
 * filter is a form with internal ids, not a query parameter.
 */
import type { AppLocale } from './locale'

const UMLAUTS: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue', ß: 'ss' }

/** Cardmarket's card-page slug for an English card name; `''` when nothing is left. */
export function cardmarketSlug(name: string): string {
  return name
    .replace(/[äöüÄÖÜß]/g, ch => UMLAUTS[ch]!)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^A-Za-z0-9 -]/g, '')
    .trim()
    .replace(/[ -]* [ -]*/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** The card's Cardmarket page in `locale`; Cardmarket's search for `name` when it has no slug. */
export function cardmarketCardUrl(name: string, locale: AppLocale): string {
  const game = `https://www.cardmarket.com/${locale === 'de' ? 'de' : 'en'}/YuGiOh`
  const slug = cardmarketSlug(name)
  return slug
    ? `${game}/Cards/${slug}`
    : `${game}/Products/Search?searchString=${encodeURIComponent(name)}`
}

/** Entries one Cardmarket wants list holds (https://help.cardmarket.com/en/wants-list). */
export const CARDMARKET_WANTS_LIST_MAX = 150

/**
 * The text for Cardmarket's "add a decklist to wants" (#241): one card per
 * line, amount first ("1 Dark Magician"), as in
 * https://help.cardmarket.com/en/how-to-add-a-ygo-decklist-to-wants. Without
 * a version or an expansion a line means any printing.
 */
export function cardmarketWantsText(wants: ReadonlyArray<{ quantity: number, name: string }>): string {
  return wants.map(want => `${want.quantity} ${want.name}`).join('\n')
}
