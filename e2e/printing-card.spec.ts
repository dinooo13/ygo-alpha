import type { Page } from '@playwright/test'
import { expect, test } from '@playwright/test'
import { registerAndLogin, waitForHydration } from './helpers/auth'
import { CARD, CARD_EN } from './helpers/cards'

// The chosen printing is drawn in the browser (ADR 0038). The fixture's
// artwork is a placeholder; what a drawn card looks like needs a human eye.

const DARK_MAGICIAN = 46986414
const POT_OF_GREED = 55144522
const ODD_EYES = 16178683
const DECODE_TALKER = 1861629

const FAILED = 'Dieses Printing lässt sich gerade nicht zeichnen. Du siehst das Standardbild.'

/** Counts the requests for the drawing library and its assets. */
function countDrawingRequests(page: Page) {
  const urls: string[] = []
  page.on('request', (request) => {
    if (/\/(on-demand|card-assets)\//.test(request.url())) {
      urls.push(request.url())
    }
  })
  return () => urls.length
}

async function openCard(page: Page, id: number, name: string) {
  await page.goto(`/catalog?card=${id}`)
  await waitForHydration(page)
  const dialog = page.getByRole('dialog', { name })
  await expect(picker(page)).toBeVisible()
  return dialog
}

function picker(page: Page) {
  return page.getByTestId('card-printing')
}

async function choose(page: Page, option: string | RegExp) {
  await picker(page).click()
  await page.getByRole('option', { name: option }).click()
}

async function expectDrawn(page: Page, alt: string) {
  const image = page.getByRole('dialog').getByRole('img', { name: alt, exact: true })
  await expect(image).toHaveAttribute('src', /^blob:/)
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight])).toEqual([697, 1016])
}

