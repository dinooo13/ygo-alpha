import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import Database from 'better-sqlite3'
import { registerAndLogin, trackHydrationWarnings, waitForHydration } from './helpers/auth'

// The usage budget per user (#203, docs/adr/0039-assistant-usage-budget.md)
// with the budget and prices of playwright.config.ts: an ordinary turn of the
// fake provider costs about 2 % of the 5-hour window, "teure antwort" uses all
// of it up. This is also the proof that the NUXT_ASSISTANT_LIMITS_BUDGET_*
// names reach the server's config.

// The E2E server's database (playwright.config.ts): only here can usage get older.
const E2E_DB_FILE = fileURLToPath(new URL('../e2e-data/e2e.db', import.meta.url))

async function openNewConversation(page: Page): Promise<string> {
  const response = await page.request.post('/api/assistant/chat')
  expect(response.ok()).toBe(true)
  const { id } = await response.json() as { id: string }
  await page.goto(`/assistant/${id}`)
  await waitForHydration(page)
  return id
}

/** Moves the usage of the conversation's owner back in time. */
function ageUsage(conversationId: string, hours: number) {
  const db = new Database(E2E_DB_FILE)
  try {
    db.prepare(`UPDATE assistant_usage SET created_at = created_at - ?
      WHERE user_id = (SELECT user_id FROM assistant_conversation WHERE id = ?)`).run(hours * 60 * 60 * 1000, conversationId)
  }
  finally {
    db.close()
  }
}

test('the meter follows the usage; a used-up budget locks the composer until it frees up again', async ({ page }) => {
  const hydrationWarnings = trackHydrationWarnings(page)
  await registerAndLogin(page)
  const id = await openNewConversation(page)

  const field = page.getByLabel('Nachricht', { exact: true })
  const send = page.getByRole('button', { name: 'Senden', exact: true })
  const blocked = page.getByText(/Limit erreicht – wieder verfügbar am \p{L}{2}\., \d{2}:\d{2}\s*$/u)

  // --- a share ------------------------------------------------------------
  await expect(page.getByRole('button', { name: /^Nutzung \(5 Stunden\): 0\s%$/ })).toBeVisible()
  await field.fill('Hallo')
  await send.click()
  await expect(page.getByText('Testantwort: Hallo')).toBeVisible()
  const meter = page.getByRole('button', { name: /^Nutzung \(5 Stunden\): 2\s%$/ })
  await expect(meter).toBeVisible()

  // By keyboard: opens, lists every window, closes with the focus back.
  await meter.press('Enter')
  const windows = page.getByTestId('assistant-usage-windows').getByRole('listitem')
  await expect(windows).toHaveText([
    /5 Stunden.*2\s%.*erneuert sich ab/s,
    /Woche.*0\s%.*erneuert sich ab/s,
    /Monat.*0\s%.*erneuert sich ab/s,
  ])
  await page.keyboard.press('Escape')
  await expect(windows).toHaveCount(0)
  await expect(meter).toBeFocused()

  // --- used up -------------------------------------------------------------
  // The turn that uses the budget up still finishes.
  await field.fill('teure antwort')
  await send.click()
  await expect(blocked).toBeVisible()
  await expect(page.getByTestId('assistant-thread').getByRole('article')).toHaveCount(4)
  await expect(field).toBeDisabled()
  await expect(send).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Foto hinzufügen', exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Antwort neu erzeugen' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Nutzung \(5 Stunden\): 100\s%$/ })).toBeVisible()

  // The server refuses a turn, whatever the page shows, and stores nothing.
  const refused = await page.request.post(`/api/assistant/chat/${id}/stream`, {
    data: { trigger: 'submit-message', message: { id: crypto.randomUUID(), role: 'user', parts: [{ type: 'text', text: 'Noch eine' }] } },
  })
  expect(refused.status()).toBe(429)
  const { data } = await refused.json() as { data: { code: string, params: { resetsAt: string } } }
  expect(data.code).toBe('budget_exhausted')
  expect(new Date(data.params.resetsAt).getTime()).toBeGreaterThan(Date.now())

  await page.reload()
  await waitForHydration(page)
  await expect(blocked).toBeVisible()
  await expect(field).toBeDisabled()
  await expect(page.getByText('Noch eine')).toHaveCount(0)

  // --- free again ------------------------------------------------------------
  ageUsage(id, 6)
  await page.reload()
  await waitForHydration(page)
  await expect(page.getByRole('button', { name: /^Nutzung \(Woche\): \d+\s%$/ })).toBeVisible()
  await expect(field).toBeEnabled()
  await expect(blocked).toHaveCount(0)

  expect(hydrationWarnings).toEqual([])
})

test('a message the budget refuses goes back into the composer', async ({ page }) => {
  await registerAndLogin(page)
  await openNewConversation(page)
  const field = page.getByLabel('Nachricht', { exact: true })
  await expect(field).toBeEnabled()

  // Used up elsewhere, so this page doesn't know yet.
  const other = await page.request.post('/api/assistant/chat')
  const { id } = await other.json() as { id: string }
  const turn = await page.request.post(`/api/assistant/chat/${id}/stream`, {
    data: { trigger: 'submit-message', message: { id: crypto.randomUUID(), role: 'user', parts: [{ type: 'text', text: 'teure antwort' }] } },
  })
  expect(turn.ok()).toBe(true)

  await field.fill('Meine lange Frage')
  await field.press('Enter')
  await expect(page.getByText(/Limit erreicht – wieder verfügbar am /)).toBeVisible()
  await expect(field).toHaveValue('Meine lange Frage')
  await expect(field).toBeDisabled()
  await expect(page.getByTestId('assistant-thread').getByRole('article')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Erneut versuchen' })).toHaveCount(0)
})

test('in English: the blocked thread, and a start page that starts nothing', async ({ page, context, baseURL }) => {
  const hydrationWarnings = trackHydrationWarnings(page)
  await registerAndLogin(page)
  await context.addCookies([{ name: 'ui_locale', value: 'en', url: baseURL! }])
  const id = await openNewConversation(page)

  await page.getByLabel('Message', { exact: true }).fill('teure antwort')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  const blocked = page.getByText(/Limit reached – available again \w{3} \d{2}:\d{2}\s*$/)
  await expect(blocked).toBeVisible()
  await page.getByRole('button', { name: 'Usage (5 hours): 100%', exact: true }).click()
  await expect(page.getByTestId('assistant-usage-windows').getByRole('listitem').first()).toHaveText(/5 hours.*100%.*available again/s)

  // Without a conversation, /assistant is the start page. Deleting one doesn't free its usage.
  expect((await page.request.delete(`/api/assistant/chat/${id}`)).ok()).toBe(true)
  await page.goto('/assistant')
  await waitForHydration(page)
  await expect(blocked).toBeVisible()
  await expect(page.getByRole('button', { name: 'New conversation', exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Which Blue-Eyes cards do I have?' })).toBeDisabled()

  expect(hydrationWarnings).toEqual([])
})
