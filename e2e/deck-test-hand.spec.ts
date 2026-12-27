import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { registerAndLogin, waitForHydration } from './helpers/auth'
import { CARD, CARD_EN } from './helpers/cards'

// The deck editor's test hand (#195). The shuffle is random, so the tests
// check counts and, with the whole deck drawn, the exact copies.
const DARK_MAGICIAN = 46986414
const KURIBOH = 40640057
const POT_OF_GREED = 55144522
const MIRROR_FORCE = 44095762
const STARDUST_DRAGON = 44508094

type DeckCard = [catalogCardId: number, section: 'main' | 'extra' | 'side', quantity: number]

async function openDeck(page: Page, cards: DeckCard[]): Promise<string> {
  const response = await page.request.post('/api/decks', {
    data: {
      name: 'Testhand-Deck',
      cards: cards.map(([catalog_card_id, section, quantity]) => ({ catalog_card_id, section, quantity })),
    },
  })
  expect(response.ok()).toBe(true)
  const { id } = await response.json() as { id: string }
  await page.goto(`/decks/${id}`)
  await waitForHydration(page)
  return id
}

function tiles(dialog: Locator) {
  return dialog.getByTestId('test-hand').getByRole('listitem')
}

async function drawnNames(dialog: Locator) {
  return (await tiles(dialog).getByRole('button').allTextContents()).map(name => name.trim()).sort()
}

