import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { registerAndLogin, waitForHydration } from './helpers/auth'

const TEXT = 'suche Dark Magician und sag mir bitte kurz, was auf der Karte steht'

/** Two conversations with a question each; the second is the newest. */
async function createConversations(page: Page): Promise<{ older: string, newest: string }> {
  const paths: string[] = []
  for (const text of ['suche Dark Magician', 'suche Mirror Force']) {
    await page.goto('/assistant?new=1')
    await waitForHydration(page)
    await page.getByLabel('Nachricht', { exact: true }).fill(text)
    await page.getByRole('button', { name: 'Senden', exact: true }).click()
    await expect(page).toHaveURL(/\/assistant\/[0-9a-f-]+$/)
    await expect(page.getByRole('button', { name: 'Antwort neu erzeugen' })).toBeVisible()
    paths.push(new URL(page.url()).pathname)
  }
  return { older: paths[0]!, newest: paths[1]! }
}

test('another conversation opens after the menu led to the newest one', async ({ page }) => {
  await registerAndLogin(page)
  const { older, newest } = await createConversations(page)

  await page.goto('/')
  await waitForHydration(page)
  await page.getByRole('link', { name: 'Assistent', exact: true }).click()
  await expect(page).toHaveURL(newest)

  const thread = page.getByTestId('assistant-thread')
  let sessionChecks = 0
  page.on('request', (request) => {
    sessionChecks += request.url().includes('/api/auth/get-session') ? 1 : 0
  })
  await page.locator(`aside a[href="${older}"]`).click()
  await expect(page).toHaveURL(older)
  await expect(thread).toContainText('suche Dark Magician')
  await page.locator(`aside a[href="${newest}"]`).click()
  await expect(page).toHaveURL(newest)
  await expect(thread).toContainText('suche Mirror Force')
  // One per navigation: it used to redirect in a loop.
  expect(sessionChecks).toBeLessThanOrEqual(2)

  // The menu still leads to the newest conversation, also from the start page.
  await page.locator('aside a[href="/assistant?new=1"]').click()
  await expect(page).toHaveURL('/assistant?new=1')
  await page.getByRole('link', { name: 'Assistent', exact: true }).click()
  await expect(page).toHaveURL(newest)
  await page.locator(`aside a[href="${older}"]`).click()
  await expect(page).toHaveURL(older)
})

test('another conversation opens after the start page was left while it loaded', async ({ page }) => {
  await registerAndLogin(page)
  const { older, newest } = await createConversations(page)

  await page.goto(older)
  await waitForHydration(page)
  await page.locator('aside a[href="/assistant?new=1"]').click()
  await expect(page).toHaveURL('/assistant?new=1')
  await page.getByRole('link', { name: 'Katalog', exact: true }).click()
  await expect(page).toHaveURL('/catalog')

  // Back to the start page, and on to the conversation before its list is there.
  await page.route('**/api/assistant/chat', async (route) => {
    await new Promise(resolve => setTimeout(resolve, 1000))
    await route.continue()
  })
  await page.goBack()
  await page.waitForTimeout(200)
  await page.goBack()
  await expect(page).toHaveURL(older)
  await expect(page.getByTestId('assistant-thread')).toContainText('suche Dark Magician')
  // Until the start page's own request would have been answered.
  await page.waitForTimeout(1500)

  await page.locator(`aside a[href="${newest}"]`).click()
  await expect(page).toHaveURL(newest)
  await expect(page.getByTestId('assistant-thread')).toContainText('suche Mirror Force')
})

test('the start page works when a second click stops its redirect', async ({ page }) => {
  await registerAndLogin(page)
  const { newest } = await createConversations(page)

  await page.goto('/catalog')
  await waitForHydration(page)
  // The first check is for /assistant, the second for the redirect: hold that one.
  let checks = 0
  let answer: () => void = () => {}
  const answered = new Promise<void>(resolve => (answer = resolve))
  let redirecting: () => void = () => {}
  const isRedirecting = new Promise<void>(resolve => (redirecting = resolve))
  await page.route('**/api/auth/get-session', async (route) => {
    checks += 1
    if (checks === 2) {
      redirecting()
      await answered
    }
    await route.continue()
  })
  const menu = page.getByRole('link', { name: 'Assistent', exact: true })
  await menu.click()
  await isRedirecting
  await menu.click()
  answer()

  const field = page.getByLabel('Nachricht', { exact: true })
  await expect(page).toHaveURL('/assistant')
  await field.fill('suche Raigeki')
  await field.press('Enter')
  await expect(page).toHaveURL(/\/assistant\/[0-9a-f-]+$/)
  expect(new URL(page.url()).pathname).not.toBe(newest)
  await expect(page.getByTestId('assistant-thread')).toContainText('suche Raigeki')
})

test('a failed session check does not sign the user out', async ({ page }) => {
  await registerAndLogin(page)
  await page.route('**/api/auth/get-session', route => route.fulfill({ status: 429, json: { message: 'Too many requests' } }))
  await page.getByRole('link', { name: 'Katalog', exact: true }).click()
  await expect(page).toHaveURL('/catalog')
})

test.describe('typing while the start page loads', () => {
  // Its cache would answer before the delay below.
  test.use({ serviceWorkers: 'block' })

  // The slow CPU stretches the moment in which the page's code takes over the
  // field; the delays put it at different places in the text.
  for (const delay of [100, 400, 800]) {
    test(`keeps every character (code ${delay} ms late)`, async ({ page }) => {
      await registerAndLogin(page)
      const cdp = await page.context().newCDPSession(page)
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
      await page.route('**/_nuxt/**/*.js', async (route) => {
        await new Promise(resolve => setTimeout(resolve, delay))
        await route.continue()
      })
      await page.goto('/assistant?new=1', { waitUntil: 'commit' })
      const field = page.getByLabel('Nachricht', { exact: true })
      await field.click()
      await field.pressSequentially(TEXT, { delay: 15 })
      await waitForHydration(page)
      await expect(field).toHaveValue(TEXT)
      await page.getByRole('button', { name: 'Senden', exact: true }).click()
      await expect(page.getByTestId('assistant-thread')).toContainText(TEXT)
    })
  }

  // The page is only mounted once the sidebar knows the session.
  test('keeps and sends the text while the session check is slow', async ({ page }) => {
    await registerAndLogin(page)
    let answer: () => void = () => {}
    const answered = new Promise<void>(resolve => (answer = resolve))
    let asked: () => void = () => {}
    const isAsked = new Promise<void>(resolve => (asked = resolve))
    await page.route('**/api/auth/get-session', async (route) => {
      asked()
      await answered
      await route.continue()
    })
    await page.route('**/_nuxt/**/*.js', async (route) => {
      await new Promise(resolve => setTimeout(resolve, 400))
      await route.continue()
    })
    await page.goto('/assistant?new=1', { waitUntil: 'commit' })
    const field = page.getByLabel('Nachricht', { exact: true })
    await field.click()
    await field.pressSequentially('suche Dark')
    await isAsked
    await expect(page.getByRole('button', { name: 'Senden', exact: true })).toBeEnabled()
    await expect(field).toHaveValue('suche Dark')
    await field.pressSequentially(' Magician')
    await expect(field).toHaveValue('suche Dark Magician')
    await field.press('Enter')
    answer()
    await expect(page.getByTestId('assistant-thread')).toContainText('suche Dark Magician')
  })
})
