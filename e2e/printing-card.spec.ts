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
const FAILED_CARD = 'Diese Karte lässt sich gerade nicht zeichnen. Du siehst ein Ersatzbild.'
const ALTERNATE = 46986420
const scan = (id: number) => new RegExp(`cards/${id}\\.jpg$`)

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

/** The interface stays German. */
async function useEnglishCards(page: Page) {
  expect((await page.request.patch('/api/profile', { data: { cardLocale: 'en' } })).ok()).toBe(true)
}

async function expectDrawn(page: Page, alt: string) {
  const image = page.getByRole('dialog').getByRole('img', { name: alt, exact: true })
  await expect(image).toHaveAttribute('src', /^blob:/)
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight])).toEqual([697, 1016])
}

/** The look of the rarity on the drawn card (ADR 0045); null: the plain one. */
async function expectLook(page: Page, look: { foil?: string, name?: string } | null) {
  const card = page.getByRole('dialog').locator('.card-effect')
  if (!look) {
    await expect(page.getByRole('dialog').locator('.foil img')).toHaveAttribute('src', /^blob:/)
    await expect(card).toHaveCount(0)
    return
  }
  for (const attribute of ['foil', 'name'] as const) {
    await (look[attribute]
      ? expect(card).toHaveAttribute(`data-${attribute}`, look[attribute])
      : expect(card).not.toHaveAttribute(`data-${attribute}`))
  }
  // The pictures its layers are made of.
  await expect.poll(() => card.evaluate(element => (element as HTMLElement).style.cssText)).toContain('url("blob:')
}

