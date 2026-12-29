import { describe, expect, it } from 'vitest'
import { missingCards, wishedCopies, wishlistQuantity } from '~/utils/deck-shortfall'
import { MAX_WISHLIST_QUANTITY } from '~~/shared/sharing'

const DARK_MAGICIAN = 46986414
const STARDUST = 44508094
const KURIBOH = 40640057

function row(catalogCardId: number, name: string, quantity: number, owned: number, nameDe: string | null = null) {
  return { catalogCardId, name, nameDe, quantity, owned }
}

describe('missingCards (#178)', () => {
  it('lists the cards the deck has more copies of than owned, in deck order', () => {
    const missing = missingCards({
      main: [row(DARK_MAGICIAN, 'Dark Magician', 3, 2, 'Dunkler Magier'), row(1, 'Pot of Greed', 1, 4)],
      extra: [row(STARDUST, 'Stardust Dragon', 1, 0)],
      side: [],
    })

    expect(missing).toEqual([
      { catalogCardId: DARK_MAGICIAN, name: 'Dark Magician', nameDe: 'Dunkler Magier', missing: 1, wishlisted: false },
      { catalogCardId: STARDUST, name: 'Stardust Dragon', nameDe: null, missing: 1, wishlisted: false },
    ])
  })

  it('sums a card\'s copies over Main, Extra and Side', () => {
    const missing = missingCards({
      main: [row(KURIBOH, 'Kuriboh', 2, 1)],
      extra: [],
      side: [row(KURIBOH, 'Kuriboh', 2, 1)],
    })

    expect(missing).toEqual([{ catalogCardId: KURIBOH, name: 'Kuriboh', nameDe: null, missing: 3, wishlisted: false }])
  })

  it('leaves out a card whose copies are covered only over the whole deck', () => {
    expect(missingCards({
      main: [row(KURIBOH, 'Kuriboh', 1, 2)],
      extra: [],
      side: [row(KURIBOH, 'Kuriboh', 1, 2)],
    })).toEqual([])
  })

  it('marks the cards already on the wishlist', () => {
    const missing = missingCards(
      {
        main: [row(DARK_MAGICIAN, 'Dark Magician', 3, 0)],
        extra: [row(STARDUST, 'Stardust Dragon', 1, 0)],
        side: [],
      },
      id => id === STARDUST,
    )

    expect(missing.map(card => [card.catalogCardId, card.wishlisted])).toEqual([[DARK_MAGICIAN, false], [STARDUST, true]])
  })

  it('is empty for an empty deck', () => {
    expect(missingCards({ main: [], extra: [], side: [] })).toEqual([])
  })
})

describe('missingCards in physical and virtual decks (#184, ADR 0036)', () => {
  function heldRow(catalogCardId: number, name: string, quantity: number, owned: number, heldElsewhere: number) {
    return { ...row(catalogCardId, name, quantity, owned), heldElsewhere }
  }

  it('counts the copies other physical decks hold as missing: needed minus free', () => {
    const missing = missingCards({
      main: [
        // 6 owned, 6 held by two other decks: all 3 missing.
        heldRow(DARK_MAGICIAN, 'Dark Magician', 3, 6, 6),
        // 4 owned, 3 held: 1 free, 2 missing.
        heldRow(KURIBOH, 'Kuriboh', 3, 4, 3),
        // 6 owned, 3 held: 3 free, nothing missing.
        heldRow(1, 'Pot of Greed', 3, 6, 3),
      ],
      extra: [heldRow(STARDUST, 'Stardust Dragon', 1, 0, 0)],
      side: [],
    })

    expect(missing.map(card => [card.name, card.missing])).toEqual([
      ['Dark Magician', 3],
      ['Kuriboh', 2],
      ['Stardust Dragon', 1],
    ])
  })

  it('sums the copies over the sections before taking the free ones off', () => {
    const missing = missingCards({
      main: [heldRow(KURIBOH, 'Kuriboh', 2, 4, 3)],
      extra: [],
      side: [heldRow(KURIBOH, 'Kuriboh', 1, 4, 3)],
    })

    expect(missing).toEqual([{ catalogCardId: KURIBOH, name: 'Kuriboh', nameDe: null, missing: 2, wishlisted: false }])
  })

  it('misses nothing in a virtual deck', () => {
    expect(missingCards({
      main: [heldRow(DARK_MAGICIAN, 'Dark Magician', 3, 0, 6)],
      extra: [],
      side: [],
    }, () => false, false)).toEqual([])
  })
})

describe('wishlistQuantity', () => {
  it('wishes for the shortfall, at least one and at most the cap', () => {
    expect(wishlistQuantity(0)).toBe(1)
    expect(wishlistQuantity(2)).toBe(2)
    expect(wishlistQuantity(MAX_WISHLIST_QUANTITY + 5)).toBe(MAX_WISHLIST_QUANTITY)
  })
})

describe('wishedCopies (#241)', () => {
  const missing = (count: number, wishlisted: boolean) =>
    ({ catalogCardId: KURIBOH, name: 'Kuriboh', nameDe: null, missing: count, wishlisted })

  it('wishes for the shortfall of a card not on the wishlist', () => {
    expect(wishedCopies(missing(2, false))).toEqual({ from: 0, to: 2, toAdd: 2 })
    // An entry removed since: the old quantity doesn't count.
    expect(wishedCopies(missing(2, false), 3)).toEqual({ from: 0, to: 2, toAdd: 2 })
  })

  it('raises a lower wish and never lowers a higher one', () => {
    expect(wishedCopies(missing(3, true), 1)).toEqual({ from: 1, to: 3, toAdd: 2 })
    expect(wishedCopies(missing(3, true), 3)).toEqual({ from: 3, to: 3, toAdd: 0 })
    expect(wishedCopies(missing(1, true), 4)).toEqual({ from: 4, to: 4, toAdd: 0 })
  })

  it('stays under the cap, and takes an unknown wish for one copy', () => {
    expect(wishedCopies(missing(MAX_WISHLIST_QUANTITY + 5, true), 98)).toEqual({ from: 98, to: MAX_WISHLIST_QUANTITY, toAdd: 1 })
    expect(wishedCopies(missing(2, true))).toEqual({ from: 1, to: 2, toAdd: 1 })
  })
})
