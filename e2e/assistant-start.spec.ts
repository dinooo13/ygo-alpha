import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { registerAndLogin, trackHydrationWarnings, waitForHydration } from './helpers/auth'

// The assistant's start page and conversation list (#203): the first message
// creates its conversation and is sent exactly once, and "Neuer Chat" alone
// creates nothing. The Playwright webServer runs with
// NUXT_ASSISTANT_PROVIDER=fake, which echoes "Testantwort: <text>".

const CONVERSATION_URL = /\/assistant\/[0-9a-f-]+$/

async function conversationCount(page: Page): Promise<number> {
  const response = await page.request.get('/api/assistant/chat')
  return (await response.json() as { items: unknown[] }).items.length
}

/** Counts the turns the page asks for. */
function trackTurns(page: Page): string[] {
  const turns: string[] = []
  page.on('request', (request) => {
    if (request.url().endsWith('/stream')) {
      turns.push(request.url())
    }
  })
  return turns
}

test('a double Enter on a slow network, a reload and "back" send the first message once', async ({ page }) => {
  const hydrationWarnings = trackHydrationWarnings(page)
  await registerAndLogin(page)
  const turns = trackTurns(page)
  await page.route('**/api/assistant/chat', async (route) => {
    if (route.request().method() === 'POST') {
      await new Promise(resolve => setTimeout(resolve, 700))
    }
    await route.continue()
  })

  await page.goto('/decks')
  await waitForHydration(page)
  await page.getByRole('link', { name: 'Assistent', exact: true }).click()
  const field = page.getByLabel('Nachricht', { exact: true })
  await field.fill('Hallo zusammen')
  await field.press('Enter')
  await page.keyboard.press('Enter')
  // Waiting for the conversation: the text stays, locked.
  await expect(field).toBeDisabled()
  await expect(field).toHaveValue('Hallo zusammen')

  const answer = page.getByText('Testantwort: Hallo zusammen')
  await expect(answer).toBeVisible()
  await expect(page).toHaveURL(CONVERSATION_URL)
  const conversationUrl = page.url()
  await expect(field).toHaveValue('')

  await page.reload()
  await waitForHydration(page)
  await expect(answer).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL('/decks')
  await page.goForward()
  await expect(page).toHaveURL(conversationUrl)
  await expect(answer).toBeVisible()

  expect(turns).toHaveLength(1)
  expect(await conversationCount(page)).toBe(1)
  expect(hydrationWarnings).toEqual([])
})

test('a conversation that can\'t be created leaves the message where it is', async ({ page }) => {
  await registerAndLogin(page)
  const turns = trackTurns(page)
  let fails = true
  await page.route('**/api/assistant/chat', route => fails && route.request().method() === 'POST' ? route.abort() : route.continue())
  await page.goto('/assistant')
  await waitForHydration(page)

  const field = page.getByLabel('Nachricht', { exact: true })
  await field.fill('Hallo')
  await field.press('Enter')
  await expect(page.getByRole('alert')).toHaveText('Die Unterhaltung konnte nicht erstellt werden.')
  await expect(field).toHaveValue('Hallo')
  await expect(field).toBeEnabled()
  await expect(page).toHaveURL('/assistant')

  fails = false
  await field.press('Enter')
  await expect(page.getByText('Testantwort: Hallo')).toBeVisible()
  expect(turns).toHaveLength(1)
})

test('"Neuer Chat" creates nothing; the list marks the open conversation and its time', async ({ page }) => {
  const hydrationWarnings = trackHydrationWarnings(page)
  await registerAndLogin(page)
  await page.goto('/assistant')
  await waitForHydration(page)
  await page.getByRole('button', { name: 'Welche Karten habe ich von Blue-Eyes?' }).click()
  await expect(page).toHaveURL(CONVERSATION_URL)

  const list = page.getByRole('navigation', { name: 'Unterhaltungen' })
  const group = list.getByRole('region', { name: 'Heute' })
  await expect(group.locator('li')).toHaveCount(1)
  await expect(group.getByRole('link')).toHaveAttribute('aria-current', 'page')

  await page.reload()
  await waitForHydration(page)
  await expect(group.locator('time')).toHaveText(/^(jetzt|vor \d+ Min\.)$/)

  const newChat = list.getByRole('link', { name: 'Neuer Chat', exact: true })
  await newChat.click()
  await expect(page).toHaveURL('/assistant?new=1')
  await expect(newChat).toHaveAttribute('aria-current', 'page')
  await newChat.click()
  await page.reload()
  await waitForHydration(page)
  await expect(page.getByLabel('Nachricht', { exact: true })).toBeVisible()
  expect(await conversationCount(page)).toBe(1)

  // Without "Neuer Chat" the assistant opens where the user left off.
  await page.goto('/assistant')
  await expect(page).toHaveURL(CONVERSATION_URL)
  expect(hydrationWarnings).toEqual([])
})

test('"Assistent" in the sidebar leads from "Neuer Chat" to the newest conversation, and "back" returns', async ({ page }) => {
  await registerAndLogin(page)
  const { id } = await (await page.request.post('/api/assistant/chat')).json() as { id: string }
  await page.goto('/assistant?new=1')
  await waitForHydration(page)
  await page.getByRole('link', { name: 'Assistent', exact: true }).click()
  await expect(page).toHaveURL(`/assistant/${id}`)
  await expect(page.getByTestId('assistant-thread')).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL('/assistant?new=1')
  await expect(page.getByRole('heading', { name: 'Womit fangen wir an?' })).toBeVisible()
})

