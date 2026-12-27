import { afterEach, describe, expect, it, vi } from 'vitest'
import { DOMWrapper, enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { CardDetailModal, UButton } from '#components'
import DeckTestHand from '~/components/decks/DeckTestHand.vue'
import { setTestLocale } from './fixtures/locale'

// UModal teleports its content to <body>.
function body() {
  return new DOMWrapper(document.body)
}

afterEach(async () => {
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
  await setTestLocale('de')
})

// Unmount before the cleanup above (hooks run in reverse).
enableAutoUnmount(afterEach)

function card(catalogCardId: number, name: string, quantity: number) {
  return {
    catalogCardId,
    name,
    nameDe: null,
    type: 'Effect Monster',
    frameType: 'effect',
    attribute: 'DARK',
    race: 'Fiend',
    level: 4,
    linkval: null,
    atk: 1000,
    def: 1000,
    imageSmall: null,
    quantity,
  }
}

const DECK = [card(1, 'Alpha', 3), card(2, 'Beta', 2), card(3, 'Gamma', 1), card(4, 'Delta', 2)]

/** Swaps every card with itself: the deck keeps its order. */
const keepOrder = (max: number) => max - 1

async function mountClosed(cards = DECK, randomInt: (max: number) => number = keepOrder) {
  const component = await mountSuspended(DeckTestHand, { props: { cards, randomInt } })
  return component
}

async function mountOpen(cards = DECK, randomInt?: (max: number) => number) {
  const component = await mountClosed(cards, randomInt)
  await component.find('button').trigger('click')
  await flushPromises()
  return component
}

function hand() {
  return body().findAll('[data-testid="test-hand"] > li').map(tile => tile.find('button').text())
}

function button(label: string) {
  const found = body().findAll('[role="dialog"] button').find(candidate => candidate.text() === label)
  expect(found, label).toBeTruthy()
  return found!
}

async function click(label: string) {
  await button(label).trigger('click')
  await flushPromises()
}

function dialogText() {
  return body().find('[role="dialog"]').text()
}

describe('DecksDeckTestHand', () => {
  it('is one neutral button until it is opened', async () => {
    const component = await mountClosed()

    expect(component.findAll('button').map(trigger => trigger.text())).toEqual(['Testhand'])
    expect(component.findComponent(UButton).props('color')).toBe('neutral')
    expect(component.find('button').attributes('aria-haspopup')).toBe('dialog')
    expect(body().find('[role="dialog"]').exists()).toBe(false)
  })

  it('deals 5 cards on open, says so and focuses "Neue Hand"', async () => {
    await mountOpen()

    expect(hand()).toEqual(['Alpha', 'Alpha', 'Alpha', 'Beta', 'Beta'])
    expect(dialogText()).toContain('5 Karten auf der Hand · 3 im Deck')
    expect(button('Ich beginne (5)').attributes('aria-pressed')).toBe('true')
    expect(body().find('[role="dialog"] [role="status"]').text())
      .toBe('Neue Hand: Alpha, Alpha, Alpha, Beta, Beta. Noch 3 im Deck.')
    await vi.waitFor(() => {
      expect(document.activeElement?.textContent?.trim()).toBe('Neue Hand')
    })
  })

  it('draws on from the same shuffle until the deck is empty', async () => {
    await mountOpen()

    await click('Karte ziehen')
    expect(hand()).toEqual(['Alpha', 'Alpha', 'Alpha', 'Beta', 'Beta', 'Gamma'])
    expect(body().find('[role="dialog"] [role="status"]').text())
      .toBe('Gezogen: Gamma. 6 Karten auf der Hand, noch 2 im Deck.')
    expect(button('Karte ziehen').attributes('aria-disabled')).toBeUndefined()

    await click('Karte ziehen')
    await click('Karte ziehen')
    const all = ['Alpha', 'Alpha', 'Alpha', 'Beta', 'Beta', 'Gamma', 'Delta', 'Delta']
    expect(hand()).toEqual(all)
    expect(dialogText()).toContain('Alle 8 Karten sind gezogen. Das Deck ist leer.')
    // Focusable, so a keyboard user keeps their place, but it does nothing.
    expect(button('Karte ziehen').attributes('aria-disabled')).toBe('true')
    expect(button('Karte ziehen').attributes('disabled')).toBeUndefined()
    await click('Karte ziehen')
    expect(hand()).toEqual(all)
  })

  it('shuffles again for "Neue Hand" and for the other turn, not for the pressed one', async () => {
    const randomInt = vi.fn(keepOrder)
    await mountOpen(DECK, randomInt)
    const shuffleCalls = randomInt.mock.calls.length

    await click('Karte ziehen')
    expect(randomInt).toHaveBeenCalledTimes(shuffleCalls)

    randomInt.mockImplementation(() => 0)
    await click('Neue Hand')
    expect(randomInt).toHaveBeenCalledTimes(2 * shuffleCalls)
    expect(hand()).toEqual(['Alpha', 'Alpha', 'Beta', 'Beta', 'Gamma'])

    await click('Gegner beginnt (6)')
    expect(hand()).toHaveLength(6)
    expect(button('Gegner beginnt (6)').attributes('aria-pressed')).toBe('true')
    expect(button('Ich beginne (5)').attributes('aria-pressed')).toBe('false')
    expect(randomInt).toHaveBeenCalledTimes(3 * shuffleCalls)

    await click('Gegner beginnt (6)')
    expect(randomInt).toHaveBeenCalledTimes(3 * shuffleCalls)
  })

  it('shows a deck smaller than the hand in full; a row at 0 has no copies', async () => {
    await mountOpen([card(1, 'Alpha', 2), card(2, 'Beta', 0), card(3, 'Gamma', 1)])

    expect(hand()).toEqual(['Alpha', 'Alpha', 'Gamma'])
    expect(dialogText()).toContain('Dein Main Deck hat nur 3 Karten. Alle sind auf der Hand.')
    expect(button('Karte ziehen').attributes('aria-disabled')).toBe('true')
  })

  it('explains an empty Main Deck and offers no draw', async () => {
    await mountOpen([])

    expect(dialogText()).toContain('Dein Main Deck ist leer.')
    expect(body().find('[data-testid="test-hand"]').exists()).toBe(false)
    expect(dialogText()).not.toContain('Neue Hand')
  })

  it('keeps the hand when the deck changes and deals the new rows on the next open', async () => {
    const component = await mountOpen()

    await component.setProps({ cards: [card(9, 'Omega', 5)] })
    expect(hand()).toEqual(['Alpha', 'Alpha', 'Alpha', 'Beta', 'Beta'])

    await body().find('[role="dialog"]').trigger('keydown', { key: 'Escape' })
    await vi.waitFor(() => {
      expect(body().find('[role="dialog"]').exists()).toBe(false)
    })
    await component.find('button').trigger('click')
    await flushPromises()
    expect(hand()).toEqual(['Omega', 'Omega', 'Omega', 'Omega', 'Omega'])
  })

  it('does not announce the last hand again when the deck is empty on reopening', async () => {
    const component = await mountOpen()
    await body().find('[role="dialog"]').trigger('keydown', { key: 'Escape' })
    await vi.waitFor(() => {
      expect(body().find('[role="dialog"]').exists()).toBe(false)
    })

    await component.setProps({ cards: [] })
    await component.find('button').trigger('click')
    await flushPromises()
    expect(dialogText()).toContain('Dein Main Deck ist leer.')
    expect(body().find('[role="dialog"] [role="status"]').text()).toBe('')
  })

  it('opens the card dialog from a tile', async () => {
    vi.stubGlobal('$fetch', vi.fn(() => new Promise(() => {})))
    const component = await mountOpen()

    await body().findAll('[data-testid="test-hand"] button')[3]!.trigger('click')

    const modal = component.findComponent(CardDetailModal)
    expect(modal.props()).toMatchObject({ open: true, cardId: 2, variant: 'deck' })
  })

  it('speaks English', async () => {
    await setTestLocale('en')
    await mountOpen()

    expect(dialogText()).toContain('Test hand')
    expect(dialogText()).toContain('5 cards in hand · 3 left in the deck')
    await click('Going second (6)')
    await click('Draw a card')
    expect(hand()).toHaveLength(7)
    expect(button('New hand').exists()).toBe(true)
  })
})
