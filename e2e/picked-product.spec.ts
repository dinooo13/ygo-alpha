import type { Page } from '@playwright/test'
import { expect, test } from '@playwright/test'
import { registerAndLogin, waitForHydration } from './helpers/auth'
import { CARD } from './helpers/cards'

// Picking the Cardmarket product of a range (#229, ADR 0044). In the fixture,
// Blue-Eyes White Dragon LOB-001 may be three products (146.19, 216.58 and, a
// 25th Anniversary reprint, 921.31 €); Effect Veiler DUDE-EN028 is one (1.36 €).

const BLUE_EYES = { catalogCardId: 89631139, setCode: 'LOB-001', rarity: 'ur' }
const EFFECT_VEILER = { catalogCardId: 97268402, setCode: 'DUDE-EN028', rarity: 'ur' }

async function addAndOpen(page: Page, items: object[], name: string) {
  await registerAndLogin(page)
  expect((await page.request.post('/api/inventory/bulk', { data: { items } })).ok()).toBe(true)
  await page.goto('/inventory?view=list')
  await waitForHydration(page)
  await page.getByRole('button', { name, exact: true }).click()
  return page.getByRole('dialog', { name })
}

const rowPrices = (page: Page) => page.locator('main').getByTestId('row-price')
const value = (page: Page) => page.getByTestId('inventory-value')

test('picking a product changes the row\'s price and the total, and can be undone', async ({ page }) => {
  const panel = await addAndOpen(page, [{ ...BLUE_EYES, quantity: 1 }], CARD.blueEyesWhiteDragon)
  await expect(value(page)).toContainText(/ab 146,19\s€/)

  const trigger = panel.locator('[data-product-select]')
  await expect(trigger).toHaveText(/ab 146,19\s€/)
  // By keyboard.
  await trigger.focus()
  await page.keyboard.press('Enter')
  const picker = page.getByTestId('product-picker')
  await expect(picker.getByRole('button', { name: /921,31\s€ 25th Anniversary/ })).toBeVisible()
  await expect(picker.getByRole('link').first()).toHaveAttribute('href', /^https:\/\/www\.cardmarket\.com\/de\/YuGiOh\/Products\?idProduct=\d+$/)
  await picker.getByRole('button', { name: /921,31\s€/ }).press('Enter')

  await expect(picker).toHaveCount(0)
  await expect(trigger).toHaveText(/^\s*921,31\s€\s*$/)
  await expect(trigger).toBeFocused()
  await expect(value(page)).toContainText(/Wert\s+921,31\s€/)
  await page.reload()
  await expect(rowPrices(page)).toHaveText(/: 921,31\s€$/)
  await waitForHydration(page)

  await trigger.click()
  await expect(picker.getByRole('button', { name: /921,31\s€/ })).toHaveAttribute('aria-pressed', 'true')
  await picker.getByRole('button', { name: 'Nicht festgelegt' }).click()
  await expect(trigger).toHaveText(/ab 146,19\s€/)
  await expect(value(page)).toContainText(/ab 146,19\s€/)
})

test('one of two copies can be another product', async ({ page }) => {
  const panel = await addAndOpen(page, [{ ...BLUE_EYES, quantity: 2 }], CARD.blueEyesWhiteDragon)
  await panel.locator('[data-product-select]').click()
  const picker = page.getByTestId('product-picker')
  await picker.getByRole('button', { name: 'Für eine Kopie weniger' }).click()
  await picker.getByRole('button', { name: /921,31\s€/ }).click()

  await expect(panel.locator('[data-product-select]')).toHaveText([/ab 146,19\s€/, /^\s*921,31\s€/])
  await expect(rowPrices(page)).toHaveCount(2)
  // 146.19 + 921.31
  await expect(value(page)).toContainText(/ab 1\.067,50\s€/)
})

test('an exact price offers no choice; the server refuses a product of another card', async ({ page }) => {
  const panel = await addAndOpen(page, [EFFECT_VEILER, BLUE_EYES].map(item => ({ ...item, quantity: 1 })), CARD.effectVeiler)
  await expect(panel.getByTestId('stack-price')).toHaveText(/1,36\s€$/)
  await expect(panel.locator('[data-product-select]')).toHaveCount(0)

  const products = async (catalogCardId: number) =>
    (await (await page.request.get(`/api/inventory?catalogCardId=${catalogCardId}`)).json()).items[0] as { id: string, products: { id: number }[] }
  const veiler = await products(EFFECT_VEILER.catalogCardId)
  const { products: [foreign] } = await products(BLUE_EYES.catalogCardId)
  const response = await page.request.patch(`/api/inventory/${veiler.id}`, { data: { productId: foreign!.id } })
  expect(response.status()).toBe(400)
  expect((await response.json()).data.code).toBe('product_not_found')
})
