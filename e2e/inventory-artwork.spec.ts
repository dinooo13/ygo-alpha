import type { Page } from '@playwright/test'
import { expect, test } from '@playwright/test'
import { registerAndLogin, waitForHydration } from './helpers/auth'
import { CARD, CARD_EN } from './helpers/cards'

// The artwork of owned copies (#226, ADR 0041). In the fixture, Dark Magician
// has two artworks and Pot of Greed one.

const DARK_MAGICIAN = 46986414
const ALTERNATE = 46986420
const POT_OF_GREED = 55144522

async function add(page: Page, data: Record<string, unknown> = {}) {
  const response = await page.request.post('/api/inventory', { data: { catalog_card_id: DARK_MAGICIAN, quantity: 1, ...data } })
  expect(response.ok()).toBe(true)
}

const rows = (page: Page, name: string = CARD.darkMagician) =>
  page.locator('main li').filter({ has: page.getByRole('button', { name, exact: true }) })

/** The artworks the list's rows show, by the id in the image's URL. */
async function expectRowImages(page: Page, ids: number[], name: string) {
  await expect(rows(page, name)).toHaveCount(ids.length)
  for (const [index, id] of ids.entries()) {
    await expect(rows(page, name).nth(index).locator('img')).toHaveAttribute('src', new RegExp(`cards_small/${id}\\.jpg$`))
  }
}

/** Resolves with the artwork ids asked for while a printing is drawn. */
async function drawnArtworks(page: Page, action: () => Promise<void>, alt: string) {
  const ids: number[] = []
  const listen = (request: { url: () => string, resourceType: () => string }) => {
    const id = /\/api\/catalog\/artwork\/(\d+)/.exec(request.url())?.[1]
    if (id) {
      ids.push(Number(id))
    }
  }
  page.on('request', listen)
  await action()
  await expect(page.getByRole('dialog').getByRole('img', { name: alt, exact: true })).toHaveAttribute('src', /^blob:/)
  page.off('request', listen)
  return ids
}

