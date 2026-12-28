import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { APIRequestContext, Page } from '@playwright/test'
import { expect, test } from '@playwright/test'
import { E2E_ADMIN_TOKEN } from './helpers/admin-token'
import { logout, registerAndLogin, waitForHydration } from './helpers/auth'
import { CARD, CARD_EN } from './helpers/cards'

// The drawn German list images (ADR 0042), made by the real script against the
// E2E server. The fixture's artworks are placeholders; what a drawn card looks
// like needs a human eye.

const DARK_MAGICIAN = 46986414
const ALTERNATE = 46986420
const RAIGEKI = 12580477

const IMAGES = '/api/catalog/german-images'
const ADMIN = '/api/admin/catalog/german-images'
const headers = { authorization: `Bearer ${E2E_ADMIN_TOKEN}` }
const drawn = (id: number) => new RegExp(`^${IMAGES}/${id}\\?v=1-`)
const scan = (id: number) => new RegExp(`cards(_small)?/${id}\\.jpg$`)

const run = promisify(execFile)

/** `pnpm images:german --all --yes` against the E2E server; its last line. */
async function drawAll(baseURL: string) {
  const { stdout } = await run('node', ['scripts/draw-german-images.mjs', '--url', baseURL, '--all', '--yes'], {
    env: { ...process.env, NUXT_ADMIN_TOKEN: E2E_ADMIN_TOKEN },
  })
  return stdout.trim().split('\n').at(-1)!
}

interface Listed { card: { id: number }, images: Array<{ id: number, key: string | null }> }

async function storedImages(request: APIRequestContext) {
  const { cards } = await (await request.get(ADMIN, { headers })).json() as { cards: Listed[] }
  return new Map(cards.flatMap(card => card.images.map(({ id, key }) => [id, key] as const)))
}

async function deleteAll(request: APIRequestContext) {
  for (const [id, key] of await storedImages(request)) {
    if (key) {
      await request.delete(`${ADMIN}/${id}`, { headers })
    }
  }
}

const tileImage = (page: Page, name: string) => page.getByRole('article', { name, exact: true }).locator('img')

