// Physical and virtual decks (#184, ADR 0036): how many copies of a card a
// physical deck can use, given what the user owns and what the other
// physical decks hold. Nothing is allocated, so overlapping decks all see it.

import { describe, expect, it } from 'vitest'
import { cardAvailability } from '~~/shared/deck-availability'

describe('cardAvailability (#184)', () => {
  it('6 owned, two other decks hold 3 + 3, 3 needed: 0 free, amber, 3 missing', () => {
    expect(cardAvailability(3, 6, 6)).toEqual({ free: 0, notOwned: 0, inOtherDecks: 3, missing: 3, state: 'in_other_decks' })
  })

  it('4 owned, another deck holds 3, 3 needed: 1 free, amber, 2 missing', () => {
    expect(cardAvailability(3, 4, 3)).toEqual({ free: 1, notOwned: 0, inOtherDecks: 2, missing: 2, state: 'in_other_decks' })
  })

  it('2 owned, another deck holds 3, 3 needed: red, 1 not owned and 2 in other decks', () => {
    expect(cardAvailability(3, 2, 3)).toEqual({ free: 0, notOwned: 1, inOtherDecks: 2, missing: 3, state: 'not_owned' })
  })

  it('none owned, another deck holds 3, 3 needed: red, all 3 not owned', () => {
    expect(cardAvailability(3, 0, 3)).toEqual({ free: 0, notOwned: 3, inOtherDecks: 0, missing: 3, state: 'not_owned' })
  })

  it('6 owned, another deck holds 3, 3 needed: 3 free, ok', () => {
    expect(cardAvailability(3, 6, 3)).toEqual({ free: 3, notOwned: 0, inOtherDecks: 0, missing: 0, state: 'ok' })
  })

  it('overcommitted: 3 owned, other decks hold 5, 1 needed: 0 free, amber', () => {
    expect(cardAvailability(1, 3, 5)).toEqual({ free: 0, notOwned: 0, inOtherDecks: 1, missing: 1, state: 'in_other_decks' })
  })

  it('needs nothing when 0 are needed, however many are held', () => {
    expect(cardAvailability(0, 3, 5)).toEqual({ free: 0, notOwned: 0, inOtherDecks: 0, missing: 0, state: 'ok' })
    expect(cardAvailability(0, 0, 0)).toEqual({ free: 0, notOwned: 0, inOtherDecks: 0, missing: 0, state: 'ok' })
  })

  it('with nothing held elsewhere, it is the shortfall of a deck before #184', () => {
    expect(cardAvailability(3, 2, 0)).toEqual({ free: 2, notOwned: 1, inOtherDecks: 0, missing: 1, state: 'not_owned' })
    expect(cardAvailability(2, 2, 0)).toEqual({ free: 2, notOwned: 0, inOtherDecks: 0, missing: 0, state: 'ok' })
  })
})
