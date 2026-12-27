import { expect, test } from '@playwright/test'
import { registerAndLogin, waitForHydration } from './helpers/auth'
import { acceptConfirm } from './helpers/confirm'
import { CARD } from './helpers/cards'

// Passcodes from the seeded E2E catalog fixture
// (server/db/fixtures/catalog-fixture.ts).
const DARK_MAGICIAN = 46986414
const STARDUST_DRAGON = 44508094
const ODD_EYES_PENDULUM_DRAGON = 16178683
const BLUE_EYES_ULTIMATE_DRAGON = 23995346
const POT_OF_GREED = 55144522

test.describe('deckbuilder', () => {
  test('builds a deck from owned cards and tracks availability', async ({ page }) => {
    await registerAndLogin(page)

    // Seed the inventory through the API — `page.request` shares the page's
    // session cookie, so this is the same authenticated user.
    for (const [catalogCardId, quantity] of [[DARK_MAGICIAN, 2], [STARDUST_DRAGON, 1]] as const) {
      const response = await page.request.post('/api/inventory', {
        data: { catalog_card_id: catalogCardId, quantity },
      })
      expect(response.ok()).toBe(true)
    }

    // --- Create a deck ------------------------------------------------------
    await page.goto('/decks')
    await waitForHydration(page)
    await expect(page.getByText('Noch keine Decks')).toBeVisible()

    await page.getByRole('button', { name: 'Neues Deck' }).first().click()
    await page.getByLabel('Deckname').fill('Test Deck')
    await page.getByRole('button', { name: 'Erstellen' }).click()

    await expect(page).toHaveURL(/\/decks\/[0-9a-f-]{36}$/)
    await expect(page.getByRole('heading', { name: 'Test Deck' })).toBeVisible()

    const mainCount = page.getByLabel('Anzahl im Main Deck')
    const extraCount = page.getByLabel('Anzahl im Extra Deck')
    await expect(mainCount).toHaveText('0/40–60')

    // --- Add 3× Dark Magician while owning only 2 ---------------------------
    await page.getByLabel('Karten für das Deck suchen').fill('Dark Magician')
    const addDarkMagician = page.getByRole('button', { name: `${CARD.darkMagician} zum Main Deck hinzufügen`, exact: true })

    await addDarkMagician.click()
    await expect(mainCount).toHaveText('1/40–60')
    await addDarkMagician.click()
    await expect(mainCount).toHaveText('2/40–60')
    await addDarkMagician.click()
    await expect(mainCount).toHaveText('3/40–60')
    // A quiet "Gespeichert" by the card count, then nothing (#199).
    const status = page.getByTestId('save-status')
    await expect(status).toHaveText('Gespeichert')
    await expect(status).toHaveCount(0)

    // Availability: 3 needed, 2 owned (and free), so red.
    const shortfall = page.getByTestId('row-availability')
    await expect(shortfall).toBeVisible()
    await expect(shortfall).toHaveText('2 im Besitz · 2 frei 3 benötigt')
    await expect(shortfall).toHaveAttribute('data-availability', 'not_owned')

    // --- An Extra Deck monster cannot go into the Main Deck -----------------
    await page.getByLabel('Karten für das Deck suchen').fill('Stardust')
    await expect(page.getByRole('button', { name: `${CARD.stardustDragon} zum Main Deck hinzufügen`, exact: true })).toBeDisabled()

    await page.getByRole('button', { name: `${CARD.stardustDragon} zum Extra Deck hinzufügen`, exact: true }).click()
    await expect(extraCount).toHaveText('1/15')
    await expect(mainCount).toHaveText('3/40–60')
    await expect(page.getByText('4 Karten insgesamt')).toBeVisible()

    // An undersized main deck is a warning, not an error.
    await expect(page.getByText('Das Main Deck hat 3 Karten', { exact: false })).toBeVisible()

    // --- Back to the list ---------------------------------------------------
    await page.getByRole('link', { name: 'Zurück zu den Decks' }).click()
    await expect(page).toHaveURL('/decks')

    const deckCard = page.getByRole('listitem').filter({ hasText: 'Test Deck' })
    await expect(deckCard).toContainText('Main')
    await expect(deckCard).toContainText('Extra')
    await expect(deckCard).toContainText('4 Karten')
    await expect(deckCard.getByText('1 fehlt im Besitz')).toBeVisible()

    // --- Search by a contained card -----------------------------------------
    const deckSearch = page.getByLabel('Decks durchsuchen')

    // Start from a term that matches nothing, so finding the deck by a card
    // name afterwards is a real state change rather than an unfiltered list.
    await deckSearch.fill('zzz')
    await expect(page.getByText('Keine Decks gefunden')).toBeVisible()
    await expect(page.getByRole('listitem').filter({ hasText: 'Test Deck' })).toHaveCount(0)

    // "Stardust" is not part of the deck name — it only matches a card in it.
    await deckSearch.fill('Stardust')
    await expect(page.getByRole('listitem').filter({ hasText: 'Test Deck' })).toBeVisible()
    await expect(page.getByText('Keine Decks gefunden')).toHaveCount(0)

    // --- Delete the deck ----------------------------------------------------
    // Reload instead of clearing the search box: a pending debounced refresh
    // would re-render the list under the open dropdown.
    await page.goto('/decks')
    await waitForHydration(page)
    await expect(page.getByRole('listitem').filter({ hasText: 'Test Deck' })).toBeVisible()

    await page.getByRole('button', { name: 'Optionen für Test Deck' }).click()
    await page.getByRole('menuitem', { name: 'Löschen' }).click()
    await acceptConfirm(page)

    await expect(page.getByText('Noch keine Decks')).toBeVisible()
  })
})

