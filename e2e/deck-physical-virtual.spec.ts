import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { registerAndLogin, waitForHydration } from './helpers/auth'
import { CARD } from './helpers/cards'

// #184, ADR 0036: a physical deck holds on to its copies, so other physical
// decks see fewer free copies; a virtual deck ignores the inventory. Nothing
// is allocated: every overlapping physical deck turns amber.
const DARK_MAGICIAN = 46986414
const KURIBOH = 40640057
const STARDUST_DRAGON = 44508094

interface WishlistItem { catalogCardId: number, quantity: number }

async function seedInventory(page: Page, cards: Array<[number, number]>) {
  for (const [catalogCardId, quantity] of cards) {
    const response = await page.request.post('/api/inventory', { data: { catalog_card_id: catalogCardId, quantity } })
    expect(response.ok()).toBe(true)
  }
}

async function createDeck(page: Page, name: string, cards: Array<{ catalog_card_id: number, section: string, quantity: number }>): Promise<string> {
  const response = await page.request.post('/api/decks', { data: { name, cards } })
  expect(response.ok()).toBe(true)
  return (await response.json() as { id: string }).id
}

/**
 * 6 Dunkler Magier and 4 Kuriboh owned. Deck A: 3 Dunkler Magier. Deck B: 3
 * Dunkler Magier, 3 Kuriboh. Deck C: 3 Dunkler Magier, 3 Kuriboh and a
 * Sternenstaubdrache nobody owns.
 */
async function seedOverlappingDecks(page: Page) {
  await seedInventory(page, [[DARK_MAGICIAN, 6], [KURIBOH, 4]])
  const deckA = await createDeck(page, 'Deck A', [{ catalog_card_id: DARK_MAGICIAN, section: 'main', quantity: 3 }])
  const deckB = await createDeck(page, 'Deck B', [
    { catalog_card_id: DARK_MAGICIAN, section: 'main', quantity: 3 },
    { catalog_card_id: KURIBOH, section: 'main', quantity: 3 },
  ])
  const deckC = await createDeck(page, 'Deck C', [
    { catalog_card_id: DARK_MAGICIAN, section: 'main', quantity: 3 },
    { catalog_card_id: KURIBOH, section: 'main', quantity: 3 },
    { catalog_card_id: STARDUST_DRAGON, section: 'extra', quantity: 1 },
  ])
  return { deckA, deckB, deckC }
}

function deckRow(page: Page, name: string, section: string) {
  return page.locator('main li').filter({ has: page.getByRole('spinbutton', { name: `Anzahl von ${name} im ${section}` }) })
}

function availability(page: Page, name: string, section = 'Main Deck') {
  return deckRow(page, name, section).getByTestId('row-availability')
}

function deckTile(page: Page, name: string) {
  return page.getByRole('listitem').filter({ has: page.getByRole('link', { name, exact: true }) })
}

async function pickDeckType(page: Page, option: 'Physisch' | 'Virtuell') {
  const saved = page.waitForResponse(response => response.request().method() === 'PATCH' && /\/api\/decks\/[^/]+$/.test(response.url()))
  await page.getByRole('combobox', { name: 'Physisches oder virtuelles Deck' }).click()
  await page.getByRole('option', { name: option, exact: true }).click()
  expect((await saved).ok()).toBe(true)
}

async function noHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)
}

