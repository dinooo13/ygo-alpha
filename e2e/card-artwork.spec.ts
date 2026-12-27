import { expect, test } from '@playwright/test'
import { E2E_ADMIN_TOKEN } from './helpers/admin-token'
import { registerAndLogin } from './helpers/auth'

// Dark Magician in the catalog fixture; the fixture seeding stores a
// placeholder for each of its artworks, so nothing here needs the network.
const ARTWORK = '/api/catalog/artwork/46986414'
const COPY = '/api/admin/catalog/artwork/copy'

test.describe('card artwork (ADR 0038)', () => {
  test('is served to a signed-in user, with caching', async ({ page }) => {
    await registerAndLogin(page)

    const response = await page.request.get(ARTWORK)
    expect(response.status()).toBe(200)
    const headers = response.headers()
    expect(headers['content-type']).toBe('image/jpeg')
    expect(headers['cache-control']).toBe('private, max-age=2592000')
    expect(headers['x-content-type-options']).toBe('nosniff')
    const body = await response.body()
    expect(body.subarray(0, 3).toString('hex')).toBe('ffd8ff')
    expect(headers['content-length']).toBe(String(body.length))

    const again = await page.request.get(ARTWORK, { headers: { 'if-none-match': headers.etag! } })
    expect(again.status()).toBe(304)
    expect(await again.body()).toHaveLength(0)
  })

  test('is not served without a session', async ({ request }) => {
    expect((await request.get(ARTWORK)).status()).toBe(401)
  })

  test('answers 404 for anything that is not an artwork of the catalog', async ({ page }) => {
    await registerAndLogin(page)

    for (const id of ['1', '0', '-1', '046986414', '46986414.jpg', '1e3', '99999999999', 'abc', '..%2F..%2Fe2e.db', '%2e%2e%2fe2e.db', '46986414%00']) {
      expect((await page.request.get(`/api/catalog/artwork/${id}`)).status(), id).toBe(404)
    }
  })

  test('the copy endpoint needs the admin token, a session is not enough', async ({ page, request }) => {
    await registerAndLogin(page)

    expect((await request.post(COPY)).status()).toBe(401)
    expect((await page.request.post(COPY)).status()).toBe(401)
    expect((await page.request.post(COPY, { headers: { authorization: 'Bearer wrong' } })).status()).toBe(401)
  })

  test('the copy endpoint skips the artworks that are there and checks its input', async ({ request }) => {
    const headers = { authorization: `Bearer ${E2E_ADMIN_TOKEN}` }

    const response = await request.post(COPY, { headers })
    expect(response.status()).toBe(200)
    expect(await response.json()).toMatchObject({ copied: [], failed: [], next: null, missing: 0 })

    for (const data of [{ limit: 0 }, { limit: 26 }, { limit: '5' }, { after: -1 }, { after: 1.5 }]) {
      expect((await request.post(COPY, { headers, data })).status(), JSON.stringify(data)).toBe(400)
    }
  })
})