test.describe('deckbuilder on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('keeps the add panel below the deck and collapsible', async ({ page }) => {
    await registerAndLogin(page)

    const response = await page.request.post('/api/inventory', {
      data: { catalog_card_id: DARK_MAGICIAN, quantity: 2 },
    })
    expect(response.ok()).toBe(true)

    await page.goto('/decks')
    await waitForHydration(page)
    await page.getByRole('button', { name: 'Neues Deck' }).first().click()
    await page.getByLabel('Deckname').fill('Handy Deck')
    await page.getByRole('button', { name: 'Erstellen' }).click()
    await expect(page).toHaveURL(/\/decks\/[0-9a-f-]{36}$/)

    // An empty deck opens with the add panel expanded.
    const search = page.getByLabel('Karten für das Deck suchen')
    const mainCount = page.getByLabel('Anzahl im Main Deck')
    const addDarkMagician = page.getByRole('button', { name: `${CARD.darkMagician} zum Main Deck hinzufügen`, exact: true })
    await expect(search).toBeVisible()

    await search.fill('Dark Magician')
    await addDarkMagician.click()
    await expect(mainCount).toHaveText('1/40–60')

    // Once the deck has cards, the panel starts collapsed on a phone.
    await page.reload()
    await waitForHydration(page)
    await expect(mainCount).toHaveText('1/40–60')
    await expect(search).toBeHidden()

    // The header shortcut opens it again.
    await page.getByRole('button', { name: 'Karten hinzufügen', exact: true }).click()
    await expect(search).toBeVisible()

    await search.fill('Dark Magician')
    await addDarkMagician.click()
    await expect(mainCount).toHaveText('2/40–60')

    await page.getByRole('button', { name: 'Ausblenden', exact: true }).click()
    await expect(search).toBeHidden()
  })

  test('renames and deletes the deck from the "Weitere Aktionen" menu', async ({ page }) => {
    await registerAndLogin(page)

    const response = await page.request.post('/api/decks', { data: { name: 'Menü Deck' } })
    expect(response.ok()).toBe(true)
    const deck = await response.json() as { id: string }

    await page.goto(`/decks/${deck.id}`)
    await waitForHydration(page)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Menü Deck')

    await page.getByRole('button', { name: 'Weitere Aktionen' }).click()
    await page.getByRole('menuitem', { name: 'Umbenennen' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Deckname').fill('Umbenanntes Deck')
    await dialog.getByRole('button', { name: 'Speichern' }).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Umbenanntes Deck')

    await page.getByRole('button', { name: 'Weitere Aktionen' }).click()
    await page.getByRole('menuitem', { name: 'Löschen' }).click()
    await acceptConfirm(page)
    await expect(page).toHaveURL('/decks')
  })

  test('chooses the deck cover from a row menu (#49)', async ({ page }) => {
    await registerAndLogin(page)

    const response = await page.request.post('/api/decks', {
      data: {
        name: 'Titelkarten Deck',
        cards: [
          { catalog_card_id: DARK_MAGICIAN, section: 'main', quantity: 1 },
          { catalog_card_id: POT_OF_GREED, section: 'main', quantity: 1 },
        ],
      },
    })
    expect(response.ok()).toBe(true)
    const deck = await response.json() as { id: string }

    // The fixture's card images are external, so the tile's cover is
    // checked through the API instead of the <img>.
    const listedCoverId = async () => {
      const list = await (await page.request.get('/api/decks')).json() as {
        items: Array<{ id: string, cover: { catalogCardId: number } | null }>
      }
      return list.items.find(item => item.id === deck.id)?.cover?.catalogCardId
    }

    await page.goto(`/decks/${deck.id}`)
    await waitForHydration(page)
    const darkMagicianRow = page.locator(`li:has(p[title="${CARD.darkMagician}"])`)
    const potOfGreedRow = page.locator(`li:has(p[title="${CARD.potOfGreed}"])`)

    // By rule, the Main Deck monster is the cover.
    await expect(darkMagicianRow.getByText('Titelkarte (automatisch)')).toBeVisible()
    await expect(potOfGreedRow.getByText(/Titelkarte/)).toHaveCount(0)

    await page.getByRole('button', { name: `Optionen für ${CARD.potOfGreed}`, exact: true }).click()
    await page.getByRole('menuitem', { name: 'Als Titelkarte festlegen' }).click()

    await expect(potOfGreedRow.getByText('Titelkarte', { exact: true })).toBeVisible()
    await expect(darkMagicianRow.getByText(/Titelkarte/)).toHaveCount(0)
    expect(await listedCoverId()).toBe(POT_OF_GREED)

    await page.getByRole('button', { name: `Optionen für ${CARD.potOfGreed}`, exact: true }).click()
    await page.getByRole('menuitem', { name: 'Titelkarte automatisch wählen' }).click()

    await expect(darkMagicianRow.getByText('Titelkarte (automatisch)')).toBeVisible()
    await expect(potOfGreedRow.getByText(/Titelkarte/)).toHaveCount(0)
    expect(await listedCoverId()).toBe(DARK_MAGICIAN)
  })
})

