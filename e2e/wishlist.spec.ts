import { expect, test } from '@playwright/test'
import { registerAndLogin, waitForHydration } from './helpers/auth'
import { CARD, CARD_EN } from './helpers/cards'

test.describe('wishlist', () => {
  test('add a card from the catalog, manage it, and share it publicly', async ({ page, browser }) => {
    await registerAndLogin(page)
    const profile = await (await page.request.get('/api/profile')).json()

    await page.goto('/catalog')
    await waitForHydration(page)
    // Wait for the debounced search: while it loads, the previous grid stays,
    // dimmed, until the new results arrive (#148); wait so the lookup below
    // hits the new grid. (A toggle that finishes meanwhile is no longer lost, #98.)
    const searched = page.waitForResponse(response => response.url().includes('/api/catalog/cards?q=Kuriboh'))
    await page.getByLabel('Karten suchen').fill('Kuriboh')
    await searched

    // Scope to the card tile (an `<article aria-label="<name>">`, see
    // app/pages/catalog.vue) — "Zur Wunschliste" itself is not unique
    // across cards.
    const kuribohCard = page.getByLabel(CARD.kuriboh, { exact: true })
    await expect(kuribohCard).toBeVisible()

    await kuribohCard.getByRole('button', { name: 'Zur Wunschliste' }).click()
    await expect(kuribohCard.getByRole('button', { name: 'Auf der Wunschliste' })).toBeVisible()

    await page.getByRole('link', { name: 'Wunschliste' }).click()
    await expect(page).toHaveURL('/wishlist')
    await expect(page.getByText(CARD.kuriboh)).toBeVisible()

    // The wishlist's own visibility is now shown on the page itself, not
    // just on /profile (UX review #22); it starts private.
    await expect(page.getByText('Privat', { exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Sichtbarkeit ändern' })).toBeVisible()

    // Quantity starts at 1 — the minus button must not pretend it can go
    // any lower (UX review #25).
    await expect(page.getByRole('button', { name: `Ein Exemplar von ${CARD.kuriboh} entfernen` })).toBeDisabled()

    // Quantity starts at 1 from the catalog toggle; bump it to 3.
    const addOne = page.getByRole('button', { name: `Ein Exemplar von ${CARD.kuriboh} hinzufügen` })
    await addOne.click()
    await addOne.click()
    await expect(page.getByLabel(`Anzahl von ${CARD.kuriboh}`)).toHaveValue('3')
    // The writes are queued, nothing is disabled: the focus stays (#148).
    await expect(addOne).toBeFocused()
    // A quiet "Gespeichert" by the card count, then nothing (#199).
    const status = page.getByTestId('save-status')
    await expect(status).toHaveText('Gespeichert')
    await expect(status).toHaveCount(0)

    const noteInput = page.getByLabel(`Notiz für ${CARD.kuriboh}`)
    await noteInput.fill('1st Edition bitte')
    await noteInput.blur()

    // Both the quantity and the note persist across a reload.
    await page.reload()
    await expect(page.getByLabel(`Anzahl von ${CARD.kuriboh}`)).toHaveValue('3')
    await expect(page.getByLabel(`Notiz für ${CARD.kuriboh}`)).toHaveValue('1st Edition bitte')

    // Publish the wishlist and check it from an anonymous context.
    await page.goto('/profile')
    await waitForHydration(page)
    await page.getByLabel('Wunschliste öffentlich zeigen').click()
    // Same "Gespeichert" feedback as the profile form above it — previously
    // this switch gave no confirmation at all (UX review #22).
    await expect(page.getByText('Gespeichert').last()).toBeVisible()

    await page.goto('/wishlist')
    await expect(page.getByText('Öffentlich', { exact: true })).toBeVisible()

    const anonContext = await browser.newContext()
    const anonPage = await anonContext.newPage()
    await anonPage.goto(`/players/${profile.handle}`)
    await expect(anonPage.getByRole('heading', { name: 'Wunschliste' })).toBeVisible()
    await expect(anonPage.getByText(CARD.kuriboh)).toBeVisible()
    await expect(anonPage.getByText('3×')).toBeVisible()
    await anonContext.close()

    // Remove it again — the list goes back to its empty state.
    await page.goto('/wishlist')
    await waitForHydration(page)
    await page.getByRole('button', { name: `${CARD.kuriboh} von der Wunschliste entfernen` }).click()
    // No toast for a removal: the status outlives the removed row.
    await expect(status).toHaveText('Gespeichert')
    await expect(page.getByText('Noch keine Karten auf der Wunschliste.')).toBeVisible()
  })

  test('links each row to the card\'s Cardmarket page by its English name (#185)', async ({ page }) => {
    await registerAndLogin(page)
    // Number 39: Utopia: the slug drops the colon, the label uses the German name.
    const added = await page.request.post('/api/wishlist', { data: { catalog_card_id: 84013237 } })
    expect(added.ok()).toBe(true)

    await page.goto('/wishlist')
    await waitForHydration(page)
    const link = page.getByRole('link', { name: `${CARD.utopia} bei Cardmarket (öffnet in neuem Tab)` })
    await expect(link).toBeVisible()
    await expect(link).toHaveAttribute('href', 'https://www.cardmarket.com/de/YuGiOh/Cards/Number-39-Utopia')
    await expect(link).toHaveAttribute('target', '_blank')
    await expect(link).toHaveAttribute('rel', /noopener/)
    await expect(link).toHaveAttribute('rel', /noreferrer/)
  })

  test.describe('Cardmarket wants (#241)', () => {
    test.use({ permissions: ['clipboard-read', 'clipboard-write'] })

    test('copies the entries the search finds with their English names', async ({ page }) => {
      await registerAndLogin(page)
      await page.goto('/wishlist')
      await waitForHydration(page)
      const button = page.getByTestId('copy-wants')
      await expect(page.getByText('Noch keine Karten auf der Wunschliste.')).toBeVisible()
      await expect(button).toHaveCount(0)

      for (const data of [{ catalogCardId: 46986414, quantity: 3 }, { catalogCardId: 84013237, quantity: 1 }]) {
        expect((await page.request.post('/api/wishlist', { data })).ok()).toBe(true)
      }
      await page.reload()
      await waitForHydration(page)
      const copied = () => page.evaluate(() => navigator.clipboard.readText())

      // The interface and the cards are German; a quantity just changed counts.
      await page.getByRole('button', { name: `Ein Exemplar von ${CARD.utopia} hinzufügen` }).click()
      await expect(button).toHaveText('Cardmarket-Wants kopieren')
      await button.click()
      await expect(button).toHaveText('Kopiert!')
      await expect(page.getByText('2 Karten für Cardmarket kopiert', { exact: true })).toBeVisible()
      expect((await copied()).split('\n').sort()).toEqual([`2 ${CARD_EN.utopia}`, `3 ${CARD_EN.darkMagician}`])
      await expect(button).toHaveText('Cardmarket-Wants kopieren')

      const search = page.getByLabel('Wunschliste durchsuchen')
      await search.fill('Dunkler')
      await expect(page.getByText(CARD.utopia)).toHaveCount(0)
      await button.click()
      await expect(button).toHaveText('Kopiert!')
      expect(await copied()).toBe(`3 ${CARD_EN.darkMagician}`)

      await search.fill('gibt es nicht')
      await expect(button).toBeDisabled()
    })
  })

  // #196: bought cards go from the wishlist into the inventory and come off the wish.
  test('adds bought cards to the inventory and takes them off the wish', async ({ page }) => {
    await registerAndLogin(page)
    const KURIBOH = 40640057
    const added = await page.request.post('/api/wishlist', { data: { catalog_card_id: KURIBOH, quantity: 3 } })
    expect(added.ok()).toBe(true)

    await page.goto('/wishlist')
    await waitForHydration(page)
    const row = page.locator('main li').filter({ hasText: CARD.kuriboh })
    const dialog = page.getByRole('dialog', { name: 'Karte hinzufügen' })

    // Two of the three arrived: the wish keeps one.
    await row.getByRole('button', { name: 'Zum Inventar' }).click()
    await expect(dialog).toBeVisible()
    const quantity = dialog.getByRole('spinbutton', { name: 'Anzahl' })
    await expect(quantity).toHaveValue('3')
    const settle = dialog.getByRole('checkbox', { name: 'Von der Wunschliste abziehen' })
    await expect(settle).toBeChecked()
    await expect(dialog).toContainText('Danach ist die Karte nicht mehr auf der Wunschliste.')
    await dialog.getByRole('button', { name: 'Eine weniger' }).click()
    await expect(quantity).toHaveValue('2')
    await expect(dialog).toContainText('Danach bleibt 1 Exemplar auf der Wunschliste.')
    await dialog.getByRole('button', { name: 'Hinzufügen', exact: true }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByText(`${CARD.kuriboh} ins Inventar übernommen (2 Exemplare)`, { exact: true })).toBeVisible()
    await expect(page.getByLabel(`Anzahl von ${CARD.kuriboh}`)).toHaveValue('1')
    await expect(row).toContainText('Besitz: 2')

    // The last one: the wish is met and leaves the list.
    await row.getByRole('button', { name: 'Zum Inventar' }).click()
    await expect(quantity).toHaveValue('1')
    await dialog.getByRole('button', { name: 'Hinzufügen', exact: true }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByText('Noch keine Karten auf der Wunschliste.')).toBeVisible()

    const owned = await (await page.request.get(`/api/inventory/owned-quantities?ids=${KURIBOH}`)).json()
    expect(owned).toEqual({ [KURIBOH]: 3 })
  })
})
