import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { registerAndLogin, waitForHydration } from './helpers/auth'
import { CARD } from './helpers/cards'

// Automated WCAG 2.1 A/AA checks (color contrast included) on the key pages,
// in both color modes (docs/adr/0016-visual-design-system.md). Complements
// e2e/a11y.spec.ts (skip link, 44px targets), which axe can't judge.

// Passcode from the seeded E2E catalog fixture (server/db/fixtures/catalog-fixture.ts).
const DARK_MAGICIAN = 46986414
const STARDUST_DRAGON = 44508094

const COLOR_MODES = ['dark', 'light'] as const

async function useColorMode(page: Page, mode: typeof COLOR_MODES[number]) {
  const baseURL = test.info().project.use.baseURL!
  await page.context().addCookies([{ name: 'ygo-color-mode', value: mode, url: baseURL }])
  // Mid-transition colors would make the contrast check flaky.
  await page.emulateMedia({ reducedMotion: 'reduce' })
}

/**
 * Waits until no animation is running. Opening a dialog over another can
 * cancel the lower one's animation, whose `finished` then rejects; a
 * cancelled animation is over too, and the loop picks up any that started
 * meanwhile.
 */
async function settleAnimations(page: Page) {
  await page.evaluate(async () => {
    for (let round = 0; round < 10; round++) {
      const running = document.getAnimations().filter(animation => animation.playState === 'running')
      if (running.length === 0) return
      await Promise.allSettled(running.map(animation => animation.finished))
    }
  })
}

/** Runs axe on the page as it is now; `label` names it in the violations. */
async function axeCurrent(page: Page, label: string): Promise<string[]> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  return results.violations.map(violation =>
    `${label}: ${violation.id} (${violation.impact}) — ${violation.nodes.slice(0, 3).map(node => node.target.join(' ')).join(' | ')}`)
}

async function axeViolations(page: Page, path: string): Promise<string[]> {
  await page.goto(path)
  await waitForHydration(page)
  // Not a hydration wait: lets client-loaded content settle before axe runs, e.g. the card
  // overlay `/catalog?card=` opens after hydration and is still fading in (#99).
  // eslint-disable-next-line no-restricted-syntax -- settle wait, see comment above
  await page.waitForLoadState('networkidle')
  return axeCurrent(page, path)
}