test('a first message whose thread is left before it went out isn\'t sent; it waits there as a draft', async ({ page }) => {
  await registerAndLogin(page)
  const turns = trackTurns(page)
  let release: () => void = () => {}
  const held = new Promise<void>(resolve => (release = resolve))
  await page.route('**/api/assistant/chat/*/messages', async (route) => {
    await held
    await route.continue()
  })
  await page.goto('/assistant')
  await waitForHydration(page)
  const field = page.getByLabel('Nachricht', { exact: true })
  await field.fill('Doch nicht')
  await field.press('Enter')
  await expect(page).toHaveURL(CONVERSATION_URL)
  const conversationPath = new URL(page.url()).pathname

  await page.getByRole('link', { name: 'Decks', exact: true }).click()
  await expect(page).toHaveURL('/decks')
  const loaded = page.waitForResponse(/\/messages$/)
  release()
  await loaded

  await page.getByRole('link', { name: 'Assistent', exact: true }).click()
  await expect(page).toHaveURL(conversationPath)
  await expect(field).toHaveValue('Doch nicht')
  expect(turns).toHaveLength(0)
  await field.press('Enter')
  await expect(page.getByText('Testantwort: Doch nicht')).toBeVisible()
  expect(turns).toHaveLength(1)
})

test.describe('without the service worker', () => {
  // It answers for the code from its own copy, so a deploy goes unnoticed.
  test.use({ serviceWorkers: 'block' })

  test('a deploy meanwhile: the way to the thread becomes a page load, and the message waits there as a draft until sign-out', async ({ page }) => {
    // The thread's code is gone from the server, until the page is loaded anew.
    // From before the login on, since every page prefetches it.
    let isDeployed = false
    page.on('request', request => (isDeployed ||= request.isNavigationRequest() && CONVERSATION_URL.test(request.url())))
    await page.route('**/_nuxt/*.js', async (route) => {
      if (isDeployed) {
        return route.continue()
      }
      const response = await route.fetch()
      return (await response.text()).includes('assistant-thread')
        ? route.fulfill({ status: 404 })
        : route.fulfill({ response })
    })
    await registerAndLogin(page)
    const turns = trackTurns(page)
    await page.goto('/assistant')
    await waitForHydration(page)

    const field = page.getByLabel('Nachricht', { exact: true })
    await field.fill('Nach dem Deploy')
    await field.press('Enter')
    await expect(page).toHaveURL(CONVERSATION_URL)
    await waitForHydration(page)
    expect(isDeployed).toBe(true)
    await expect(field).toHaveValue('Nach dem Deploy')
    expect(turns).toHaveLength(0)
    expect(await conversationCount(page)).toBe(1)
    await field.press('Enter')
    await expect(page.getByText('Testantwort: Nach dem Deploy')).toBeVisible()
    expect(turns).toHaveLength(1)

    const stored = () => page.evaluate(() => JSON.stringify({ ...sessionStorage }))
    expect(await stored()).not.toContain('Nach dem Deploy')
    // Another one still waits when the user signs out.
    await page.evaluate(() => sessionStorage.setItem('assistant-handoff', JSON.stringify({ conversationId: 'x', draft: { text: 'Noch da', files: [] } })))
    await page.getByRole('button', { name: 'Abmelden' }).click()
    await expect(page).toHaveURL('/login')
    expect(await stored()).not.toContain('Noch da')
  })
})

test('leaving the start page that comes to nothing doesn\'t keep the message from being sent', async ({ page }) => {
  await registerAndLogin(page)
  await page.goto('/assistant')
  await waitForHydration(page)
  const field = page.getByLabel('Nachricht', { exact: true })
  await field.fill('Hallo')
  // Stopped once the leave guards, the other guards and the page's code are done.
  await page.evaluate(() => {
    type Root = Element & { __vue_app__: { config: { globalProperties: { $router: { beforeResolve: (guard: () => boolean) => () => void } } } } }
    const router = (document.querySelector('#__nuxt') as Root).__vue_app__.config.globalProperties.$router
    const stop = router.beforeResolve(() => {
      stop()
      return false
    })
  })
  await page.getByRole('link', { name: 'Decks', exact: true }).click()
  await expect(page).toHaveURL('/assistant')
  await field.press('Enter')
  await expect(page.getByText('Testantwort: Hallo')).toBeVisible()
  expect(await conversationCount(page)).toBe(1)
})

test('on a phone the list opens from the title row, and its menu is there without hovering', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const page = await context.newPage()
  const hydrationWarnings = trackHydrationWarnings(page)
  await registerAndLogin(page)
  await page.request.post('/api/assistant/chat')
  await page.goto('/assistant?new=1')
  await waitForHydration(page)
  // The server can't tell that this is a touch device.
  await expect(page.getByRole('button', { name: 'Foto aufnehmen' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Aus Galerie hinzufügen' }).locator('.i-lucide\\:images')).toBeVisible()

  await page.getByRole('button', { name: 'Unterhaltungen', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Unterhaltungen' })
  const options = sheet.getByRole('button', { name: /^Optionen für / })
  await expect(options).toHaveCSS('opacity', '1')
  const box = await options.boundingBox()
  expect(Math.min(box!.width, box!.height)).toBeGreaterThanOrEqual(44)

  await sheet.getByRole('link', { name: 'Neuer Chat', exact: true }).click()
  await expect(sheet).toHaveCount(0)
  expect(hydrationWarnings).toEqual([])
  await context.close()
})
