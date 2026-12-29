import type { Page } from '@playwright/test'
import { expect, test } from '@playwright/test'
import { registerAndLogin, trackHydrationWarnings, waitForHydration } from './helpers/auth'
import { CARD } from './helpers/cards'

// The inventory's sorts and "Mehr Filter" (#239). Prices of the fixture: Effect
// Veiler 1.36 €, Pot of Greed from 6.63 €, Utopia none; Kuriboh has no set code.
const EFFECT_VEILER = { catalogCardId: 97268402, setCode: 'DUDE-EN028', rarity: 'ur' }
const POT_OF_GREED = { catalogCardId: 55144522, setCode: 'LOB-119', rarity: 'r' }
const UTOPIA = { catalogCardId: 84013237, setCode: 'YS11-EN041', rarity: 'ur' }
const KURIBOH = { catalogCardId: 40640057 }

async function seed(page: Page) {
  await registerAndLogin(page)
  const response = await page.request.post('/api/inventory/bulk', {
    data: {
      items: [
        { ...EFFECT_VEILER, quantity: 6 },
        { ...POT_OF_GREED, quantity: 1 },
        { ...UTOPIA, quantity: 2, note: 'Ecke geknickt' },
        { ...KURIBOH, quantity: 1 },
      ],
    },
  })
  expect(response.ok()).toBe(true)
}

const names = (page: Page) => page.locator('main li button[aria-haspopup="dialog"]')
const tiles = (page: Page) => page.locator('main article button[aria-haspopup="dialog"]')
const moreFilters = (page: Page) => page.getByTestId('more-filters')

async function pick(page: Page, menu: string, option: string) {
  await page.getByRole('combobox', { name: menu }).click()
  await page.getByRole('option', { name: option, exact: true }).click()
}

test.describe('inventory sorting and filters', () => {
  test('sorts by price and value in both views, cards without a price last', async ({ page }) => {
    await seed(page)
    await page.goto('/inventory?view=list')
    await waitForHydration(page)

    await pick(page, 'Sortierung', 'Preis (absteigend)')
    await expect(page).toHaveURL(/sort=-price/)
    await expect(names(page)).toHaveText([CARD.potOfGreed, CARD.effectVeiler, CARD.kuriboh, CARD.utopia])
    await pick(page, 'Sortierung', 'Preis (aufsteigend)')
    await expect(names(page)).toHaveText([CARD.effectVeiler, CARD.potOfGreed, CARD.kuriboh, CARD.utopia])
    // 6 × 1.36 € is more than 6.63 €.
    await pick(page, 'Sortierung', 'Gesamtwert (absteigend)')
    await expect(names(page)).toHaveText([CARD.effectVeiler, CARD.potOfGreed, CARD.kuriboh, CARD.utopia])

    // The link works in the gallery, too, already on the server.
    await page.goto('/inventory?view=gallery&sort=-price')
    await expect(tiles(page)).toHaveText([CARD.potOfGreed, CARD.effectVeiler, CARD.kuriboh, CARD.utopia])
  })

  test('"Mehr Filter": badge, URL, reload and Reset', async ({ page }) => {
    const warnings = trackHydrationWarnings(page)
    await seed(page)
    await page.goto('/inventory?view=list&sort=name')
    await waitForHydration(page)
    await expect(moreFilters(page)).toHaveText('Mehr Filter')

    await moreFilters(page).click()
    const panel = page.getByRole('group', { name: 'Mehr Filter' })
    await panel.getByRole('button', { name: 'Seltenheit' }).click()
    await page.getByRole('option', { name: 'Ultra Rare (UR)' }).click()
    await page.keyboard.press('Escape')
    await expect(names(page)).toHaveText([CARD.effectVeiler, CARD.utopia])
    // The menu's Escape leaves the popover open.
    await panel.getByLabel('Preis pro Karte ab, in Euro').fill('1,30')
    await expect(names(page)).toHaveText([CARD.effectVeiler])
    await expect(page).toHaveURL(/rarity=ur/)
    await expect(page).toHaveURL(/priceMin=1\.3(&|$)/)
    await expect(moreFilters(page)).toHaveAccessibleName('Mehr Filter, 2 aktiv')

    await page.reload()
    await waitForHydration(page)
    await expect(names(page)).toHaveText([CARD.effectVeiler])
    await moreFilters(page).click()
    await expect(panel.getByLabel('Preis pro Karte ab, in Euro')).toHaveValue('1,3')
    await panel.getByRole('checkbox', { name: 'Nur ohne Preis' }).click()
    await expect(names(page)).toHaveText([CARD.utopia])
    await expect(page).not.toHaveURL(/priceMin=/)
    await page.keyboard.press('Escape')

    await page.getByRole('button', { name: 'Reset' }).click()
    await expect(names(page)).toHaveCount(4)
    await expect(page).not.toHaveURL(/rarity=|noPrice=|sort=/)
    expect(warnings).toEqual([])
  })

  test('copies of the card, notes and the search in notes', async ({ page }) => {
    await seed(page)
    // A second printing without a set code: 6 + 1 copies of one card.
    expect((await page.request.post('/api/inventory', { data: { catalog_card_id: EFFECT_VEILER.catalogCardId, quantity: 1 } })).ok()).toBe(true)

    await page.goto('/inventory?view=list&sort=name')
    await waitForHydration(page)
    await moreFilters(page).click()
    await pick(page, 'Kopien der Karte', 'Einzelstücke (genau 1)')
    // The single copy of Effect Veiler is no singleton: there are seven.
    await expect(names(page)).toHaveText([CARD.kuriboh, CARD.potOfGreed])
    await pick(page, 'Kopien der Karte', 'Duplikate (mehr als 3)')
    await expect(names(page)).toHaveText([CARD.effectVeiler, CARD.effectVeiler])

    await page.goto('/inventory?view=list&notes=1')
    await expect(names(page)).toHaveText([CARD.utopia])

    await page.goto('/inventory?view=list&q=geknickt')
    await waitForHydration(page)
    await expect(page.getByText('Keine Treffer')).toBeVisible()
    await page.getByRole('checkbox', { name: 'Auch in Notizen suchen' }).click()
    await expect(names(page)).toHaveText([CARD.utopia])
    await expect(page).toHaveURL(/inNotes=1/)
  })

  test('the catalog filters by rarity and Spell/Trap property', async ({ page }) => {
    await registerAndLogin(page)
    await page.goto('/catalog')
    await waitForHydration(page)
    await moreFilters(page).click()
    const panel = page.getByRole('group', { name: 'Mehr Filter' })
    await panel.getByRole('button', { name: 'Seltenheit' }).click()
    await page.getByRole('option', { name: '10000 Secret Rare (10000ScR)' }).click()
    await page.keyboard.press('Escape')
    await expect(page).toHaveURL(/rarity=10000scr/)
    await expect(page.locator('main article')).toHaveCount(1)
    await expect(moreFilters(page)).toHaveAccessibleName('Mehr Filter, 1 aktiv')

    await page.goto('/catalog?race=Normal&type=Trap+Card')
    await expect(page.locator('main article')).toHaveCount(1)
    await expect(page.locator('main article')).toContainText(CARD.mirrorForce)
    await expect(moreFilters(page)).toHaveAccessibleName('Mehr Filter, 1 aktiv')
  })
})