test.describe('physical and virtual decks', () => {
  test('overlapping physical decks turn amber, a virtual deck frees its copies', async ({ page }) => {
    test.setTimeout(90_000)
    await registerAndLogin(page)
    const { deckC } = await seedOverlappingDecks(page)

    // --- Deck C: amber where other decks hold the copies, red where none are owned
    await page.goto(`/decks/${deckC}`)
    await waitForHydration(page)

    const magician = availability(page, CARD.darkMagician)
    // The deck list is in the button's text for screen readers (sr-only).
    await expect(magician).toHaveText('6 im Besitz · 0 frei 3 benötigt Verwendet in: Deck A (3), Deck B (3)')
    await expect(magician).toHaveAttribute('data-availability', 'in_other_decks')
    const kuriboh = availability(page, CARD.kuriboh)
    await expect(kuriboh).toHaveText('4 im Besitz · 1 frei 3 benötigt Verwendet in: Deck B (3)')
    await expect(kuriboh).toHaveAttribute('data-availability', 'in_other_decks')
    const stardust = availability(page, CARD.stardustDragon, 'Extra Deck')
    await expect(stardust).toHaveText('0 im Besitz · 0 frei 1 benötigt')
    await expect(stardust).toHaveAttribute('data-availability', 'not_owned')

    // --- Which decks hold the copies: on hover, and on keyboard focus
    const heldBy = page.getByTestId('row-held-by')
    await magician.hover()
    await expect(heldBy).toBeVisible()
    await expect(heldBy).toContainText('Dieses Deck braucht 3.')
    await expect(heldBy).toContainText('Verwendet in:')
    await expect(heldBy.getByRole('listitem')).toHaveText(['Deck A 3', 'Deck B 3'])
    await page.mouse.move(0, 0)
    await expect(heldBy).toBeHidden()

    await kuriboh.focus()
    await expect(heldBy).toBeVisible()
    await expect(heldBy.getByRole('listitem')).toHaveText(['Deck B 3'])
    await expect(kuriboh).toContainText('Verwendet in: Deck B (3)')
    await page.keyboard.press('Tab')
    await expect(heldBy).toBeHidden()

    // --- The overview: red for not owned, amber for in other decks
    await page.goto('/decks')
    await waitForHydration(page)
    await expect(deckTile(page, 'Deck A').locator('[data-status]')).toHaveText(['3 in anderen Decks'])
    await expect(deckTile(page, 'Deck B').locator('[data-status]')).toHaveText(['5 in anderen Decks'])
    await expect(deckTile(page, 'Deck C').locator('[data-status]')).toHaveText(['1 fehlt im Besitz', '5 in anderen Decks'])

    // --- Deck C virtual: its counts go, and A and B get their copies back
    await page.goto(`/decks/${deckC}`)
    await waitForHydration(page)
    await pickDeckType(page, 'Virtuell')
    await expect(page.getByTestId('virtual-deck-hint')).toContainText('Dieses Deck ist virtuell')
    await expect(page.getByTestId('row-availability')).toHaveCount(0)
    await expect(page.locator('main')).not.toContainText('im Besitz ·')
    await page.getByRole('button', { name: 'Weitere Aktionen' }).click()
    await expect(page.getByRole('menuitem', { name: 'Fehlende Karten auf die Wunschliste' })).toBeDisabled()
    await page.keyboard.press('Escape')

    await page.goto('/decks')
    await waitForHydration(page)
    await expect(deckTile(page, 'Deck A').locator('[data-status]')).toHaveText(['Alle Karten im Besitz'])
    await expect(deckTile(page, 'Deck B').locator('[data-status]')).toHaveText(['Alle Karten im Besitz'])
    await expect(deckTile(page, 'Deck C').locator('[data-status]')).toHaveText(['Virtuell'])

    // --- Back to physical, from the banner: amber again
    await page.goto(`/decks/${deckC}`)
    await waitForHydration(page)
    await page.getByTestId('virtual-deck-hint').getByRole('button', { name: 'Auf Physisch stellen' }).click()
    await expect(page.getByTestId('virtual-deck-hint')).toBeHidden()
    await expect(availability(page, CARD.darkMagician)).toContainText('6 im Besitz · 0 frei 3 benötigt')
    await expect(page.getByRole('combobox', { name: 'Physisches oder virtuelles Deck' })).toContainText('Physisch')

    // --- Missing cards to the wishlist: copies held elsewhere count as missing
    await page.getByRole('button', { name: 'Weitere Aktionen' }).click()
    await page.getByRole('menuitem', { name: 'Fehlende Karten auf die Wunschliste' }).click()
    const dialog = page.getByRole('dialog', { name: 'Fehlende Karten auf die Wunschliste' })
    const list = dialog.getByRole('list', { name: 'Fehlende Karten' })
    await expect(list.getByRole('listitem')).toHaveCount(3)
    await expect(list.getByRole('listitem').filter({ hasText: CARD.darkMagician })).toContainText('3 fehlen')
    await expect(list.getByRole('listitem').filter({ hasText: CARD.kuriboh })).toContainText('2 fehlen')
    await expect(list.getByRole('listitem').filter({ hasText: CARD.stardustDragon })).toContainText('1 fehlt')
    await dialog.getByRole('button', { name: '3 Karten auf die Wunschliste' }).click()
    await expect(dialog).toBeHidden()

    const response = await page.request.get('/api/wishlist')
    const items = (await response.json() as { items: WishlistItem[] }).items
    expect(items.map(item => [item.catalogCardId, item.quantity]).sort()).toEqual([
      [DARK_MAGICIAN, 3],
      [KURIBOH, 2],
      [STARDUST_DRAGON, 1],
    ].sort())
  })

  test('a duplicate starts virtual: the menu, a toast and the banner say so', async ({ page }) => {
    await registerAndLogin(page)
    await seedOverlappingDecks(page)

    await page.goto('/decks')
    await waitForHydration(page)
    await page.getByRole('button', { name: 'Optionen für Deck A' }).click()
    const duplicate = page.getByRole('menuitem', { name: /Duplizieren/ })
    await expect(duplicate).toContainText('Die Kopie startet virtuell')
    await duplicate.click()

    await expect(page.getByText('Deck dupliziert').first()).toBeVisible()
    await expect(page.getByText('Die Kopie ist virtuell: Sie hält keine Karten, bis du sie im Deckbuilder auf Physisch stellst.').first()).toBeVisible()
    await expect(deckTile(page, 'Deck A (Kopie)').locator('[data-status]')).toHaveText(['Virtuell'])
    // The source keeps its pill: the copy holds nothing.
    await expect(deckTile(page, 'Deck A').locator('[data-status]')).toHaveText(['3 in anderen Decks'])

    await page.getByRole('button', { name: 'Kopie öffnen' }).click()
    await expect(page).toHaveURL(/\/decks\/[0-9a-f-]{36}$/)
    await expect(page.getByRole('heading', { name: 'Deck A (Kopie)' })).toBeVisible()
    await expect(page.getByTestId('virtual-deck-hint')).toContainText('Duplikate starten virtuell')
    await expect(page.getByTestId('row-availability')).toHaveCount(0)
  })
})

test.describe('physical and virtual decks on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test('the counts, the deck type select and the pills fit without horizontal scrolling', async ({ page }) => {
    await registerAndLogin(page)
    const { deckC } = await seedOverlappingDecks(page)

    await page.goto(`/decks/${deckC}`)
    await waitForHydration(page)
    await expect(availability(page, CARD.darkMagician)).toContainText('6 im Besitz · 0 frei 3 benötigt')
    await expect(page.getByRole('combobox', { name: 'Physisches oder virtuelles Deck' })).toBeVisible()
    await noHorizontalScroll(page)

    // A tap opens the deck list too.
    await availability(page, CARD.darkMagician).tap()
    await expect(page.getByTestId('row-held-by')).toBeVisible()
    await noHorizontalScroll(page)

    await page.goto('/decks')
    await waitForHydration(page)
    await expect(deckTile(page, 'Deck C').locator('[data-status]')).toHaveText(['1 fehlt im Besitz', '5 in anderen Decks'])
    await noHorizontalScroll(page)
  })
})
