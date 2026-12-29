import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { registerAndLogin, waitForHydration } from './helpers/auth'
import { CARD } from './helpers/cards'

// #237: a deck row shows its card as often as it is in the deck.
const DARK_MAGICIAN = 46986414
const KURIBOH = 40640057

/** The cards of a row's stack, the front one included. */
function copies(row: Locator): Locator {
  return row.getByTestId('card-copies').locator(':scope > *')
}

function editorRow(page: Page, name: string): Locator {
  return page.locator('main li').filter({ has: page.getByRole('spinbutton', { name: `Anzahl von ${name} im Main Deck` }) })
}

test('the copies of a card are stacked in the editor and the shared deck view', async ({ page }) => {
  await registerAndLogin(page)
  const response = await page.request.post('/api/decks', {
    data: {
      name: 'Kopien',
      cards: [
        { catalog_card_id: DARK_MAGICIAN, section: 'main', quantity: 1 },
        { catalog_card_id: KURIBOH, section: 'main', quantity: 5 },
      ],
    },
  })
  expect(response.ok()).toBe(true)
  const { id } = await response.json() as { id: string }

  // The deck column is narrow here; the copies overlap downwards and the row grows.
  await page.setViewportSize({ width: 1024, height: 768 })
  await page.goto(`/decks/${id}`)
  await waitForHydration(page)

  const magician = editorRow(page, CARD.darkMagician)
  const more = magician.getByRole('button', { name: `Eine Kopie von ${CARD.darkMagician} zum Main Deck hinzufügen` })
  await expect(copies(magician)).toHaveCount(1)
  await expect(copies(editorRow(page, CARD.kuriboh))).toHaveCount(3)
  await expect(editorRow(page, CARD.kuriboh).getByTestId('card-copies-count')).toHaveText('5×')

  // The stack grows with the stepper, which stays where it is under the pointer.
  const moreTop = async () => (await more.boundingBox())!.y - (await magician.boundingBox())!.y
  const before = await moreTop()
  await more.click()
  await expect(copies(magician)).toHaveCount(2)
  const saved = page.waitForResponse(response => response.url().endsWith(`/api/decks/${id}/cards`) && response.request().postDataJSON()?.quantity === 3)
  await more.click()
  await expect(copies(magician)).toHaveCount(3)
  expect(await moreTop()).toBeCloseTo(before, 0)

  // A click on a copy behind opens the card, like the rest of the row.
  await copies(magician).first().click({ position: { x: 4, y: 20 }, force: true })
  await expect(page.getByRole('dialog', { name: CARD.darkMagician })).toBeVisible()
  expect((await saved).ok()).toBe(true)

  await page.setViewportSize({ width: 390, height: 844 })
  const profile = await (await page.request.get('/api/profile')).json() as { handle: string }
  await page.goto(`/players/${profile.handle}/decks/${id}`)
  const shared = page.locator('main li').filter({ hasText: CARD.darkMagician })
  await expect(shared).toContainText('3×')
  await expect(copies(shared)).toHaveCount(3)
})