test.describe('axe: no WCAG A/AA violations', () => {
  for (const mode of COLOR_MODES) {
    test(`on the key pages in ${mode} mode`, async ({ page }) => {
      test.setTimeout(120_000)
      await useColorMode(page, mode)

      const violations: string[] = []
      violations.push(...await axeViolations(page, '/login'))

      await registerAndLogin(page)
      const profile = await (await page.request.get('/api/profile')).json() as { handle: string }

      const inventoryResponse = await page.request.post('/api/inventory', {
        data: { catalog_card_id: DARK_MAGICIAN, quantity: 3 },
      })
      expect(inventoryResponse.ok()).toBe(true)
      const deckResponse = await page.request.post('/api/decks', {
        data: { name: 'Axe Deck', cards: [{ catalog_card_id: DARK_MAGICIAN, section: 'main', quantity: 3 }] },
      })
      expect(deckResponse.ok()).toBe(true)
      const deck = await deckResponse.json() as { id: string }
      // Physical and virtual decks (#184): a second physical deck holds the
      // same 3 copies, so both decks' rows and pills turn amber, Stardust is
      // not owned (red), and a duplicate is virtual (badge and banner).
      const otherDeckResponse = await page.request.post('/api/decks', {
        data: { name: 'Axe Zweitdeck', cards: [
          { catalog_card_id: DARK_MAGICIAN, section: 'main', quantity: 3 },
          { catalog_card_id: STARDUST_DRAGON, section: 'extra', quantity: 1 },
        ] },
      })
      expect(otherDeckResponse.ok()).toBe(true)
      const otherDeck = await otherDeckResponse.json() as { id: string }
      const virtualResponse = await page.request.post(`/api/decks/${deck.id}/duplicate`, { data: {} })
      expect(virtualResponse.ok()).toBe(true)
      const virtualDeck = await virtualResponse.json() as { id: string }
      const tournamentResponse = await page.request.post('/api/tournaments', { data: { name: 'Axe Turnier' } })
      expect(tournamentResponse.ok()).toBe(true)
      const tournament = await tournamentResponse.json() as { id: string }

      for (const path of [
        '/',
        '/inventory?view=list',
        '/inventory?view=gallery',
        '/catalog',
        `/catalog?card=${DARK_MAGICIAN}`,
        '/decks',
        `/decks/${deck.id}`,
        `/decks/${otherDeck.id}`,
        `/decks/${virtualDeck.id}`,
        '/assistant',
        `/tournaments/${tournament.id}`,
        `/players/${profile.handle}`,
      ]) {
        violations.push(...await axeViolations(page, path))
      }

      // The assistant (#203). First a thread with everything in it: questions,
      // an open work log, an action card and the open usage popover.
      const conversationResponse = await page.request.post('/api/assistant/chat')
      expect(conversationResponse.ok()).toBe(true)
      const conversation = await conversationResponse.json() as { id: string }
      await page.goto(`/assistant/${conversation.id}`)
      await waitForHydration(page)
      const message = page.getByLabel('Nachricht', { exact: true })
      const send = page.getByRole('button', { name: 'Senden', exact: true })
      await message.fill('recherche')
      await send.click()
      await page.getByRole('button', { name: '3 Schritte', exact: true }).click()
      await expect(page.getByText('Sucht im Katalog: Blue-Eyes')).toBeVisible()
      await message.fill('füge 2 hinzu')
      await send.click()
      await expect(page.getByTestId('action-status')).toHaveText('Offen')
      await expect(page.getByRole('button', { name: 'Übernehmen', exact: true })).toBeEnabled()
      await page.getByTestId('assistant-usage-meter').click()
      await expect(page.getByTestId('assistant-usage-windows')).toBeVisible()
      await settleAnimations(page)
      violations.push(...await axeCurrent(page, 'assistant, work log, action card and usage'))
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('assistant-usage-windows')).toBeHidden()

      // Then with its budget used up: the locked composer and the open list
      // of windows, then the start page.
      await message.fill('teure antwort')
      await send.click()
      await expect(page.getByTestId('assistant-usage-blocked')).toBeVisible()
      await page.getByTestId('assistant-usage-meter').click()
      await expect(page.getByTestId('assistant-usage-windows')).toBeVisible()
      await settleAnimations(page)
      violations.push(...await axeCurrent(page, 'assistant, budget used up'))
      expect((await page.request.delete(`/api/assistant/chat/${conversation.id}`)).ok()).toBe(true)
      await page.goto('/assistant')
      await waitForHydration(page)
      await expect(page.getByTestId('assistant-usage-blocked')).toBeVisible()
      violations.push(...await axeCurrent(page, 'assistant start page, budget used up'))

      // The card detail overlay in the inventory (#88) with its editor
      // (#135), from a gallery tile and from a list row; the catalog one is
      // `/catalog?card=` above.
      for (const [path, label] of [['/inventory?view=gallery', 'gallery'], ['/inventory?view=list', 'list']] as const) {
        await page.goto(path)
        await waitForHydration(page)
        await page.getByRole('button', { name: CARD.darkMagician, exact: true }).click()
        const overlay = page.getByRole('dialog', { name: CARD.darkMagician })
        await expect(overlay.getByRole('heading', { name: 'Im Inventar' })).toBeVisible()
        await expect(overlay.getByRole('spinbutton', { name: 'Anzahl in Ohne Sammlung' })).toBeVisible()
        // Not a hydration wait: lets the overlay's image/data requests settle before axe runs (#99).
        // eslint-disable-next-line no-restricted-syntax -- settle wait, see comment above
        await page.waitForLoadState('networkidle')
        // The open animation (fade/scale) runs even under reduced motion;
        // mid-way its colors would fail the contrast check.
        await settleAnimations(page)
        violations.push(...await axeCurrent(page, `inventory card overlay (${label})`))
      }

      // The deck editor's test hand (#195); all 3 copies are drawn, so "Karte ziehen" is off.
      await page.goto(`/decks/${deck.id}`)
      await waitForHydration(page)
      await page.getByRole('button', { name: 'Testhand', exact: true }).click()
      await expect(page.getByTestId('test-hand').getByRole('listitem')).toHaveCount(3)
      await settleAnimations(page)
      violations.push(...await axeCurrent(page, 'deck test hand'))

      // Choosing a printing (ADR 0038): the open select, then the drawn card.
      await page.goto(`/catalog?card=${DARK_MAGICIAN}`)
      await waitForHydration(page)
      await page.getByTestId('card-printing').click()
      const printing = page.getByRole('option', { name: /LOB-005/ })
      await expect(printing).toBeVisible()
      await settleAnimations(page)
      violations.push(...await axeCurrent(page, 'printing select'))
      await printing.click()
      await expect(page.getByRole('img', { name: `${CARD.darkMagician}, Printing LOB-005` })).toBeVisible()
      await settleAnimations(page)
      violations.push(...await axeCurrent(page, 'drawn printing'))

      // "Zum Inventar" stacks the add dialog on top of the catalog overlay.
      await page.goto(`/catalog?card=${DARK_MAGICIAN}`)
      await waitForHydration(page)
      await page.getByRole('dialog', { name: CARD.darkMagician }).getByRole('button', { name: 'Zum Inventar' }).click()
      await expect(page.getByRole('dialog', { name: 'Karte hinzufügen' })).toBeVisible()
      await settleAnimations(page)
      violations.push(...await axeCurrent(page, 'catalog card overlay + add dialog'))

      expect(violations).toEqual([])
    })
  }
})
