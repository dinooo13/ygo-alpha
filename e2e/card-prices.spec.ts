import type { Page } from '@playwright/test'
import { expect, test } from '@playwright/test'
import { registerAndLogin, waitForHydration } from './helpers/auth'
import { CARD } from './helpers/cards'

// Cardmarket prices (ADR 0043). The fixture has one product for Effect Veiler
// (DUDE-EN028, 1.36 €), three for Pot of Greed (LOB-119, from 6.63 €) and none
// for Utopia (YS11-EN041).

const EFFECT_VEILER = { catalogCardId: 97268402, setCode: 'DUDE-EN028', rarity: 'ur' }
const POT_OF_GREED = { catalogCardId: 55144522, setCode: 'LOB-119', rarity: 'r' }
const UTOPIA = { catalogCardId: 84013237, setCode: 'YS11-EN041', rarity: 'ur' }

async function post(page: Page, url: string, data: object) {
  const response = await page.request.post(url, { data })
  expect(response.ok()).toBe(true)
  return response.json()
}

const row = (page: Page, name: string) =>
  page.locator('main li').filter({ has: page.getByRole('button', { name, exact: true }) })
const value = (page: Page) => page.getByTestId('inventory-value')

test('the owner sees prices and totals, a visitor of the public profile none', async ({ page, browser }) => {
  await registerAndLogin(page)
  const binder = await post(page, '/api/collections', { name: 'Ordner' })
  await post(page, '/api/inventory/bulk', {
    items: [
      { ...EFFECT_VEILER, quantity: 3, collectionId: binder.id },
      { ...POT_OF_GREED, quantity: 2 },
      { ...UTOPIA, quantity: 2 },
    ],
  })

  await page.goto('/inventory')
  await waitForHydration(page)
  await expect(row(page, CARD.effectVeiler).getByTestId('row-price')).toHaveText(/1,36\s€$/)
  await expect(row(page, CARD.potOfGreed).getByTestId('row-price')).toHaveText(/ab 6,63\s€$/)
  await expect(row(page, CARD.utopia).getByTestId('row-price')).toHaveCount(0)
  // 3 × 1.36 + 2 × 6.63
  await expect(value(page)).toContainText(/Wert\s+ab 17,34\s€/)
  await expect(value(page)).toContainText('2 Karten ohne Preis')
  await expect(value(page)).toContainText('Trendpreise von Cardmarket, 01.12.2026')

  await page.goto(`/inventory?collectionId=${binder.id}`)
  await waitForHydration(page)
  await expect(value(page)).toContainText(/Wert\s+4,08\s€/)
  await expect(value(page)).not.toContainText('ohne Preis')

  await row(page, CARD.effectVeiler).getByRole('button', { name: CARD.effectVeiler, exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByTestId('stack-price')).toHaveText(/1,36\s€$/)
  await expect(dialog.getByText('Trendpreise von')).toBeVisible()

  const { handle } = await (await page.request.get('/api/profile')).json()
  for (const share of [`collection/${binder.id}`, 'inventory/me']) {
    expect((await page.request.put(`/api/sharing/${share}`, { data: { visibility: 'public' } })).ok()).toBe(true)
  }
  const visitor = await browser.newContext()
  const visitorPage = await visitor.newPage()
  for (const path of [`/players/${handle}`, `/players/${handle}/inventory`, `/players/${handle}/collections/${binder.id}`]) {
    const response = await visitorPage.goto(path)
    expect(response!.status()).toBe(200)
    // The page's payload too, not only what is shown.
    expect(await response!.text()).not.toMatch(/€|priceDate|"cents"|unpriced/)
  }
  await visitor.close()
})