test.describe('deck editor test hand (#195)', () => {
  test('draws an opening hand from the Main Deck, one more card and a new hand', async ({ page }) => {
    await registerAndLogin(page)
    await openDeck(page, [
      [DARK_MAGICIAN, 'main', 3],
      [KURIBOH, 'main', 2],
      [POT_OF_GREED, 'main', 1],
      [STARDUST_DRAGON, 'extra', 1],
      [MIRROR_FORCE, 'side', 1],
    ])

    const trigger = page.getByRole('button', { name: 'Testhand', exact: true })
    await trigger.click()
    const dialog = page.getByRole('dialog', { name: 'Testhand' })
    await expect(tiles(dialog)).toHaveCount(5)
    await expect(dialog.getByText('5 Karten auf der Hand · 1 im Deck')).toBeVisible()

    // The sixth card empties the deck: exactly its copies, no Extra or Side Deck card.
    const draw = dialog.getByRole('button', { name: 'Karte ziehen' })
    await draw.click()
    await expect(tiles(dialog)).toHaveCount(6)
    expect(await drawnNames(dialog)).toEqual([
      CARD.darkMagician, CARD.darkMagician, CARD.darkMagician, CARD.kuriboh, CARD.kuriboh, CARD.potOfGreed,
    ])
    await expect(draw).toHaveAttribute('aria-disabled', 'true')
    await expect(draw).toBeFocused()
    await expect(dialog.getByText('Alle 6 Karten sind gezogen. Das Deck ist leer.', { exact: true })).toBeVisible()

    await dialog.getByRole('button', { name: 'Neue Hand' }).click()
    await expect(tiles(dialog)).toHaveCount(5)
    await dialog.getByRole('button', { name: 'Gegner beginnt (6)' }).click()
    await expect(tiles(dialog)).toHaveCount(6)

    // By keyboard: Escape returns to the trigger, Enter opens and deals again.
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(trigger).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(dialog.getByRole('button', { name: 'Neue Hand' })).toBeFocused()
    await dialog.getByRole('button', { name: 'Ich beginne (5)' }).press('Enter')
    await expect(tiles(dialog)).toHaveCount(5)
  })

  test('uses the deck as shown, before a change is saved, and handles a short or empty deck', async ({ page }) => {
    await registerAndLogin(page)
    const deckId = await openDeck(page, [[DARK_MAGICIAN, 'main', 2], [KURIBOH, 'main', 2]])

    const trigger = page.getByRole('button', { name: 'Testhand', exact: true })
    const dialog = page.getByRole('dialog', { name: 'Testhand' })
    await trigger.click()
    await expect(tiles(dialog)).toHaveCount(4)
    await expect(dialog.getByText('Dein Main Deck hat nur 4 Karten. Alle sind auf der Hand.', { exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()

    // Hold the write: the hand comes from the rows on screen, not the server's.
    let releaseWrite: () => void = () => {}
    const held = new Promise<void>((resolve) => {
      releaseWrite = resolve
    })
    await page.route(`**/api/decks/${deckId}/cards`, async (route) => {
      await held
      await route.continue()
    })
    await page.getByRole('button', { name: `Eine Kopie von ${CARD.kuriboh} zum Main Deck hinzufügen` }).click()
    await trigger.click()
    await expect(tiles(dialog)).toHaveCount(5)
    expect(await drawnNames(dialog)).toEqual([
      CARD.darkMagician, CARD.darkMagician, CARD.kuriboh, CARD.kuriboh, CARD.kuriboh,
    ])
    const answered = page.waitForResponse(response => response.url().endsWith(`/api/decks/${deckId}/cards`))
    releaseWrite()
    expect((await answered).ok()).toBe(true)

    await openDeck(page, [])
    await trigger.click()
    await expect(dialog.getByText('Dein Main Deck ist leer.')).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Neue Hand' })).toHaveCount(0)
  })

  test('fits a 390px phone in English and opens a card from the hand', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    // Boxes measured while the dialog still scales in would be too small.
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await registerAndLogin(page)
    expect((await page.request.patch('/api/profile', { data: { locale: 'en' } })).ok()).toBe(true)
    await openDeck(page, [[DARK_MAGICIAN, 'main', 40]])

    await page.getByRole('button', { name: 'Test hand', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Test hand' })
    await expect(tiles(dialog)).toHaveCount(5)

    for (const name of ['Going first (5)', 'Going second (6)', 'Draw a card', 'New hand', 'Close']) {
      const box = await dialog.getByRole('button', { name }).boundingBox()
      expect(box!.height, `${name} height`).toBeGreaterThanOrEqual(44)
    }
    const close = await dialog.getByRole('button', { name: 'Close' }).boundingBox()
    const description = await dialog.getByText('Shuffles your Main Deck').boundingBox()
    expect(description!.x + description!.width).toBeLessThanOrEqual(close!.x)
    // A long hand scrolls inside the dialog; the new card stays in view, and
    // the buttons and the count stay where they are.
    const newHand = dialog.getByRole('button', { name: 'New hand' })
    const before = await newHand.boundingBox()
    for (let drawn = 6; drawn <= 13; drawn++) {
      await dialog.getByRole('button', { name: 'Draw a card' }).click()
      await expect(tiles(dialog)).toHaveCount(drawn)
    }
    await expect(tiles(dialog).last()).toBeInViewport({ ratio: 0.9 })
    await expect(dialog.getByText('13 cards in hand · 27 left in the deck')).toBeInViewport({ ratio: 1 })
    expect(await newHand.boundingBox()).toEqual(before)
    const overflow = await dialog.evaluate(element => [document.documentElement, element, ...element.querySelectorAll('[data-slot="body"]')]
      .map(box => box.scrollWidth - box.clientWidth))
    expect(Math.max(...overflow)).toBeLessThanOrEqual(0)
    // Only the body scrolls, never the dialog around it.
    expect(await dialog.evaluate(element => element.scrollHeight - element.clientHeight)).toBeLessThanOrEqual(1)

    // Tabbing back up the long hand never puts the focused name under the buttons.
    const tile = tiles(dialog).last().getByRole('button')
    await tile.focus()
    const count = dialog.getByText('13 cards in hand · 27 left in the deck')
    for (let index = 11; index >= 0; index--) {
      await page.keyboard.press('Shift+Tab')
      const focused = tiles(dialog).nth(index).getByRole('button')
      await expect(focused).toBeFocused()
      const [name, bar] = [await focused.boundingBox(), await count.boundingBox()]
      expect(name!.y, `card ${index + 1}`).toBeGreaterThanOrEqual(bar!.y + bar!.height)
    }

    // Escape closes only the card and returns to its tile.
    await tile.click()
    const cardDialog = page.getByRole('dialog', { name: CARD_EN.darkMagician })
    await expect(cardDialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(cardDialog).toBeHidden()
    await expect(dialog).toBeVisible()
    await expect(tile).toBeFocused()

    // On a very short screen the buttons don't stick, so a draw must not scroll them away.
    await page.setViewportSize({ width: 390, height: 340 })
    await newHand.click()
    await dialog.getByRole('button', { name: 'Draw a card' }).click()
    await expect(tiles(dialog)).toHaveCount(6)
    await expect(dialog.getByRole('button', { name: 'Draw a card' })).toBeInViewport({ ratio: 1 })
  })
})