test.describe('German list images (ADR 0042)', () => {
  // The other specs expect the scans.
  test.afterEach(({ request }) => deleteAll(request))

  test('the script draws them once, and the lists show them in the German card language only', async ({ page, request, baseURL }) => {
    test.setTimeout(120_000)
    await registerAndLogin(page)
    await page.goto('/catalog')
    await expect(tileImage(page, CARD.darkMagician)).toHaveAttribute('src', scan(DARK_MAGICIAN))

    expect(await drawAll(baseURL!)).toMatch(/^[1-9]\d* drawn, .* 0 failed, 0 still to draw\.$/)
    expect(await drawAll(baseURL!)).toBe('0 drawn, 0 failed, 0 still to draw.')

    await page.reload()
    const image = tileImage(page, CARD.darkMagician)
    await expect(image).toHaveAttribute('src', drawn(DARK_MAGICIAN))
    await expect.poll(() => image.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight])).toEqual([336, 490])
    // No German data in the fixture.
    await expect(tileImage(page, 'Raigeki')).toHaveAttribute('src', scan(RAIGEKI))

    // A picked artwork, in the inventory's list.
    await page.request.post('/api/inventory', { data: { catalog_card_id: DARK_MAGICIAN, quantity: 1, artwork_id: ALTERNATE } })
    await page.goto('/inventory?view=list')
    await expect(page.locator('main li img').first()).toHaveAttribute('src', drawn(ALTERNATE))

    // The card detail shows it until its own drawing is there, not the scan.
    const answers: Array<() => void> = []
    await page.route('**/api/catalog/artwork/**', async (route) => {
      await new Promise<void>(resolve => answers.push(resolve))
      await route.continue()
    })
    await page.goto(`/catalog?card=${DARK_MAGICIAN}`)
    const dialog = page.getByRole('dialog', { name: CARD.darkMagician })
    const large = dialog.getByRole('img', { name: CARD.darkMagician, exact: true })
    await expect(dialog.getByText('Karte wird gezeichnet…')).toBeVisible()
    await expect(large).toHaveAttribute('src', drawn(ALTERNATE))
    await expect.poll(() => answers.length).toBeGreaterThan(0)
    answers.forEach(answer => answer())
    await expect(large).toHaveAttribute('src', /^blob:/)
    await page.unroute('**/api/catalog/artwork/**')

    // An outdated and a missing one are drawn again, and nothing else.
    const { [DARK_MAGICIAN]: key } = Object.fromEntries(await storedImages(request))
    const body = await (await request.get(`${IMAGES}/${DARK_MAGICIAN}`)).body()
    expect((await request.put(`${ADMIN}/${DARK_MAGICIAN}?key=1-outdated`, { headers: { ...headers, 'content-type': 'image/webp' }, data: body })).status()).toBe(204)
    await request.delete(`${ADMIN}/${ALTERNATE}`, { headers })
    expect(await drawAll(baseURL!)).toMatch(/^2 drawn, /)
    expect((await storedImages(request)).get(DARK_MAGICIAN)).toBe(key)

    await page.request.patch('/api/profile', { data: { cardLocale: 'en' } })
    await page.goto('/catalog')
    await expect(tileImage(page, CARD_EN.darkMagician)).toHaveAttribute('src', scan(DARK_MAGICIAN))
  })

  test('a shared deck shows them signed out, enlarged too, and the scan when a file is gone', async ({ page, baseURL }) => {
    test.setTimeout(120_000)
    await drawAll(baseURL!)
    await registerAndLogin(page)
    const { id } = await (await page.request.post('/api/decks', {
      data: { name: 'Geteiltes Deck', cards: [{ catalog_card_id: DARK_MAGICIAN, section: 'main', quantity: 1 }] },
    })).json() as { id: string }
    await page.request.put(`/api/sharing/deck/${id}`, { data: { visibility: 'public' } })
    const { handle } = await (await page.request.get('/api/profile')).json() as { handle: string }
    await logout(page)

    await page.goto(`/players/${handle}/decks/${id}`)
    await waitForHydration(page)
    const thumb = page.getByRole('button', { name: `${CARD.darkMagician} vergrößern` })
    await expect(thumb.locator('img')).toHaveAttribute('src', drawn(DARK_MAGICIAN))
    await expect.poll(() => thumb.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(336)
    await thumb.click()
    await expect(page.getByRole('dialog').getByRole('img', { name: CARD.darkMagician })).toHaveAttribute('src', drawn(DARK_MAGICIAN))

    await page.route(`**${IMAGES}/**`, route => route.fulfill({ status: 404 }))
    await page.reload()
    await expect(thumb.locator('img')).toHaveAttribute('src', scan(DARK_MAGICIAN))
  })

  test('are served to anyone, with caching; anything else is 404', async ({ request, baseURL }) => {
    test.setTimeout(120_000)
    expect((await request.get(`${IMAGES}/${DARK_MAGICIAN}`)).status()).toBe(404)
    await drawAll(baseURL!)

    const response = await request.get(`${IMAGES}/${DARK_MAGICIAN}`)
    expect(response.status()).toBe(200)
    expect(response.headers()).toMatchObject({
      'content-type': 'image/webp',
      'cache-control': 'public, max-age=86400, stale-while-revalidate=604800',
      'x-content-type-options': 'nosniff',
    })
    expect((await request.get(`${IMAGES}/${DARK_MAGICIAN}`, { headers: { 'if-none-match': response.headers().etag! } })).status()).toBe(304)

    for (const id of ['1', '0', '-1', `0${DARK_MAGICIAN}`, `${DARK_MAGICIAN}.webp`, 'abc', '..%2F..%2Fe2e.db', '%2e%2e%2fe2e.db', `${DARK_MAGICIAN}%00`]) {
      expect((await request.get(`${IMAGES}/${id}`)).status(), id).toBe(404)
    }
  })

  test('only the admin token stores one, for a known artwork, and only the right kind of file', async ({ page, request, baseURL }) => {
    test.setTimeout(120_000)
    await drawAll(baseURL!)
    const image = await (await request.get(`${IMAGES}/${DARK_MAGICIAN}`)).body()
    await deleteAll(request)
    await registerAndLogin(page)

    const put = async (path: string, data: Buffer, extra: Record<string, string> = {}) =>
      (await request.put(`${ADMIN}/${path}`, { headers: { ...headers, 'content-type': 'image/webp', ...extra }, data })).status()
    const good = `${DARK_MAGICIAN}?key=1-abc`

    // A session isn't enough, for any of the three.
    for (const authorization of ['', 'Bearer wrong']) {
      expect(await put(good, image, { authorization })).toBe(401)
      const session = { headers: { authorization } }
      expect((await page.request.put(`${ADMIN}/${good}`, { ...session, data: image })).status()).toBe(401)
      expect((await page.request.delete(`${ADMIN}/${DARK_MAGICIAN}`, session)).status()).toBe(401)
      expect((await page.request.get(ADMIN, session)).status()).toBe(401)
    }

    expect(await put('1?key=1-abc', image)).toBe(404)
    expect(await put(`..%2F${DARK_MAGICIAN}?key=1-abc`, image)).toBe(404)
    for (const key of ['', '?key=', '?key=a%22b', '?key=../a', `?key=${'a'.repeat(41)}`, '?key=a&key=b']) {
      expect(await put(`${DARK_MAGICIAN}${key}`, image), key).toBe(400)
    }
    expect(await put(good, image, { 'content-type': 'text/html' })).toBe(415)
    expect(await put(good, Buffer.concat([image, Buffer.alloc(256 * 1024)]))).toBe(413)
    expect(await put(good, image.subarray(0, 1000))).toBe(400)
    expect(await put(good, Buffer.from('<html></html>'))).toBe(400)
    // Without a length, nothing says when to stop reading.
    const chunked = await fetch(`${baseURL}${ADMIN}/${good}`, {
      method: 'PUT',
      headers: { ...headers, 'content-type': 'image/webp' },
      body: new Blob([new Uint8Array(image)]).stream(),
      duplex: 'half',
    } as RequestInit)
    expect(chunked.status).toBe(411)
    expect((await storedImages(request)).get(DARK_MAGICIAN)).toBeNull()

    expect(await put(good, image)).toBe(204)
    expect((await storedImages(request)).get(DARK_MAGICIAN)).toBe('1-abc')
    expect((await request.get(`${ADMIN}?after=-1`, { headers })).status()).toBe(400)
  })
})
