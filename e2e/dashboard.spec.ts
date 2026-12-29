import type { Page } from '@playwright/test'
import { expect, test } from '@playwright/test'
import { registerAndLogin, trackHydrationWarnings, waitForHydration } from './helpers/auth'
import { CARD } from './helpers/cards'

// The dashboard's widgets (#240, ADR 0050).

const DARK_MAGICIAN = 46986414
const KURIBOH = 40640057
const EFFECT_VEILER = { catalogCardId: 97268402, setCode: 'DUDE-EN028', rarity: 'ur' }
const POT_OF_GREED = { catalogCardId: 55144522, setCode: 'LOB-119', rarity: 'r' }

async function post(page: Page, url: string, data: object) {
  const response = await page.request.post(url, { data })
  expect(response.ok()).toBe(true)
  return response.json()
}

const main = (catalogCardId: number, quantity: number) => ({ catalogCardId, quantity, section: 'main' })
const missingRow = (page: Page, name: string) => page.getByTestId('dashboard-missing-card').filter({ hasText: name })

test('missing cards agree with the deck page and go to the wishlist', async ({ page }) => {
  const hydrationWarnings = trackHydrationWarnings(page)
  await registerAndLogin(page)
  await post(page, '/api/inventory/bulk', { items: [{ catalogCardId: DARK_MAGICIAN, quantity: 3 }] })
  await post(page, '/api/decks', { name: 'Deck A', cards: [main(DARK_MAGICIAN, 3)] })
  const deckB = await post(page, '/api/decks', { name: 'Deck B', cards: [main(DARK_MAGICIAN, 3), main(KURIBOH, 2)] })

  await page.goto('/')
  await waitForHydration(page)
  // Both decks play the same three copies: three more serve both.
  await expect(missingRow(page, CARD.darkMagician)).toContainText(/×3 · Deck [AB]/)
  await missingRow(page, CARD.darkMagician).getByRole('button', { name: 'In den Decks:' }).focus()
  await expect(page.getByRole('listitem').filter({ hasText: /^Deck [AB]$/ })).toHaveCount(2)
  await expect(missingRow(page, CARD.kuriboh)).toContainText('×2 · Deck B')
  await expect(page.getByText('5 Kopien fehlen deinen physischen Decks')).toBeVisible()
  const deckRow = page.getByTestId('dashboard-deck').filter({ hasText: 'Deck B' })
  await expect(deckRow).toContainText('3/5 im Besitz')
  await expect(deckRow).toContainText('2 fehlen im Besitz')
  await expect(deckRow).toContainText('3 in anderen Decks')

  await page.getByRole('button', { name: `${CARD.kuriboh} auf die Wunschliste setzen (×2)` }).click()
  await expect(page.getByRole('button', { name: `${CARD.kuriboh} von der Wunschliste entfernen` })).toBeVisible()
  const { items } = await (await page.request.get('/api/wishlist')).json() as { items: Array<{ catalogCardId: number, quantity: number }> }
  expect(items).toMatchObject([{ catalogCardId: KURIBOH, quantity: 2 }])

  await deckRow.getByRole('link', { name: 'Deck B' }).click()
  await expect(page).toHaveURL(`/decks/${deckB.id}`)

  await page.request.patch(`/api/decks/${deckB.id}`, { data: { physical: false } })
  await page.goto('/')
  await expect(page.getByText('Alle Decks vollständig!')).toBeVisible()
  expect(hydrationWarnings).toEqual([])
})

test('the most valuable cards and the value have the prices of the inventory', async ({ page }) => {
  await registerAndLogin(page)
  const binder = await post(page, '/api/collections', { name: 'Ordner' })
  await post(page, '/api/inventory/bulk', {
    items: [
      { ...EFFECT_VEILER, quantity: 1 },
      { ...EFFECT_VEILER, quantity: 2, collectionId: binder.id },
      { ...POT_OF_GREED, quantity: 2 },
      { catalogCardId: KURIBOH, quantity: 1 },
    ],
  })

  await page.goto('/')
  await waitForHydration(page)
  const rows = page.getByTestId('dashboard-top-card')
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0)).toContainText('LOB-119 (R)')
  await expect(rows.nth(0)).toContainText(/ab 6,63\s€/)
  await expect(rows.nth(1)).toContainText('DUDE-EN028 (UR)')
  await expect(rows.nth(1)).toContainText(/1,36\s€/)
  // 3 × 1.36 + 2 × 6.63
  await expect(page.getByTestId('dashboard-value')).toHaveText(/Trendwert\s+ab 17,34\s€/)
  await expect(page.getByText('1 Karte ohne Preis')).toBeVisible()
  await expect(page.getByText('Trendpreise von Cardmarket, 01.12.2026')).toBeVisible()

  await rows.nth(0).getByRole('link', { name: CARD.potOfGreed }).click()
  await expect(page.getByRole('dialog', { name: CARD.potOfGreed })).toBeVisible()
})

test('a question from the dashboard waits in a new chat and is sent there', async ({ page }) => {
  await registerAndLogin(page)
  const turns: string[] = []
  page.on('request', request => request.url().endsWith('/stream') && turns.push(request.url()))

  await page.getByLabel('Frage an den Assistenten').fill('Hallo vom Dashboard')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL('/assistant?new=1')
  const field = page.getByLabel('Nachricht', { exact: true })
  await expect(field).toHaveValue('Hallo vom Dashboard')
  expect(turns).toEqual([])
  await field.press('Enter')
  await expect(page.getByText('Testantwort: Hallo vom Dashboard')).toBeVisible()

  // With a conversation there, a new question still opens a new chat.
  await page.goto('/')
  await waitForHydration(page)
  await page.getByRole('button', { name: 'Welche Formate gibt es?' }).click()
  await expect(field).toHaveValue('Welche Formate gibt es?')
  expect(turns).toHaveLength(1)
})

test('fits a phone, with long names, and a new account has no broken numbers', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await registerAndLogin(page)
  await expect(page.getByTestId('dashboard-value')).toHaveText(/Trendwert\s+—/)
  await expect(page.locator('main')).not.toContainText(/NaN|undefined/)

  await post(page, '/api/inventory/bulk', { items: [{ ...POT_OF_GREED, quantity: 1 }] })
  await post(page, '/api/decks', { name: 'Donaudampfschifffahrtsgesellschaftskapitänsdeck'.padEnd(80, 'x'), formatId: 'goat', cards: [main(DARK_MAGICIAN, 3), main(97268402, 1)] })
  await page.goto('/')
  await waitForHydration(page)
  await expect(page.getByTestId('dashboard-missing-card')).toHaveCount(2)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
})
