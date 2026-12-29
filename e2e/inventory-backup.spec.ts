import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { expect, test } from '@playwright/test'
import { logout, registerAndLogin, waitForHydration } from './helpers/auth'
import { CARD } from './helpers/cards'

// The inventory as a CSV file: out of one account and into another (#238, ADR 0048).

const DARK_MAGICIAN = 46986414
const ALTERNATE = 46986420
const POT_OF_GREED = 55144522

async function openMenu(page: Page) {
  await page.getByRole('button', { name: 'Weitere Aktionen' }).click()
}

async function exportFile(page: Page): Promise<string> {
  await openMenu(page)
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: 'Ganzes Inventar exportieren' }).click(),
  ])
  expect(download.suggestedFilename()).toMatch(/^ygo-alpha-inventory-\d{4}-\d{2}-\d{2}\.csv$/)
  return readFile(await download.path(), 'utf8')
}

async function pickFile(page: Page, content: string) {
  await openMenu(page)
  await page.getByRole('menuitem', { name: 'Inventar importieren' }).click()
  await page.getByTestId('inventory-import-file').setInputFiles({ name: 'backup.csv', mimeType: 'text/csv', buffer: Buffer.from(content) })
  return page.getByRole('dialog', { name: 'Inventar importieren' })
}

test('a backup gives a new account the same inventory; an edited one changes only what was agreed to', async ({ page }) => {
  await registerAndLogin(page)
  const box = await (await page.request.post('/api/collections', { data: { name: 'Box; "Ä"' } })).json() as { id: string }
  const saved = await page.request.post('/api/inventory/bulk', {
    data: {
      items: [
        { catalogCardId: DARK_MAGICIAN, setCode: 'LOB-005', rarity: 'ur', quantity: 3, collectionId: box.id, note: '=1+1' },
        { catalogCardId: DARK_MAGICIAN, artworkId: ALTERNATE, quantity: 1 },
        { catalogCardId: POT_OF_GREED, quantity: 2, note: 'Zeile 1\nZeile 2' },
      ],
    },
  })
  expect(saved.ok()).toBe(true)
  await page.goto('/inventory')
  await waitForHydration(page)
  const backup = await exportFile(page)
  expect(backup).toContain('\'=1+1')

  await logout(page)
  await registerAndLogin(page)
  await page.goto('/inventory')
  await waitForHydration(page)
  let dialog = await pickFile(page, backup)
  await expect(dialog.getByText('3 Einträge mit 6 Kopien')).toBeVisible()
  await expect(dialog.getByText('Diese Sammlung wird angelegt: Box; "Ä"')).toBeVisible()
  await dialog.getByRole('button', { name: '3 Einträge importieren' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('main').getByRole('button', { name: CARD.potOfGreed, exact: true })).toBeVisible()
  expect(await exportFile(page)).toBe(backup)

  // The same file again adds nothing. An edited line is only taken over with the box ticked.
  const edited = `${backup.replace(/;2;"Zeile 1/, ';4;"Zeile 1')}99;Unbekannt;;;;;;1;\r\n`
  dialog = await pickFile(page, edited)
  await expect(dialog.getByText('2 Einträge sind schon genau so da.')).toBeVisible()
  await expect(dialog.getByText('Anzahl 2 → 4')).toBeVisible()
  await expect(dialog.getByText('Unbekannt: Die Karte 99 gibt es im Katalog nicht.')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Nichts zu importieren' })).toBeDisabled()
  await dialog.getByRole('checkbox').click()
  await dialog.getByRole('button', { name: '1 Eintrag importieren' }).click()
  await expect(dialog).toHaveCount(0)
  expect(await exportFile(page)).toBe(backup.replace(/;2;"Zeile 1/, ';4;"Zeile 1'))
})

test('nobody gets an inventory without signing in', async ({ request }) => {
  expect((await request.get('/api/inventory/export')).status()).toBe(401)
  expect((await request.post('/api/inventory/import/preview', { data: { text: '' } })).status()).toBe(401)
  expect((await request.post('/api/inventory/import', { data: { text: '', token: '', updateDifferent: true } })).status()).toBe(401)
})
