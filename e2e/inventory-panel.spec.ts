import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { registerAndLogin, trackHydrationWarnings, waitForHydration } from './helpers/auth'
import { CARD } from './helpers/cards'
import { acceptConfirm, cancelConfirm } from './helpers/confirm'

// The inventory's detail panel (#135): the same editable overlay from a
// "Galerie" tile and from a "Liste" row. Every change is saved at once.
// `?card=` opens it, Back closes it (#145).

// Passcode from the seeded E2E catalog fixture (server/db/fixtures/catalog-fixture.ts).
const DARK_MAGICIAN = 46986414

interface OwnedRow {
  id: string
  collectionId: string | null
  quantity: number
  note: string | null
}

async function createCollection(page: Page, name: string): Promise<string> {
  const response = await page.request.post('/api/collections', { data: { name } })
  expect(response.ok()).toBe(true)
  return (await response.json() as { id: string }).id
}

async function addCopies(page: Page, data: { collection_id?: string, quantity: number, note?: string }) {
  const response = await page.request.post('/api/inventory', { data: { catalog_card_id: DARK_MAGICIAN, ...data } })
  expect(response.ok()).toBe(true)
}

async function ownedRows(page: Page): Promise<OwnedRow[]> {
  const response = await page.request.get(`/api/inventory?catalogCardId=${DARK_MAGICIAN}`)
  return (await response.json() as { items: OwnedRow[] }).items
}

function inventoryWrite(page: Page, method: string) {
  return page.waitForResponse(response => response.request().method() === method && response.url().includes('/api/inventory'))
}

function cardButton(page: Page) {
  return page.getByRole('button', { name: CARD.darkMagician, exact: true })
}