test.describe('artwork of owned copies (ADR 0041)', () => {
  // The list's scans come from the image host.
  test.beforeEach(async ({ page }) => {
    await page.route('https://images.ygoprodeck.com/**', route => route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="59" height="86"/>',
    }))
  })

  test('"Add card" and the panel pick it; two entries stay apart after a reload and merge again', async ({ page }) => {
    // English cards: the panel shows an entry without a printing as the scan,
    // whose URL says which artwork it is.
    const name = CARD_EN.darkMagician
    await registerAndLogin(page)
    await page.request.patch('/api/profile', { data: { cardLocale: 'en' } })
    await add(page)

    // Through the catalog's "Add card".
    await page.goto(`/catalog?card=${DARK_MAGICIAN}`)
    await waitForHydration(page)
    await page.getByRole('dialog', { name: name }).getByRole('button', { name: 'Zum Inventar' }).click()
    const form = page.getByRole('dialog', { name: 'Karte hinzufügen' })
    const picker = form.getByRole('group', { name: 'Artwork' })
    await expect(picker.getByRole('button', { name: 'Standard-Artwork' })).toHaveAttribute('aria-pressed', 'true')
    await picker.getByRole('button', { name: 'Artwork 2' }).click()
    await form.getByRole('button', { name: 'Hinzufügen', exact: true }).click()
    await expect(form).toHaveCount(0)

    await page.goto('/inventory?view=list&sort=name')
    await waitForHydration(page)
    await expectRowImages(page, [DARK_MAGICIAN, ALTERNATE], name)
    await expect(rows(page, name).nth(0)).not.toContainText('Artwork')
    await expect(rows(page, name).nth(1)).toContainText('Artwork 2')
    await page.reload()
    await expectRowImages(page, [DARK_MAGICIAN, ALTERNATE], name)
    await waitForHydration(page)

    // The enlarged image is the entry's own, for the standard one too.
    const panel = page.getByRole('dialog', { name: name })
    const large = panel.getByRole('img', { name: name, exact: true })
    await rows(page, name).nth(0).getByRole('button', { name: name, exact: true }).click()
    await expect(panel.locator('[data-focused] [data-artwork-select]')).toHaveText('Standard-Artwork')
    await expect(large).toHaveAttribute('src', new RegExp(`${DARK_MAGICIAN}\\.jpg$`))
    await page.keyboard.press('Escape')
    await rows(page, name).nth(1).getByRole('button', { name: name, exact: true }).click()
    await expect(panel.locator('[data-focused] [data-artwork-select]')).toHaveText('Artwork 2')
    await expect(large).toHaveAttribute('src', new RegExp(`${ALTERNATE}\\.jpg$`))

    // Back to the standard one: the entries become one.
    await panel.locator('[data-focused] [data-artwork-select]').click()
    await page.getByRole('group', { name: /^Artwork: Ohne Sammlung/ }).getByRole('button', { name: 'Standard-Artwork' }).click()
    await expect(panel.locator('[data-artwork-select]')).toHaveCount(1)
    await expect(panel.locator('[data-artwork-select]')).toBeFocused()
    await expect(panel.getByRole('spinbutton', { name: 'Anzahl in Ohne Sammlung' })).toHaveValue('2')
    await expect(large).toHaveAttribute('src', new RegExp(`${DARK_MAGICIAN}\\.jpg$`))
    await page.keyboard.press('Escape')
    await expect(rows(page, name)).toHaveCount(1)
  })

  test('German: the panel stays German when only the artwork of the shown entry changes', async ({ page }) => {
    await registerAndLogin(page)
    // Next to copies of which nothing is known, the image used to jump to those.
    await add(page)
    await add(page, { set_code: 'SDY-006', rarity: 'ur', artwork_id: ALTERNATE, quantity: 2 })
    await page.goto(`/inventory?card=${DARK_MAGICIAN}`)
    await waitForHydration(page)
    const panel = page.getByRole('dialog', { name: CARD.darkMagician })
    const printing = panel.getByRole('img', { name: `${CARD.darkMagician}, Printing SDY-006`, exact: true })
    await expect(printing).toHaveAttribute('src', /^blob:/)
    const before = await printing.getAttribute('src')

    await panel.locator('[data-artwork-select]').filter({ hasText: 'Artwork 2' }).click()
    await page.getByRole('group', { name: /^Artwork: / }).getByRole('button', { name: 'Standard-Artwork' }).click()
    await expect(panel.locator('[data-artwork-select]').filter({ hasText: 'Artwork 2' })).toHaveCount(0)
    await expect(page.getByTestId('card-printing')).toHaveText('SDY-006 (UR)')
    await expect(printing).not.toHaveAttribute('src', before!)
    await expect(printing).toHaveAttribute('src', /^blob:/)

    await page.getByTestId('card-printing').click()
    await page.getByRole('option', { name: 'Standardbild' }).click()
    await expect(panel.getByRole('img', { name: CARD.darkMagician, exact: true })).toHaveAttribute('src', /^blob:/)
  })

  test('a drawn printing has the entry\'s artwork, in German and in English', async ({ page }) => {
    await registerAndLogin(page)
    await add(page, { set_code: 'SDY-006', rarity: 'ur', artwork_id: ALTERNATE })

    const german = await drawnArtworks(page, async () => {
      await page.goto(`/inventory?card=${DARK_MAGICIAN}`)
    }, `${CARD.darkMagician}, Printing SDY-006`)
    expect(german).toContain(ALTERNATE)
    expect(german).not.toContain(DARK_MAGICIAN)

    // Another artwork is another drawing, not the cached one.
    const requested = await drawnArtworks(page, async () => {
      await page.request.patch('/api/profile', { data: { cardLocale: 'en' } })
      await page.reload()
    }, `${CARD_EN.darkMagician}, Printing SDY-006`)
    expect(requested).not.toContain(DARK_MAGICIAN)

    const image = page.getByRole('dialog').getByRole('img', { name: `${CARD_EN.darkMagician}, Printing SDY-006`, exact: true })
    const before = await image.getAttribute('src')
    await page.locator('[data-artwork-select]').click()
    await page.getByRole('group', { name: /^Artwork: / }).getByRole('button', { name: 'Standard-Artwork' }).click()
    await expect(image).not.toHaveAttribute('src', before!)
    await expect(image).toHaveAttribute('src', /^blob:/)
  })

  test('quick entry adds more copies of a known printing to its entry', async ({ page }) => {
    await registerAndLogin(page)
    await add(page, { set_code: 'SDY-006', rarity: 'ur', artwork_id: ALTERNATE })
    const response = await page.request.post('/api/inventory/bulk', {
      data: { items: [{ catalogCardId: DARK_MAGICIAN, setCode: 'SDY-006', rarity: 'ur', quantity: 2 }] },
    })
    expect(await response.json()).toMatchObject({ created: 0, merged: 1, items: [{ artworkId: ALTERNATE, quantity: 3 }] })
  })

  test('the gallery and a shared collection show the artwork most copies have', async ({ page, browser }) => {
    await registerAndLogin(page)
    const { id } = await (await page.request.post('/api/collections', { data: { name: 'Tausch' } })).json() as { id: string }
    await add(page, { collection_id: id })
    await add(page, { collection_id: id, artwork_id: ALTERNATE, quantity: 2 })

    await page.goto('/inventory?view=gallery')
    await waitForHydration(page)
    await expect(page.locator('article').getByRole('img', { name: CARD.darkMagician })).toHaveAttribute('src', new RegExp(`cards/${ALTERNATE}\\.jpg$`))

    const { handle } = await (await page.request.get('/api/profile')).json() as { handle: string }
    const share = await page.request.put(`/api/sharing/collection/${id}`, { data: { visibility: 'public' } })
    expect(share.ok()).toBe(true)
    const visitor = await browser.newContext()
    const shared = await visitor.newPage()
    await shared.goto(`/players/${handle}/collections/${id}`)
    await expect(shared.getByRole('listitem').filter({ hasText: CARD.darkMagician }).locator('img'))
      .toHaveAttribute('src', new RegExp(`cards_small/${ALTERNATE}\\.jpg$`))
    await visitor.close()
  })

  test('an artwork of another card is refused; a card with one artwork has no picker', async ({ page }) => {
    await registerAndLogin(page)
    const response = await page.request.post('/api/inventory', { data: { catalog_card_id: DARK_MAGICIAN, quantity: 1, artwork_id: POT_OF_GREED } })
    expect(response.status()).toBe(400)
    expect((await response.json() as { data: { code: string } }).data.code).toBe('artwork_not_found')

    await add(page, { catalog_card_id: POT_OF_GREED })
    for (const path of ['catalog', 'inventory']) {
      await page.goto(`/${path}?card=${POT_OF_GREED}`)
      await waitForHydration(page)
      await expect(page.getByRole('dialog', { name: CARD.potOfGreed })).toContainText('Kartentext')
      await expect(page.getByTestId('artwork-picker')).toHaveCount(0)
      await expect(page.locator('[data-artwork-select]')).toHaveCount(0)
    }
  })

  test('catalog, phone: the picker changes the image only', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await registerAndLogin(page)
    await page.goto(`/catalog?card=${DARK_MAGICIAN}`)
    await waitForHydration(page)
    const dialog = page.getByRole('dialog', { name: CARD.darkMagician })
    const artworks = dialog.getByRole('group', { name: 'Artwork anzeigen' })
    const drawn = await drawnArtworks(page, async () => {
      await artworks.getByRole('button', { name: 'Artwork 2' }).click()
      await expect(dialog.locator('[aria-busy="true"]')).toHaveCount(0)
    }, CARD.darkMagician)
    expect(drawn).toContain(ALTERNATE)

    const { total } = await (await page.request.get('/api/inventory')).json() as { total: number }
    expect(total).toBe(0)
    await page.reload()
    await expect(artworks.getByRole('button', { name: 'Standard-Artwork' })).toHaveAttribute('aria-pressed', 'true')
  })
})