test.describe('deckbuilder at 1024px', () => {
  // The `lg` breakpoint: the sidebar and the sticky add panel both take their
  // width here, which used to squeeze the title to "Cyb…" (#40).
  test.use({ viewport: { width: 1024, height: 768 } })

  test('keeps the deck name and card names readable and pages the add panel', async ({ page }) => {
    await registerAndLogin(page)

    const deckName = 'Cyber Dragon Infinity Kontrolle Deck'
    const response = await page.request.post('/api/decks', {
      data: {
        name: deckName,
        cards: [
          { catalog_card_id: ODD_EYES_PENDULUM_DRAGON, section: 'main', quantity: 1 },
          { catalog_card_id: BLUE_EYES_ULTIMATE_DRAGON, section: 'extra', quantity: 1 },
        ],
      },
    })
    expect(response.ok()).toBe(true)
    const deck = await response.json() as { id: string }

    await page.goto(`/decks/${deck.id}`)
    await waitForHydration(page)

    // The title shows in full — no ellipsis.
    const heading = page.getByRole('heading', { level: 1 })
    await expect(heading).toHaveText(deckName)
    expect(await heading.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)

    // Card names get real width and are not clipped.
    for (const cardName of [CARD.oddEyesPendulumDragon, CARD.blueEyesUltimateDragon]) {
      const nameLine = page.locator(`p[title="${cardName}"]`)
      await expect(nameLine).toHaveText(cardName)
      const box = await nameLine.boundingBox()
      expect(box!.width, `${cardName} width`).toBeGreaterThanOrEqual(150)
      expect(
        await nameLine.evaluate(element => element.scrollHeight <= element.clientHeight + 1),
        `${cardName} clipped`,
      ).toBe(true)
    }

    const horizontalOverflow = await page.evaluate(() =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(horizontalOverflow).toBeLessThanOrEqual(0)

    await expect(page.getByRole('button', { name: 'Teilen' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Weitere Aktionen' })).toBeVisible()
    await expect(page.getByRole('combobox', { name: 'Format' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Karten hinzufügen', exact: true })).toBeHidden()

    // Settings on the left, the overflow menu last at the right end of its
    // row (#198). The actions may wrap below the settings here, so the right
    // edge is only compared within the overflow menu's row.
    const toolbar = page.getByTestId('deck-toolbar')
    const edges = await toolbar.locator('button:visible').evaluateAll(buttons => buttons.map((button) => {
      const box = button.getBoundingClientRect()
      return { name: button.getAttribute('aria-label') ?? button.textContent?.trim() ?? '', top: box.top, left: box.left, right: box.right }
    }))
    const format = edges.find(edge => edge.name === 'Format')!
    const more = edges.find(edge => edge.name === 'Weitere Aktionen')!
    expect(Math.min(...edges.map(edge => edge.left))).toBe(format.left)
    expect(edges.at(-1)!.name).toBe('Weitere Aktionen')
    const moreRow = edges.filter(edge => Math.abs(edge.top - more.top) < 1)
    expect(Math.max(...moreRow.map(edge => edge.right))).toBe(more.right)

    // --- "Mehr laden" in the add panel (#31) ----------------------------------
    await page.getByRole('checkbox', { name: 'Auch Katalogkarten anzeigen' }).click()
    const countLine = page.getByText(/^\s*12 von \d+ Karten\s*$/)
    await expect(countLine).toBeVisible()
    const total = Number((await countLine.textContent())!.match(/von (\d+)/)![1])

    await page.getByRole('button', { name: 'Mehr laden' }).click()
    // Alphabetically the 14th fixture card, i.e. on page 2.
    await expect(page.getByRole('button', { name: `${CARD.summonedSkull} zum Main Deck hinzufügen`, exact: true })).toBeVisible()
    if (total <= 24) {
      await expect(page.getByRole('button', { name: 'Mehr laden' })).toHaveCount(0)
    }
  })
})

test.describe('deck cover hint', () => {
  test('hints at an inactive chosen cover and clears it (#57)', async ({ page }) => {
    await registerAndLogin(page)

    const response = await page.request.post('/api/decks', {
      data: {
        name: 'Inaktive Titelkarte',
        cards: [
          { catalog_card_id: DARK_MAGICIAN, section: 'main', quantity: 1 },
          { catalog_card_id: POT_OF_GREED, section: 'main', quantity: 1 },
        ],
      },
    })
    expect(response.ok()).toBe(true)
    const deck = await response.json() as { id: string }

    await page.goto(`/decks/${deck.id}`)
    const potOfGreedRow = page.locator(`li:has(p[title="${CARD.potOfGreed}"])`)

    await page.getByRole('button', { name: `Optionen für ${CARD.potOfGreed}`, exact: true }).click()
    await page.getByRole('menuitem', { name: 'Als Titelkarte festlegen' }).click()
    await expect(potOfGreedRow.getByText('Titelkarte', { exact: true })).toBeVisible()

    // Removing the chosen card keeps the choice (ADR 0012); the editor says so.
    await page.getByRole('button', { name: `${CARD.potOfGreed} aus dem Main Deck entfernen`, exact: true }).click()
    const hintTitle = page.getByText('Gewählte Titelkarte nicht aktiv')
    await expect(hintTitle).toBeVisible()
    await expect(page.getByText(`"${CARD.potOfGreed}" ist nicht mehr im Main oder Extra Deck`)).toBeVisible()

    await page.getByRole('button', { name: 'Auswahl aufheben', exact: true }).click()
    await expect(hintTitle).toHaveCount(0)

    const detail = await (await page.request.get(`/api/decks/${deck.id}`)).json() as { inactiveCoverChoice: unknown }
    expect(detail.inactiveCoverChoice).toBeNull()
  })
})