test.describe('drawn printings (ADR 0038)', () => {
  test('catalog: draws the chosen printing in the card language, and takes it from the cache the next time', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    const drawingRequests = countDrawingRequests(page)
    await registerAndLogin(page)

    const dialog = await openCard(page, DARK_MAGICIAN, CARD.darkMagician)
    await expect(dialog.getByRole('img', { name: CARD.darkMagician, exact: true })).toBeVisible()
    await expect(picker(page)).toHaveText('Standardbild')
    expect(drawingRequests()).toBe(0)

    await choose(page, /LOB-005/)
    await expectDrawn(page, `${CARD.darkMagician}, Printing LOB-005`)
    const requests = drawingRequests()
    expect(requests).toBeGreaterThan(0)

    // Also after a reload: from the browser cache.
    await choose(page, 'Standardbild')
    await expect(dialog.getByRole('img', { name: CARD.darkMagician, exact: true })).toBeVisible()
    await choose(page, /LOB-005/)
    await expectDrawn(page, `${CARD.darkMagician}, Printing LOB-005`)
    await openCard(page, DARK_MAGICIAN, CARD.darkMagician)
    await choose(page, /LOB-005/)
    await expectDrawn(page, `${CARD.darkMagician}, Printing LOB-005`)
    expect(drawingRequests()).toBe(requests)

    // Another card language is another drawing.
    await page.request.patch('/api/profile', { data: { cardLocale: 'en' } })
    await openCard(page, DARK_MAGICIAN, CARD_EN.darkMagician)
    await choose(page, /LOB-005/)
    await expectDrawn(page, `${CARD_EN.darkMagician}, Printing LOB-005`)
    expect(drawingRequests()).toBeGreaterThan(requests)

    expect(errors).toEqual([])
  })

  test('draws a Spell, a Pendulum and a Link Monster', async ({ page }) => {
    await registerAndLogin(page)

    for (const [id, name, setCode] of [
      [POT_OF_GREED, CARD.potOfGreed, 'LOB-119'],
      [ODD_EYES, CARD.oddEyesPendulumDragon, 'DUEA-EN004'],
      [DECODE_TALKER, CARD.decodeTalker, 'YS17-EN041'],
    ] as const) {
      await openCard(page, id, name)
      await choose(page, new RegExp(setCode))
      await expectDrawn(page, `${name}, Printing ${setCode}`)
    }
  })

  for (const [what, url] of [['the artwork', '**/api/catalog/artwork/**'], ['the card assets', '**/card-assets/**']] as const) {
    test(`keeps the standard image when ${what} can't be loaded, and tries again`, async ({ page }) => {
      await registerAndLogin(page)
      const dialog = await openCard(page, DARK_MAGICIAN, CARD.darkMagician)
      await page.route(url, route => route.abort())

      await choose(page, /LOB-005/)
      await expect(dialog.getByText(FAILED)).toBeVisible()
      await expect(dialog.getByRole('img', { name: CARD.darkMagician, exact: true })).toBeVisible()

      await page.unroute(url)
      await dialog.getByRole('button', { name: 'Erneut versuchen' }).click()
      await expectDrawn(page, `${CARD.darkMagician}, Printing LOB-005`)
      await expect(dialog.getByText(FAILED)).toHaveCount(0)
    })
  }

  // The select's icon asks for the artwork too.
  for (const [what, url, count] of [['the artwork', `**/api/catalog/artwork/${DARK_MAGICIAN}`, 2], ['a card asset', '**/card-mask.webp', 1]] as const) {
    test(`a request for ${what} that never ends blocks neither the next try nor other cards`, async ({ page }) => {
      await registerAndLogin(page)
      await page.clock.install()
      const dialog = await openCard(page, DARK_MAGICIAN, CARD.darkMagician)
      let hangs = true
      let unanswered = 0
      await page.route(url, async (route) => {
        if (!hangs) {
          await route.continue()
          return
        }
        unanswered++
      })

      await choose(page, /LOB-005/)
      await expect.poll(() => unanswered).toBe(count)
      // The time limit of a drawing and of each of its images.
      await page.clock.fastForward(15_000)
      await expect(dialog.getByText(FAILED)).toBeVisible()

      // Not `unroute`: that would let the first request through.
      hangs = false
      await dialog.getByRole('button', { name: 'Erneut versuchen' }).click()
      await expectDrawn(page, `${CARD.darkMagician}, Printing LOB-005`)

      await page.keyboard.press('Escape')
      await page.getByLabel(CARD.potOfGreed, { exact: true }).click()
      await choose(page, /LOB-119/)
      await expectDrawn(page, `${CARD.potOfGreed}, Printing LOB-119`)
    })
  }

  test('inventory and catalog: start with the owned printing', async ({ page }) => {
    await registerAndLogin(page)
    const add = async (data: Record<string, unknown>) => {
      const response = await page.request.post('/api/inventory', { data: { catalog_card_id: DARK_MAGICIAN, quantity: 1, ...data } })
      expect(response.ok()).toBe(true)
    }
    await add({})

    // Without a known printing there is nothing to choose.
    await page.goto(`/inventory?card=${DARK_MAGICIAN}`)
    await waitForHydration(page)
    const dialog = page.getByRole('dialog', { name: CARD.darkMagician })
    await expect(dialog.getByRole('heading', { name: 'Im Inventar' })).toBeVisible()
    await expect(dialog.getByText('Der ultimative Hexer', { exact: false })).toBeVisible()
    await expect(picker(page)).toHaveCount(0)

    // The only known printing is drawn right away.
    await add({ set_code: 'SDY-006', rarity: 'ur', quantity: 2 })
    await page.reload()
    await expectDrawn(page, `${CARD.darkMagician}, Printing SDY-006`)

    // Of two, the one with more copies, in the catalog too.
    await add({ set_code: 'LOB-005', rarity: 'ur' })
    await openCard(page, DARK_MAGICIAN, CARD.darkMagician)
    await expectDrawn(page, `${CARD.darkMagician}, Printing SDY-006`)
    await choose(page, 'Standardbild')
    await expect(dialog.getByRole('img', { name: CARD.darkMagician, exact: true })).toBeVisible()
    await page.goto(`/inventory?card=${DARK_MAGICIAN}`)
    await waitForHydration(page)
    await expectDrawn(page, `${CARD.darkMagician}, Printing SDY-006`)
    await picker(page).click()
    await expect(page.getByRole('option')).toHaveCount(3)

    // Else the one of the row it is opened from.
    await page.goto('/inventory')
    await waitForHydration(page)
    await page.locator('main li').filter({ hasText: 'LOB-005' }).getByRole('button', { name: CARD.darkMagician, exact: true }).click()
    await expectDrawn(page, `${CARD.darkMagician}, Printing LOB-005`)
  })

  test('phone: the drawn card is in view after the choice', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await registerAndLogin(page)
    await openCard(page, DARK_MAGICIAN, CARD.darkMagician)

    // Without `scroll`, Playwright itself scrolls the select to the top when it
    // has to retry the click because the dialog is still opening.
    await picker(page).click({ scroll: 'none' })
    await page.getByRole('option', { name: /LOB-005/ }).click({ scroll: 'none' })

    await expectDrawn(page, `${CARD.darkMagician}, Printing LOB-005`)
    await expect(page.getByRole('dialog').getByRole('img', { name: `${CARD.darkMagician}, Printing LOB-005` })).toBeInViewport({ ratio: 1 })
    await expect(picker(page)).toBeInViewport()
  })
})
