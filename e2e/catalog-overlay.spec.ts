import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { registerAndLogin, waitForHydration } from './helpers/auth'
import { CARD } from './helpers/cards'

// The catalog's card overlay (#148): `?card=` history like the inventory's,
// "Zum Deck", and a grid that stays while a search loads.

// Passcode from the seeded E2E catalog fixture (server/db/fixtures/catalog-fixture.ts).
const DARK_MAGICIAN = 46986414

async function searchCatalog(page: Page, text: string) {
  const searched = page.waitForResponse(response =>
    response.url().includes(`/api/catalog/cards?q=${encodeURIComponent(text.split(' ')[0]!)}`))
  await page.getByLabel('Karten suchen').fill(text)
  await searched
}

async function deckQuantity(page: Page, deckId: string): Promise<number | undefined> {
  const response = await page.request.get(`/api/decks/${deckId}`)
  const deck = await response.json() as { sections: { main: Array<{ catalogCardId: number, quantity: number }> } }
  return deck.sections.main.find(row => row.catalogCardId === DARK_MAGICIAN)?.quantity
}

// "Karte hinzufügen" from the catalog: sets the quantity, saves, waits for the dialog to close.
async function saveAddDialog(page: Page, quantity: number) {
  const dialog = page.getByRole('dialog', { name: 'Karte hinzufügen' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('spinbutton', { name: 'Anzahl' }).fill(String(quantity))
  const saved = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/api/inventory'))
  await dialog.getByRole('button', { name: 'Hinzufügen', exact: true }).click()
  expect((await saved).ok()).toBe(true)
  await expect(dialog).toBeHidden()
}

test.describe('catalog card overlay', () => {
  test('Back closes the overlay, Forward opens it again (#148)', async ({ page }) => {
    await registerAndLogin(page)

    await page.goto('/')
    await waitForHydration(page)
    await page.goto('/catalog')
    await waitForHydration(page)
    await searchCatalog(page, 'Dark Magician')

    await page.getByRole('button', { name: CARD.darkMagician, exact: true }).click()
    const detail = page.getByRole('dialog', { name: CARD.darkMagician })
    await expect(detail).toBeVisible()
    await expect(page).toHaveURL(new RegExp(`card=${DARK_MAGICIAN}`))

    await page.goBack()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page).toHaveURL(/\/catalog\?q=Dark/)
    await expect(page).not.toHaveURL(/card=/)

    await page.goForward()
    await expect(detail).toBeVisible()

    // Closing goes back to the entry without the card: still the catalog…
    await page.keyboard.press('Escape')
    await expect(detail).toBeHidden()
    await expect(page).toHaveURL(/\/catalog\?q=Dark/)
    await expect(page).not.toHaveURL(/card=/)
    // …and no duplicate entry is left: Back leaves the catalog.
    await page.goBack()
    await expect(page).toHaveURL(/\/$/)

    // A deep link closes onto the catalog itself.
    await page.goto(`/catalog?card=${DARK_MAGICIAN}`)
    await waitForHydration(page)
    await expect(detail).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(detail).toBeHidden()
    await expect(page).toHaveURL(/\/catalog$/)
  })

  test('"Zum Deck" adds a copy and links to the deck (#148)', async ({ page }) => {
    await registerAndLogin(page)
    const created = await page.request.post('/api/decks', { data: { name: 'Katalog-Deck' } })
    expect(created.ok()).toBe(true)
    const deckId = (await created.json() as { id: string }).id

    await page.goto(`/catalog?card=${DARK_MAGICIAN}`)
    await waitForHydration(page)
    const detail = page.getByRole('dialog', { name: CARD.darkMagician })
    await expect(detail).toBeVisible()

    for (const expected of [1, 2]) {
      await detail.getByRole('button', { name: 'Zum Deck' }).click()
      // One flat menu: the section (Main Deck preselected), then the deck.
      await expect(page.getByRole('menuitemcheckbox', { name: 'Main Deck' })).toHaveAttribute('aria-checked', 'true')
      const saved = page.waitForResponse(response =>
        response.request().method() === 'PUT' && response.url().includes(`/api/decks/${deckId}/cards`))
      await page.getByRole('menuitem', { name: 'Katalog-Deck' }).click()
      expect((await saved).ok()).toBe(true)

      await expect(page.getByText('Zu „Katalog-Deck“ hinzugefügt').first()).toBeVisible()
      await expect(page.getByText(`${CARD.darkMagician}: jetzt ${expected}× im Main Deck.`, { exact: true })).toBeVisible()
      expect(await deckQuantity(page, deckId)).toBe(expected)
    }

    // Choosing the Side Deck keeps the menu open for the deck.
    await detail.getByRole('button', { name: 'Zum Deck' }).click()
    await page.getByRole('menuitemcheckbox', { name: 'Side Deck' }).click()
    await expect(page.getByRole('menuitemcheckbox', { name: 'Side Deck' })).toHaveAttribute('aria-checked', 'true')
    const savedSide = page.waitForResponse(response =>
      response.request().method() === 'PUT' && response.url().includes(`/api/decks/${deckId}/cards`))
    await page.getByRole('menuitem', { name: 'Katalog-Deck' }).click()
    expect((await savedSide).ok()).toBe(true)
    await expect(page.getByText(`${CARD.darkMagician}: jetzt 1× im Side Deck.`, { exact: true })).toBeVisible()

    // The toasts stay in the accessibility tree while the overlay is open
    // (app.vue's toast host), so the action is found by its role.
    await expect(detail).toBeVisible()
    await page.getByRole('link', { name: 'Deck öffnen' }).first().click()
    await expect(page).toHaveURL(`/decks/${deckId}`)
    await expect(page.getByRole('heading', { level: 1, name: 'Katalog-Deck' })).toBeVisible()
    // Closing the overlay on the way out doesn't navigate back to the catalog.
    await page.waitForTimeout(500)
    await expect(page).toHaveURL(`/decks/${deckId}`)
  })

  test('the owned count rises after "Zum Inventar" (#187)', async ({ page }) => {
    await registerAndLogin(page)
    await page.goto('/catalog')
    await waitForHydration(page)
    await searchCatalog(page, 'Dark Magician')

    // A fresh account owns nothing: no count, but the tile keeps its size.
    const tile = page.getByRole('article', { name: CARD.darkMagician, exact: true })
    await expect(tile.getByRole('button', { name: 'Zum Inventar' })).toBeVisible()
    await expect(tile.getByTestId('owned-count')).toHaveCount(0)
    await expect(tile.getByText(/Besitz/)).toHaveCount(0)
    const emptyHeight = (await tile.boundingBox())!.height

    // Two copies of one printing.
    const seeded = await page.request.post('/api/inventory', { data: { catalog_card_id: DARK_MAGICIAN, quantity: 2, set_code: 'SDY-006' } })
    expect(seeded.ok()).toBe(true)
    await page.reload()
    await waitForHydration(page)
    await expect(tile.getByTestId('owned-count')).toHaveText('Besitz: 2')
    expect((await tile.boundingBox())!.height).toBe(emptyHeight)

    // "Zum Inventar" on the tile adds a second stack (no printing): the sum, without a reload.
    await tile.getByRole('button', { name: 'Zum Inventar' }).click()
    await saveAddDialog(page, 1)
    await expect(tile.getByTestId('owned-count')).toHaveText('Besitz: 3')
    expect((await tile.boundingBox())!.height).toBe(emptyHeight)

    // The overlay shows the same count above its "Zum Inventar" and updates in place.
    await page.getByRole('button', { name: CARD.darkMagician, exact: true }).click()
    const detail = page.getByRole('dialog', { name: CARD.darkMagician })
    await expect(detail.getByTestId('owned-count')).toHaveText('Besitz: 3')
    await detail.getByRole('button', { name: 'Zum Inventar' }).click()
    await saveAddDialog(page, 2)
    await expect(detail).toBeVisible()
    await expect(detail.getByTestId('owned-count')).toHaveText('Besitz: 5')
    await page.keyboard.press('Escape')
    await expect(detail).toBeHidden()
    await expect(tile.getByTestId('owned-count')).toHaveText('Besitz: 5')

    // The deck builder counts the same copies.
    const created = await page.request.post('/api/decks', { data: { name: 'Besitz-Deck', cards: [{ catalog_card_id: DARK_MAGICIAN, section: 'main', quantity: 1 }] } })
    expect(created.ok()).toBe(true)
    const deckId = (await created.json() as { id: string }).id
    await page.goto(`/decks/${deckId}`)
    await waitForHydration(page)
    await page.locator('main li').getByRole('button', { name: CARD.darkMagician, exact: true }).first().click()
    await expect(page.getByRole('dialog', { name: CARD.darkMagician }).getByText(/Besitz: 5\b/)).toBeVisible()

    // A deep link to the card shows its count in the overlay.
    await page.goto(`/catalog?card=${DARK_MAGICIAN}`)
    await waitForHydration(page)
    await expect(detail.getByTestId('owned-count')).toHaveText('Besitz: 5')
  })

  test('the owned count opens the card\'s panel in the inventory', async ({ page }) => {
    await registerAndLogin(page)
    await page.goto('/catalog')
    await waitForHydration(page)
    await searchCatalog(page, 'Dark Magician')

    // Nothing owned: no count, no link.
    const tile = page.getByRole('article', { name: CARD.darkMagician, exact: true })
    await expect(tile.getByRole('button', { name: 'Zum Inventar' })).toBeVisible()
    await expect(tile.getByRole('link', { name: /Besitz/ })).toHaveCount(0)

    // Two copies in "Box 1", one without a collection.
    const box = await page.request.post('/api/collections', { data: { name: 'Box 1' } })
    expect(box.ok()).toBe(true)
    const boxId = (await box.json() as { id: string }).id
    for (const data of [{ collection_id: boxId, quantity: 2 }, { quantity: 1 }]) {
      const seeded = await page.request.post('/api/inventory', { data: { catalog_card_id: DARK_MAGICIAN, ...data } })
      expect(seeded.ok()).toBe(true)
    }
    await page.reload()
    await waitForHydration(page)

    const tileLink = tile.getByRole('link', { name: /Besitz: 3/ })
    await expect(tileLink).toHaveAttribute('href', `/inventory?card=${DARK_MAGICIAN}`)
    await tileLink.click()

    // The inventory's panel with every row of the card.
    await expect(page).toHaveURL(`/inventory?card=${DARK_MAGICIAN}`)
    const panel = page.getByRole('dialog', { name: CARD.darkMagician })
    await expect(panel.getByRole('heading', { name: 'Im Inventar' })).toBeVisible()
    await expect(panel.getByRole('spinbutton', { name: 'Anzahl in Ohne Sammlung' })).toHaveValue('1')
    await expect(panel.getByRole('spinbutton', { name: 'Anzahl in Box 1' })).toHaveValue('2')
    await expect(panel.getByText('×3 ges.')).toBeVisible()

    // Closing stays in the inventory; Back returns to the catalog.
    await page.keyboard.press('Escape')
    await expect(panel).toBeHidden()
    await expect(page).toHaveURL('/inventory?view=list')
    await page.goBack()
    await expect(page).toHaveURL(/\/catalog\?q=Dark/)
    await expect(tileLink).toBeVisible()

    // The same link in the card overlay; Back opens the overlay again.
    await tile.getByRole('button', { name: CARD.darkMagician, exact: true }).click()
    const detail = page.getByRole('dialog', { name: CARD.darkMagician })
    await expect(page).toHaveURL(new RegExp(`/catalog\\?.*card=${DARK_MAGICIAN}`))
    await detail.getByRole('link', { name: /Besitz: 3/ }).click()
    await expect(page).toHaveURL(`/inventory?card=${DARK_MAGICIAN}`)
    await expect(panel.getByRole('spinbutton', { name: 'Anzahl in Box 1' })).toHaveValue('2')
    await page.goBack()
    await expect(page).toHaveURL(new RegExp(`/catalog\\?.*card=${DARK_MAGICIAN}`))
    await expect(detail.getByRole('link', { name: /Besitz: 3/ })).toBeVisible()
  })

  test('the grid stays, dimmed, while a search loads (#148)', async ({ page }) => {
    await registerAndLogin(page)
    await page.goto('/catalog')
    await waitForHydration(page)
    await searchCatalog(page, 'Dark Magician')
    const tile = page.getByRole('button', { name: CARD.darkMagician, exact: true })
    await expect(tile).toBeVisible()

    // Hold the next search back until the checks below are done.
    let release!: () => void
    const released = new Promise<void>((resolve) => {
      release = resolve
    })
    await page.route('**/api/catalog/cards?q=Kuriboh*', async (route) => {
      await released
      await route.continue()
    })

    const searched = page.waitForResponse(response => response.url().includes('/api/catalog/cards?q=Kuriboh'))
    await page.getByLabel('Karten suchen').fill('Kuriboh')
    const results = page.getByTestId('catalog-results')
    await expect(results).toHaveAttribute('aria-busy', 'true')
    await expect(tile).toBeVisible()

    release()
    await searched
    await expect(results).not.toHaveAttribute('aria-busy', 'true')
    await expect(page.getByRole('button', { name: CARD.kuriboh, exact: true })).toBeVisible()
    await expect(tile).toHaveCount(0)
  })
})