test.describe('inventory detail panel', () => {
  test('from the gallery: step, type and move the copies; they stay after a reload', async ({ page }) => {
    await registerAndLogin(page)
    const boxId = await createCollection(page, 'Box 1')
    await addCopies(page, { quantity: 2 })

    await page.goto('/inventory?view=gallery')
    await waitForHydration(page)
    await cardButton(page).click()

    const panel = page.getByRole('dialog', { name: CARD.darkMagician })
    const quantity = panel.getByRole('spinbutton', { name: 'Anzahl in Ohne Sammlung' })
    await expect(quantity).toHaveValue('2')

    let saved = inventoryWrite(page, 'PATCH')
    await panel.getByRole('button', { name: 'Eine Kopie mehr in Ohne Sammlung' }).click()
    expect((await saved).ok()).toBe(true)
    await expect(quantity).toHaveValue('3')
    // A quiet "Gespeichert" says so, then goes away (#197).
    const status = panel.getByTestId('save-status')
    await expect(status).toHaveText('Gespeichert')
    await expect(status).toHaveCount(0)

    saved = inventoryWrite(page, 'PATCH')
    await quantity.fill('5')
    await quantity.press('Tab')
    expect((await saved).ok()).toBe(true)

    saved = inventoryWrite(page, 'PATCH')
    await panel.getByRole('combobox', { name: 'Sammlung ändern (jetzt: Ohne Sammlung)' }).click()
    await page.getByRole('option', { name: 'Box 1', exact: true }).click()
    expect((await saved).ok()).toBe(true)
    await expect(panel.getByRole('spinbutton', { name: 'Anzahl in Box 1' })).toHaveValue('5')

    // The panel is in the URL (#145): a reload opens it again.
    await page.reload()
    await waitForHydration(page)
    const reopened = page.getByRole('dialog', { name: CARD.darkMagician })
    await expect(reopened.getByRole('combobox', { name: 'Sammlung ändern (jetzt: Box 1)' })).toBeVisible()
    await expect(reopened.getByRole('spinbutton', { name: 'Anzahl in Box 1' })).toHaveValue('5')
    expect(await ownedRows(page)).toMatchObject([{ collectionId: boxId, quantity: 5 }])
  })

  test('from the list: the row is highlighted; moving it merges the copies and keeps both notes', async ({ page }) => {
    await registerAndLogin(page)
    const boxId = await createCollection(page, 'Box 1')
    await addCopies(page, { collection_id: boxId, quantity: 2, note: 'vorne' })
    await addCopies(page, { quantity: 1, note: 'hinten' })

    await page.goto('/inventory')
    await waitForHydration(page)

    // Two rows, each with its collection, the attribute and the German text.
    await expect(cardButton(page)).toHaveCount(2)
    const boxRow = page.locator('main li').filter({ hasText: 'Box 1' })
    // A row without a collection names none (#197).
    const looseRow = page.locator('main li').filter({ has: cardButton(page) }).filter({ hasNotText: 'Box 1' })
    await expect(looseRow).toHaveCount(1)
    await expect(looseRow).not.toContainText('Ohne Sammlung')
    for (const row of [boxRow, looseRow]) {
      await expect(row.getByText('FINSTERNIS')).toBeVisible()
      await expect(row.getByTestId('card-text-excerpt')).toContainText('Der ultimative Hexer')
    }

    await boxRow.getByRole('button', { name: CARD.darkMagician, exact: true }).click()
    const panel = page.getByRole('dialog', { name: CARD.darkMagician })
    const focused = panel.locator('[data-focused]')
    await expect(focused.getByRole('combobox', { name: 'Sammlung ändern (jetzt: Box 1)' })).toBeVisible()
    await expect(panel.getByRole('spinbutton')).toHaveCount(2)

    const saved = inventoryWrite(page, 'PATCH')
    await focused.getByRole('combobox', { name: 'Sammlung ändern (jetzt: Box 1)' }).click()
    await page.getByRole('option', { name: 'Ohne Sammlung', exact: true }).click()
    expect((await saved).ok()).toBe(true)
    await expect(page.getByText('Mit den Kopien in „Ohne Sammlung“ zusammengelegt.').first()).toBeVisible()
    await expect(panel.getByRole('spinbutton')).toHaveCount(1)
    await expect(panel.getByRole('spinbutton', { name: 'Anzahl in Ohne Sammlung' })).toHaveValue('3')

    // A reload keeps the panel open (#145); closing it shows the list.
    await page.reload()
    await waitForHydration(page)
    await expect(panel.getByRole('spinbutton', { name: 'Anzahl in Ohne Sammlung' })).toHaveValue('3')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(cardButton(page)).toHaveCount(1)
    const merged = page.locator('main li').filter({ has: cardButton(page) })
    await expect(merged).toContainText('×3')
    // The target's note first (ADR 0017's merge, like migration 0014).
    await expect(merged.locator('p[title]')).toHaveAttribute('title', 'hinten\nvorne')
    expect(await ownedRows(page)).toMatchObject([{ collectionId: null, quantity: 3, note: 'hinten\nvorne' }])
  })

  test('rows, tiles and the detail panel link to the card\'s Cardmarket page (#185)', async ({ page }) => {
    await registerAndLogin(page)
    // Number 39: Utopia: the slug drops the colon, the label uses the German name.
    const added = await page.request.post('/api/inventory', { data: { catalog_card_id: 84013237, quantity: 1 } })
    expect(added.ok()).toBe(true)
    const name = `${CARD.utopia} bei Cardmarket (öffnet in neuem Tab)`
    const href = 'https://www.cardmarket.com/de/YuGiOh/Cards/Number-39-Utopia'
    const utopiaButton = page.getByRole('button', { name: CARD.utopia, exact: true })

    // Never a real click: that would load cardmarket.com from CI. A trial
    // click proves the row's and tile's stretched link doesn't cover it.
    async function expectLink(link: ReturnType<Page['getByRole']>) {
      await expect(link).toBeVisible()
      await expect(link).toHaveAttribute('href', href)
      await expect(link).toHaveAttribute('target', '_blank')
      await expect(link).toHaveAttribute('rel', /noopener/)
      await expect(link).toHaveAttribute('rel', /noreferrer/)
      await link.click({ trial: true })
    }

    await page.goto('/inventory')
    await waitForHydration(page)
    const row = page.locator('main li')
    const rowLink = row.getByRole('link', { name })
    await expectLink(rowLink)

    // Two icon-only buttons of one size, on the quantity's line, each with a
    // tooltip (#197; desktop width).
    const moveButton = row.getByRole('button', { name: `${CARD.utopia} verschieben` })
    const [linkBox, moveBox, quantityBox] = await Promise.all([
      rowLink.boundingBox(),
      moveButton.boundingBox(),
      row.getByText(/×1$/).boundingBox(),
    ])
    expect(moveBox!.width).toBeCloseTo(linkBox!.width, 0)
    expect(moveBox!.height).toBeCloseTo(linkBox!.height, 0)
    expect(moveBox!.y).toBeCloseTo(linkBox!.y, 0)
    expect(moveBox!.width).toBeCloseTo(moveBox!.height, 0)
    const quantityMiddle = quantityBox!.y + quantityBox!.height / 2
    expect(quantityMiddle).toBeGreaterThan(linkBox!.y)
    expect(quantityMiddle).toBeLessThan(linkBox!.y + linkBox!.height)
    await rowLink.hover()
    await expect(page.getByRole('tooltip')).toHaveText('Auf Cardmarket ansehen')
    // Away first: a jump straight onto the neighbour lands in the open
    // tooltip's grace area, where Reka waits for the pointer to leave.
    await page.mouse.move(0, 0)
    await expect(page.getByRole('tooltip')).toHaveCount(0)
    await moveButton.hover()
    await expect(page.getByRole('tooltip')).toHaveText('Verschieben')

    await page.goto('/inventory?view=gallery')
    await waitForHydration(page)
    const tile = page.locator('article').filter({ has: utopiaButton })
    await expectLink(tile.getByRole('link', { name }))

    await utopiaButton.click()
    await expectLink(page.getByRole('dialog', { name: CARD.utopia }).getByRole('link', { name }))
  })

  test('says "Speichert…" while a change is saved and "Gespeichert" after; a failed one shows its error (#197)', async ({ page }) => {
    await registerAndLogin(page)
    await addCopies(page, { quantity: 1 })

    // Hold the PATCH until the test lets it through.
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    let mode: 'hold' | 'fail' = 'hold'
    await page.route('**/api/inventory/*', async (route) => {
      if (route.request().method() !== 'PATCH') {
        return route.fallback()
      }
      if (mode === 'fail') {
        return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ statusCode: 500, message: 'Server Error' }) })
      }
      await held
      return route.continue()
    })

    await page.goto('/inventory')
    await waitForHydration(page)
    await cardButton(page).click()
    const panel = page.getByRole('dialog', { name: CARD.darkMagician })
    const status = panel.getByTestId('save-status')
    await expect(panel.getByRole('spinbutton', { name: 'Anzahl in Ohne Sammlung' })).toHaveValue('1')
    await expect(status).toHaveCount(0)

    await panel.getByRole('button', { name: 'Eine Kopie mehr in Ohne Sammlung' }).click()
    await expect(status).toHaveText('Speichert…')
    const saved = inventoryWrite(page, 'PATCH')
    release()
    expect((await saved).ok()).toBe(true)
    await expect(status).toHaveText('Gespeichert')
    await expect(status).toHaveCount(0)

    mode = 'fail'
    await panel.getByRole('button', { name: 'Eine Kopie mehr in Ohne Sammlung' }).click()
    await expect(panel.locator('p[role="alert"]')).toHaveText('Die Änderung konnte nicht gespeichert werden.')
    await expect(status).toHaveCount(0)
    await expect(panel.getByText('Gespeichert', { exact: true })).toHaveCount(0)
    // The reload after the failure shows what the server has.
    await expect(panel.getByRole('spinbutton', { name: 'Anzahl in Ohne Sammlung' })).toHaveValue('2')
  })

  test('adds the card to another collection and removes copies after asking', async ({ page }) => {
    await registerAndLogin(page)
    await createCollection(page, 'Box 1')
    await addCopies(page, { quantity: 1 })

    await page.goto('/inventory')
    await waitForHydration(page)
    await cardButton(page).click()
    const panel = page.getByRole('dialog', { name: CARD.darkMagician })
    await expect(panel.getByRole('spinbutton', { name: 'Anzahl in Ohne Sammlung' })).toHaveValue('1')

    const added = inventoryWrite(page, 'POST')
    await panel.getByRole('button', { name: 'Zu Sammlung hinzufügen' }).click()
    await page.getByRole('menuitem', { name: 'Box 1' }).click()
    expect((await added).ok()).toBe(true)
    await expect(panel.getByRole('spinbutton', { name: 'Anzahl in Box 1' })).toHaveValue('1')
    // In every collection now: nothing left to add to.
    await expect(panel.getByRole('button', { name: 'Zu Sammlung hinzufügen' })).toHaveCount(0)

    const removed = inventoryWrite(page, 'DELETE')
    await panel.getByRole('button', { name: 'Aus Box 1 entfernen' }).click()
    await acceptConfirm(page)
    expect((await removed).ok()).toBe(true)
    await expect(panel.getByRole('spinbutton', { name: 'Anzahl in Box 1' })).toHaveCount(0)

    // − at 1 asks too; cancelling keeps the copy.
    await panel.getByRole('button', { name: 'Eine Kopie weniger in Ohne Sammlung' }).click()
    await expect(page.getByRole('dialog', { name: 'Aus Sammlung entfernen' })).toContainText(`${CARD.darkMagician} aus „Ohne Sammlung“ entfernen?`)
    await cancelConfirm(page)
    await expect(panel.getByRole('spinbutton', { name: 'Anzahl in Ohne Sammlung' })).toHaveValue('1')
    expect(await ownedRows(page)).toMatchObject([{ collectionId: null, quantity: 1 }])
  })

  test('keyboard: a row opens with Enter and gets the focus back on Escape', async ({ page }) => {
    await registerAndLogin(page)
    await addCopies(page, { quantity: 1 })

    await page.goto('/inventory')
    await waitForHydration(page)

    // Tab from the search field's neighbourhood onto the row button.
    const rowButton = cardButton(page)
    await page.getByRole('checkbox', { name: 'Auch im Kartentext suchen' }).focus()
    for (let i = 0; i < 20 && !await rowButton.evaluate(el => el === document.activeElement); i++) {
      await page.keyboard.press('Tab')
    }
    await expect(rowButton).toBeFocused()

    await page.keyboard.press('Enter')
    const panel = page.getByRole('dialog', { name: CARD.darkMagician })
    await expect(panel.getByRole('spinbutton', { name: 'Anzahl in Ohne Sammlung' })).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(rowButton).toBeFocused()
  })

  test('deep link and Back (#145)', async ({ page }) => {
    await registerAndLogin(page)
    await addCopies(page, { quantity: 1 })

    await page.goto('/inventory')
    await waitForHydration(page)
    await cardButton(page).click()
    const panel = page.getByRole('dialog', { name: CARD.darkMagician })
    await expect(panel.getByRole('spinbutton', { name: 'Anzahl in Ohne Sammlung' })).toBeVisible()
    await expect(page).toHaveURL(new RegExp(`/inventory\\?view=list&card=${DARK_MAGICIAN}$`))

    // Back closes the panel, Forward opens it again.
    await page.goBack()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page).toHaveURL(/\/inventory$/)
    await page.goForward()
    await expect(panel.getByRole('spinbutton', { name: 'Anzahl in Ohne Sammlung' })).toBeVisible()

    // A deep link opens it; closing it drops the param without leaving the page.
    await page.goto(`/inventory?card=${DARK_MAGICIAN}`)
    await waitForHydration(page)
    await expect(panel.getByRole('spinbutton', { name: 'Anzahl in Ohne Sammlung' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page).toHaveURL(/\/inventory\?view=list$/)
  })

  test('the list filters by type, and stays the list (#145)', async ({ page }) => {
    await registerAndLogin(page)
    await addCopies(page, { quantity: 1 })
    const potOfGreed = await page.request.post('/api/inventory', { data: { catalog_card_id: 55144522, quantity: 1 } })
    expect(potOfGreed.ok()).toBe(true)

    await page.goto('/inventory')
    await waitForHydration(page)
    await expect(cardButton(page)).toHaveCount(1)
    await expect(page.getByRole('button', { name: CARD.potOfGreed, exact: true })).toHaveCount(1)

    const listed = page.waitForResponse(response => response.url().includes('/api/inventory?') && response.url().includes('type='))
    await page.getByRole('button', { name: 'Typ', exact: true }).click()
    await page.getByRole('option', { name: 'Zauberkarte', exact: true }).click()
    await listed
    await page.keyboard.press('Escape')

    await expect(page.getByRole('button', { name: CARD.potOfGreed, exact: true })).toHaveCount(1)
    await expect(cardButton(page)).toHaveCount(0)
    await expect(page).not.toHaveURL(/view=gallery/)
    await expect(page.getByRole('button', { name: 'Liste', exact: true })).toHaveAttribute('aria-pressed', 'true')
  })

  test('Back → Forward → close leaves no duplicate entry (#148)', async ({ page }) => {
    await registerAndLogin(page)
    await addCopies(page, { quantity: 1 })

    await page.goto('/')
    await waitForHydration(page)
    await page.goto('/inventory')
    await waitForHydration(page)
    await cardButton(page).click()
    const quantity = page.getByRole('dialog', { name: CARD.darkMagician }).getByRole('spinbutton', { name: 'Anzahl in Ohne Sammlung' })
    await expect(quantity).toBeVisible()

    await page.goBack()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.goForward()
    await expect(quantity).toBeVisible()

    // Closing goes back to the entry without the card…
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page).toHaveURL(/\/inventory$/)
    // …so Back leaves the inventory instead of landing on it again.
    await page.goBack()
    await expect(page).toHaveURL(/\/$/)
  })

  test('search text, text search, facets and the page survive a reload (#148)', async ({ page }) => {
    await registerAndLogin(page)
    await addCopies(page, { quantity: 1 })

    await page.goto('/inventory')
    await waitForHydration(page)
    const listed = page.waitForResponse(response => response.url().includes('/api/inventory?') && response.url().includes('q=Magier'))
    await page.getByLabel('Inventar durchsuchen').fill('Magier')
    await page.getByRole('checkbox', { name: 'Auch im Kartentext suchen' }).click()
    await listed
    await expect(page).toHaveURL(/q=Magier/)
    await expect(page).toHaveURL(/inText=1/)

    const typed = page.waitForResponse(response => response.url().includes('/api/inventory?') && response.url().includes('type='))
    await page.getByRole('button', { name: 'Typ', exact: true }).click()
    await page.getByRole('option', { name: 'Normales Monster', exact: true }).click()
    await typed
    await page.keyboard.press('Escape')
    await expect(page).toHaveURL(/type=Normal(\+|%20)Monster/)

    await page.reload()
    await waitForHydration(page)
    await expect(page.getByLabel('Inventar durchsuchen')).toHaveValue('Magier')
    await expect(page.getByRole('checkbox', { name: 'Auch im Kartentext suchen' })).toBeChecked()
    await expect(page.getByRole('button', { name: 'Typ', exact: true })).toContainText('Normales Monster')
    await expect(cardButton(page)).toHaveCount(1)

    // A page number past the end shows the last page.
    await page.goto('/inventory?page=5')
    await waitForHydration(page)
    await expect(page).toHaveURL(/\/inventory\?view=list$/)
    await expect(cardButton(page)).toHaveCount(1)
  })

  test('sorts the list; `/inventory` opens in the last used view, a link with a view wins (#216)', async ({ page }) => {
    const hydrationWarnings = trackHydrationWarnings(page)
    await registerAndLogin(page)
    const add = async (data: Record<string, unknown>) => {
      const response = await page.request.post('/api/inventory', { data: { quantity: 1, ...data } })
      expect(response.ok()).toBe(true)
    }
    // Three rarities of one card; Pot of Greed ("Topf der Gier") is in between.
    await add({ catalog_card_id: DARK_MAGICIAN, rarity: 'ur' })
    await add({ catalog_card_id: DARK_MAGICIAN, rarity: 'scr' })
    await add({ catalog_card_id: 55144522, quantity: 9 })
    await add({ catalog_card_id: DARK_MAGICIAN, rarity: 'c' })
    const rows = page.locator('main li button[aria-haspopup="dialog"]')
    const sort = page.getByRole('combobox', { name: 'Sortierung' })

    await page.goto('/inventory')
    await waitForHydration(page)
    await expect(sort).toHaveText('Zuletzt geändert')
    await expect(rows).toHaveCount(4)

    await sort.click()
    await page.getByRole('option', { name: 'Anzahl (absteigend)', exact: true }).click()
    await expect(rows.first()).toHaveText(CARD.potOfGreed)
    await sort.click()
    await page.getByRole('option', { name: 'Name (A-Z)', exact: true }).click()
    await expect(page).toHaveURL(/\/inventory\?view=list&sort=name$/)
    const byName = [CARD.darkMagician, CARD.darkMagician, CARD.darkMagician, CARD.potOfGreed].sort((a, b) => a.localeCompare(b, 'de'))
    await expect(rows).toHaveText(byName)
    await page.reload()
    await waitForHydration(page)
    await expect(sort).toHaveText('Name (A-Z)')
    await expect(rows).toHaveText(byName)

    // The gallery is remembered, and server-rendered at once.
    await page.getByRole('button', { name: 'Galerie', exact: true }).click()
    await expect(page).toHaveURL(/view=gallery/)
    await expect(page.locator('main article')).toHaveCount(2)
    expect(await (await page.request.get('/inventory')).text()).toContain('<article')
    await page.goto('/inventory')
    await waitForHydration(page)
    await expect(page.getByRole('button', { name: 'Galerie', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(sort).toHaveText('Name (A-Z)')

    await page.goto('/inventory?view=list')
    await waitForHydration(page)
    await expect(rows).toHaveCount(4)
    expect(hydrationWarnings).toEqual([])
  })
})