test.describe('drawn printings (ADR 0038)', () => {
  test('catalog: draws the chosen printing in the card language, and takes it from the cache the next time', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    const drawingRequests = countDrawingRequests(page)
    await registerAndLogin(page)
    await page.goto('/catalog')
    await waitForHydration(page)
    expect(drawingRequests()).toBe(0)

    // The German standard image is drawn too, without a set code.
    await openCard(page, DARK_MAGICIAN, CARD.darkMagician)
    await expect(picker(page)).toHaveText('Standardbild')
    await expectDrawn(page, CARD.darkMagician)

    await choose(page, /LOB-005/)
    await expectDrawn(page, `${CARD.darkMagician}, Printing LOB-005`)
    // Drawn with the library as well, and cached (ADR 0045).
    await expectLook(page, { foil: 'smooth', name: 'gold' })
    const requests = drawingRequests()
    expect(requests).toBeGreaterThan(0)

    // Also after a reload: from the browser cache.
    await choose(page, 'Standardbild')
    await expectDrawn(page, CARD.darkMagician)
    await choose(page, /LOB-005/)
    await expectDrawn(page, `${CARD.darkMagician}, Printing LOB-005`)
    await openCard(page, DARK_MAGICIAN, CARD.darkMagician)
    await expectDrawn(page, CARD.darkMagician)
    await choose(page, /LOB-005/)
    await expectDrawn(page, `${CARD.darkMagician}, Printing LOB-005`)
    await expectLook(page, { foil: 'smooth', name: 'gold' })
    expect(drawingRequests()).toBe(requests)

    // In English, the standard image is the scan. A printing is another drawing.
    await useEnglishCards(page)
    const english = await openCard(page, DARK_MAGICIAN, CARD_EN.darkMagician)
    const image = english.getByRole('img', { name: CARD_EN.darkMagician, exact: true })
    await expect(image).toHaveAttribute('src', scan(DARK_MAGICIAN))
    await english.getByRole('button', { name: 'Artwork 2' }).click()
    await expect(image).toHaveAttribute('src', scan(ALTERNATE))
    expect(drawingRequests()).toBe(requests)
    await choose(page, /LOB-005/)
    await expectDrawn(page, `${CARD_EN.darkMagician}, Printing LOB-005`)
    expect(drawingRequests()).toBeGreaterThan(requests)

    expect(errors).toEqual([])
  })

  test('catalog, German: stays German with another artwork and on the standard image', async ({ page }) => {
    await registerAndLogin(page)
    const dialog = await openCard(page, DARK_MAGICIAN, CARD.darkMagician)
    await expectDrawn(page, CARD.darkMagician)
    const image = dialog.getByRole('img', { name: new RegExp(`^${CARD.darkMagician}`) }).first()
    // Every image from here on, also one that shows for a moment only.
    const shown = await image.evaluateHandle((img: HTMLImageElement) => {
      const urls: string[] = []
      new MutationObserver(() => urls.push(document.querySelector<HTMLImageElement>('[role="dialog"] :is(.foil, .card-effect) img')?.src ?? 'none'))
        .observe(img.closest('[role="dialog"]')!, { subtree: true, childList: true, attributeFilter: ['src'] })
      return urls
    })
    const standard = await image.getAttribute('src')

    await dialog.getByRole('button', { name: 'Artwork 2' }).click()
    await expect(image).not.toHaveAttribute('src', standard!)
    await expectDrawn(page, CARD.darkMagician)
    await choose(page, /LOB-005/)
    await expectDrawn(page, `${CARD.darkMagician}, Printing LOB-005`)
    await choose(page, 'Standardbild')
    await expectDrawn(page, CARD.darkMagician)

    const urls = await shown.jsonValue()
    expect(urls.length).toBeGreaterThan(0)
    expect(urls.filter(url => !url.startsWith('blob:'))).toEqual([])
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
    test(`shows the scan when ${what} can't be loaded, and tries again`, async ({ page }) => {
      await registerAndLogin(page)
      await page.route(url, route => route.abort())
      const dialog = await openCard(page, DARK_MAGICIAN, CARD.darkMagician)
      await expect(dialog.getByText(FAILED_CARD)).toBeVisible()

      await choose(page, /LOB-005/)
      await expect(dialog.getByText(FAILED)).toBeVisible()
      await expect(dialog.getByRole('img', { name: CARD.darkMagician, exact: true })).toHaveAttribute('src', scan(DARK_MAGICIAN))

      await page.unroute(url)
      await dialog.getByRole('button', { name: 'Erneut versuchen' }).click()
      await expectDrawn(page, `${CARD.darkMagician}, Printing LOB-005`)
      await expect(dialog.getByText(FAILED)).toHaveCount(0)
    })
  }

  // The select's icon asks for the artwork too. In English, so that nothing is
  // drawn before the choice.
  for (const [what, url, count] of [['the artwork', `**/api/catalog/artwork/${DARK_MAGICIAN}`, 2], ['a card asset', '**/card-mask.webp', 1]] as const) {
    test(`a request for ${what} that never ends blocks neither the next try nor other cards`, async ({ page }) => {
      await registerAndLogin(page)
      await useEnglishCards(page)
      await page.clock.install()
      const dialog = await openCard(page, DARK_MAGICIAN, CARD_EN.darkMagician)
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
      await expectDrawn(page, `${CARD_EN.darkMagician}, Printing LOB-005`)

      await page.keyboard.press('Escape')
      await page.getByLabel(CARD_EN.potOfGreed, { exact: true }).click()
      await choose(page, /LOB-119/)
      await expectDrawn(page, `${CARD_EN.potOfGreed}, Printing LOB-119`)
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
    await expectDrawn(page, CARD.darkMagician)

    // The only known printing is drawn right away.
    await add({ set_code: 'SDY-006', rarity: 'ur', quantity: 2 })
    await page.reload()
    await expectDrawn(page, `${CARD.darkMagician}, Printing SDY-006`)

    // Of two, the one with more copies, in the catalog too.
    await add({ set_code: 'LOB-005', rarity: 'ur' })
    await openCard(page, DARK_MAGICIAN, CARD.darkMagician)
    await expectDrawn(page, `${CARD.darkMagician}, Printing SDY-006`)
    await choose(page, 'Standardbild')
    await expectDrawn(page, CARD.darkMagician)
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

  test.describe('the look of the rarity (ADR 0045)', () => {
    test('comes with the printing, not with a Common one or the standard image', async ({ page }) => {
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await registerAndLogin(page)
      await openCard(page, DARK_MAGICIAN, CARD.darkMagician)
      await expectDrawn(page, CARD.darkMagician)
      await expectLook(page, null)

      await choose(page, /LOB-005/)
      await expectLook(page, { foil: 'smooth', name: 'gold' })
      const image = page.getByRole('dialog').getByRole('img', { name: `${CARD.darkMagician}, Printing LOB-005`, exact: true })
      await expect(image).toBeVisible()

      await choose(page, /LEDD-ENA01/)
      await expectDrawn(page, `${CARD.darkMagician}, Printing LEDD-ENA01`)
      await expectLook(page, null)
      await choose(page, /LOB-005/)
      await expectLook(page, { foil: 'smooth', name: 'gold' })
      await choose(page, 'Standardbild')
      await expectDrawn(page, CARD.darkMagician)
      await expectLook(page, null)
      expect(errors).toEqual([])
    })

    test('inventory: follows the rarity of the owned copies; the light follows the mouse', async ({ page }) => {
      await registerAndLogin(page)
      for (const rarity of ['utr', 'c', 'pscr']) {
        const data = { catalog_card_id: DARK_MAGICIAN, quantity: 1, set_code: 'LOB-005', rarity }
        expect((await page.request.post('/api/inventory', { data })).ok()).toBe(true)
      }
      await page.goto(`/inventory?card=${DARK_MAGICIAN}`)
      await waitForHydration(page)
      await choose(page, 'LOB-005 (UtR)')
      await expectLook(page, { foil: 'ultimate', name: 'gold' })
      // The same drawing.
      await choose(page, 'LOB-005 (C)')
      await expectLook(page, null)
      await choose(page, 'LOB-005 (PScR)')
      await expectLook(page, { foil: 'prismatic', name: 'rainbow' })

      const card = page.getByRole('dialog').locator('.card-effect')
      const light = () => card.evaluate(element => getComputedStyle(element).getPropertyValue('--fx-hover'))
      expect(await light()).toBe('0')
      await card.hover({ position: { x: 40, y: 60 } })
      await expect.poll(light).toBe('1')
    })

    test('stands still with reduced motion', async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await registerAndLogin(page)
      await openCard(page, DARK_MAGICIAN, CARD.darkMagician)
      await choose(page, /LOB-005/)
      await expectLook(page, { foil: 'smooth', name: 'gold' })

      const card = page.getByRole('dialog').locator('.card-effect')
      await card.hover({ position: { x: 40, y: 60 } })
      expect(await card.evaluate((element) => {
        const style = getComputedStyle(element)
        return [style.getPropertyValue('--fx-hover'), style.getPropertyValue('--fx-x').trim(), style.animationName, element.parentElement!.style.transform]
      })).toEqual(['0', '50%', 'none', ''])
    })
  })

  test('extended art (ADR 0046): drawn where a printing has it, else a choice', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await registerAndLogin(page)
    // The fixture has none of the listed set codes.
    await page.route(`**/api/catalog/cards/${DARK_MAGICIAN}`, async (route) => {
      const response = await route.fetch()
      const detail = await response.json()
      const printing = (setCode: string, rarity: string, rarityKey: string) => ({ ...detail.printings[0], setCode, rarity, rarityKey })
      await route.fulfill({ response, json: { ...detail, printings: [
        printing('MAMS-EN001', 'Grand Master Rare', 'gmr'),
        printing('MAMS-EN001', 'Ultra Rare', 'ur'),
        printing('RA05-EN141', 'Starlight Rare', 'str'),
      ] } })
    })
    const dialog = await openCard(page, DARK_MAGICIAN, CARD.darkMagician)
    const card = dialog.locator('.card-effect')
    const image = card.getByRole('img')
    /** The colour at a place of the picture, in fractions of it. */
    const colour = (x: number, y: number) => image.evaluate(async (img: HTMLImageElement, at) => {
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = img.naturalWidth
      canvas.height = img.naturalHeight
      const context = canvas.getContext('2d')!
      context.drawImage(img, 0, 0)
      return [...context.getImageData(Math.round(at.x * canvas.width), Math.round(at.y * canvas.height), 1, 1).data.slice(0, 3)]
    }, { x, y })

    await choose(page, 'MAMS-EN001 (GMR)')
    await expectLook(page, { foil: 'grandMaster', name: 'silver' })
    await expect(card).toHaveAttribute('data-extended', '')
    // The field for the serial number is black.
    expect(Math.max(...await colour(0.2, 0.945))).toBeLessThan(40)

    await choose(page, 'RA05-EN141 (StR)')
    await expectLook(page, { foil: 'starlight', name: 'rainbow' })
    await expectDrawn(page, `${CARD.darkMagician}, Printing RA05-EN141`)
    await expect(card).toHaveAttribute('data-extended', '')

    await choose(page, 'MAMS-EN001 (UR)')
    await expectDrawn(page, `${CARD.darkMagician}, Printing MAMS-EN001`)
    await expectLook(page, { foil: 'smooth', name: 'gold' })
    await expect(card).not.toHaveAttribute('data-extended')
    const border = await colour(0.01, 0.4)
    await dialog.getByRole('switch', { name: 'Extended Art' }).click()
    await expect(card).toHaveAttribute('data-extended', '')
    await expect(dialog.getByText('nachgebildet aus dem normalen Artwork', { exact: false })).toBeVisible()
    // The artwork covers the border.
    expect(await colour(0.01, 0.4)).not.toEqual(border)
    expect(errors).toEqual([])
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
