import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { askAssistant, takeAssistantPrompt } from '~/composables/useAssistantPrompt'
import DashboardPage from '~/pages/index.vue'
import type { DashboardDeck, DashboardMissingCard, DashboardResponse, DashboardTopCard } from '~~/shared/dashboard'
import { mountInApp } from './fixtures/app'
import { blockedBudget, usageBudget } from './fixtures/assistant-ui'
import { setTestLocale } from './fixtures/locale'

function dashboard(overrides: Partial<DashboardResponse> = {}): DashboardResponse {
  return {
    priceDate: '2026-12-01',
    inventory: { count: 0, value: { cents: 0, from: false, unpriced: 0 } },
    decks: { total: 0, withFormat: 0, legal: 0, physical: 0, incomplete: 0, recent: [] },
    missing: { copies: 0, cards: 0, items: [] },
    topCards: [],
    tournaments: { total: 0, current: null },
    ...overrides,
  }
}

const card = { name: 'Dark Magician', nameDe: 'Dunkler Magier', imageSmall: null, imageDe: null, catalogCardId: 7 }

function deck(overrides: Partial<DashboardDeck> = {}): DashboardDeck {
  return {
    id: 'd1', name: 'Magier', formatId: 'goat', formatName: 'GOAT', legal: true, physical: true,
    cardCount: 40, complete: true, missingCount: 0, inOtherDecksCount: 0, ...overrides,
  }
}

function missingCard(overrides: Partial<DashboardMissingCard> = {}): DashboardMissingCard {
  return { ...card, missing: 2, decks: ['GOAT Control'], price: { cents: 145, from: true }, wishlisted: false, ...overrides }
}

function topCard(overrides: Partial<DashboardTopCard> = {}): DashboardTopCard {
  return { ...card, setCode: 'LOB-E001', rarity: 'ur', price: { cents: 2294, from: false }, ...overrides }
}

const state = vi.hoisted(() => ({
  dashboard: null as DashboardResponse | null,
  chat: true,
  usage: null as unknown,
  refresh: vi.fn(),
}))
const navigateToMock = vi.hoisted(() => vi.fn())
mockNuxtImport('navigateTo', () => navigateToMock)
mockNuxtImport('useFetch', () => (url: string) => {
  const data = url === '/api/dashboard' ? state.dashboard : url === '/api/assistant/status' ? { chat: state.chat } : null
  return { data: ref(data), pending: ref(false), error: ref(null), refresh: state.refresh }
})

const fetchMock = vi.fn()

beforeEach(() => {
  state.dashboard = dashboard()
  state.chat = true
  state.usage = usageBudget()
  navigateToMock.mockReset()
  state.refresh.mockReset()
  fetchMock.mockReset().mockImplementation((url: string) => Promise.resolve(url === '/api/assistant/usage' ? state.usage : null))
  vi.stubGlobal('$fetch', fetchMock)
})

afterEach(async () => {
  await setTestLocale('de')
  vi.unstubAllGlobals()
  clearNuxtState('assistant-usage')
  takeAssistantPrompt()
})

// mountSuspended never unmounts; a later locale switch would re-render every earlier mount (#104).
enableAutoUnmount(afterEach)

async function mount(overrides: Partial<DashboardResponse> = {}) {
  state.dashboard = dashboard(overrides)
  const component = await mountInApp(DashboardPage)
  await flushPromises()
  return component
}

/** Text with Intl's no-break spaces as plain ones. */
const plain = (text: string) => text.replace(/\s+/g, ' ')

describe('the counter cards', () => {
  it('shows a first-run hint and what is still empty for a brand-new account', async () => {
    const component = await mount()
    const text = plain(component.text())

    expect(text).toContain("Los geht's")
    expect(text).toContain('Trendwert —')
    expect(text).toContain('Noch keine Decks')
    expect(text).toContain('Keine anstehenden Turniere')
    expect(text).toContain('Nichts fehlt')
    expect(text).toContain('Noch keine Karten')
    expect(text).not.toMatch(/NaN|undefined|null|Alle Decks vollständig/)
    // No price is shown, so there is no source to name.
    expect(text).not.toContain('Cardmarket')
  })

  it('shows real counts and hides the first-run hint once there is data', async () => {
    const text = (await mount({
      inventory: { count: 1234, value: { cents: 164902, from: true, unpriced: 2 } },
      decks: { total: 7, withFormat: 5, legal: 4, physical: 6, incomplete: 2, recent: [] },
      tournaments: { total: 1, current: null },
    })).text()

    expect(text).not.toContain("Los geht's")
    expect(text).toContain('1.234 Karten im Bestand')
    expect(plain(text)).toContain('Trendwert ab 1.649,02 €')
    expect(text).toContain('2 Karten ohne Preis')
    expect(text).toContain('7 angelegte Decks')
    expect(text).toContain('4 legal')
    expect(text).toContain('2 unvollständig')
    expect(text).toContain('1 Turnier')
    expect(text).toContain('Keine anstehenden Turniere')
    expect(plain(text)).toContain('Trendpreise von Cardmarket')
  })

  it('says nothing about legality without a format', async () => {
    const component = await mount({ decks: { total: 1, withFormat: 0, legal: 0, physical: 1, incomplete: 0, recent: [] } })
    expect(component.find('[data-status="legal"]').exists()).toBe(false)
    expect(component.find('[data-status="complete"]').text()).toBe('Alle Karten im Besitz')
  })

  it('shows the tournament that is open or running, with the own deck', async () => {
    const current = { id: 't1', name: 'Freitag', status: 'running', round: 2, plannedRounds: 3, deckName: 'Magier' } as const
    const component = await mount({ tournaments: { total: 1, current } })
    expect(component.find('[data-testid="dashboard-tournament"]').text()).toBe('Runde 2 von 3')
    const link = component.find('a[href="/tournaments/t1"]')
    expect(link.text()).toBe('Freitag')
    expect(plain(link.element.parentElement!.textContent)).toContain('Freitag mit Magier')
  })

  it('makes each whole card a link to its list; the quick action stays a separate link above it (#134)', async () => {
    const articles = (await mount({ inventory: { count: 5, value: null } })).findAll('article')
    expect(articles).toHaveLength(3)

    const expected = [
      { list: '/inventory', title: 'Inventar', cta: '/inventory/quick-entry' },
      { list: '/decks', title: 'Decks', cta: '/decks?new=1' },
      { list: '/tournaments', title: 'Turniere', cta: '/tournaments/new' },
    ]
    articles.forEach((article, index) => {
      const { list, title, cta } = expected[index]!
      const stretched = article.findAll('a.stretched-link')
      expect(stretched).toHaveLength(1)
      expect(stretched[0]!.attributes('href')).toBe(list)
      expect(stretched[0]!.text()).toBe(title)

      const action = article.find(`a[href="${cta}"]`)
      expect(action.classes()).toContain('z-10')
      expect(stretched[0]!.element.contains(action.element)).toBe(false)
    })
  })

  it('renders in English with English plurals and number formats', async () => {
    await setTestLocale('en')
    const text = (await mount({
      inventory: { count: 1234, value: { cents: 164902, from: false, unpriced: 0 } },
      decks: { total: 1, withFormat: 1, legal: 1, physical: 1, incomplete: 1, recent: [] },
    })).text()

    expect(text).toContain('Welcome to YGO Alpha')
    expect(text).toContain('1,234 cards in stock')
    expect(text).toContain('€1,649.02')
    expect(text).toContain('1 deck created')
    expect(text).toContain('1 incomplete')
    expect(text).toContain('No upcoming events')
  })

  it('offers to try again instead of zeros when loading failed', async () => {
    state.dashboard = null
    const component = await mountInApp(DashboardPage)
    expect(component.text()).toContain('Die Übersicht konnte nicht geladen werden.')
    expect(component.text()).not.toContain("Los geht's")
    expect(component.findAll('article')).toHaveLength(0)
    await component.findAll('button').find(button => button.text() === 'Erneut versuchen')!.trigger('click')
    expect(state.refresh).toHaveBeenCalledOnce()
  })
})

describe('the recent decks', () => {
  async function pills(overrides: Partial<DashboardDeck>) {
    const component = await mount({ decks: { total: 1, withFormat: 1, legal: 1, physical: 1, incomplete: 0, recent: [deck(overrides)] } })
    const row = component.find('[data-testid="dashboard-deck"]')
    expect(row.find('a').attributes('href')).toBe('/decks/d1')
    return { text: row.text(), status: row.findAll('[data-status]').map(pill => pill.text()) }
  }

  it('calls a deck ready only when it is complete and legal', async () => {
    const ready = await pills({})
    expect(ready.text).toContain('40/40 im Besitz')
    expect(ready.status).toEqual(['Bereit'])
    expect((await pills({ legal: false })).status).toEqual(['Nicht legal'])
    expect((await pills({ legal: null, formatName: null })).status).toEqual([])
  })

  it('says what is missing in the words of the deck list', async () => {
    const { text, status } = await pills({ complete: false, missingCount: 3, inOtherDecksCount: 2 })
    expect(text).toContain('37/40 im Besitz')
    expect(status).toEqual(['3 fehlen im Besitz', '2 in anderen Decks'])
  })

  it('has no owned numbers for a virtual or an empty deck', async () => {
    const virtual = await pills({ physical: false, complete: false })
    expect(virtual.text).not.toContain('im Besitz')
    expect(virtual.status).toEqual(['Virtuell'])
    const empty = await pills({ cardCount: 0, complete: false, legal: false })
    expect(empty.text).not.toContain('im Besitz')
    expect(empty.status).toEqual(['Leer'])
  })
})

const missing = (...items: DashboardMissingCard[]) => ({ missing: { copies: 9, cards: items.length + 2, items } })

describe('the missing cards', () => {
  it('lists copies, decks and price, and "—" without one', async () => {
    const component = await mount(missing(missingCard(), missingCard({ catalogCardId: 8, decks: ['A', 'B', 'C'], price: null })))
    const rows = component.findAll('[data-testid="dashboard-missing-card"]')
    expect(plain(rows[0]!.text())).toContain('×2 · GOAT Control')
    expect(plain(rows[0]!.find('[data-testid="dashboard-price"]').text())).toBe('ab 1,45 €')
    expect(rows[0]!.find('a').attributes('href')).toBe('/catalog?card=7')
    expect(rows[0]!.findAll('button')).toHaveLength(1)
    expect(plain(rows[1]!.text())).toContain('· A')
    expect(rows[1]!.find('button[aria-label="In den Decks: A, B, C"]').text()).toBe('+2')
    expect(rows[1]!.find('[data-testid="dashboard-price"]').text()).toContain('—')
    expect(component.text()).toContain('9 Kopien fehlen deinen physischen Decks')
    expect(component.text()).toContain('und 2 weitere Karten')
  })

  it('wishes for the missing copies', async () => {
    const component = await mount(missing(missingCard()))
    await component.find('button[aria-label="Dunkler Magier auf die Wunschliste setzen (×2)"]').trigger('click')
    await flushPromises()
    expect(fetchMock).toHaveBeenCalledWith('/api/wishlist', { method: 'POST', body: { catalogCardId: 7, quantity: 2 } })
    expect(component.find('button[aria-label="Dunkler Magier von der Wunschliste entfernen"]').exists()).toBe(true)
  })

  it('celebrates only when there is a physical deck to be complete', async () => {
    const component = await mount({ decks: { total: 1, withFormat: 0, legal: 0, physical: 1, incomplete: 0, recent: [] } })
    expect(component.text()).toContain('Alle Decks vollständig!')
  })
})

describe('the most valuable cards', () => {
  it('lists printing and price and links to the card in the inventory', async () => {
    const row = (await mount({ topCards: [topCard()] })).find('[data-testid="dashboard-top-card"]')
    expect(row.text()).toContain('LOB-E001 (UR)')
    expect(plain(row.find('[data-testid="dashboard-price"]').text())).toBe('22,94 €')
    expect(row.find('a').attributes('href')).toBe('/inventory?card=7')
  })

  it('says why there is none when no copy has a price', async () => {
    const text = (await mount({ inventory: { count: 3, value: { cents: 0, from: false, unpriced: 3 } } })).text()
    expect(text).toContain('Keine Preise')
  })

  it('is gone with every other price while prices are off', async () => {
    const component = await mount({ priceDate: null, inventory: { count: 3, value: null }, ...missing(missingCard({ price: null })) })
    expect(component.text()).not.toMatch(/Wertvollste|Trendwert|Cardmarket/)
    expect(component.find('[data-testid="dashboard-price"]').exists()).toBe(false)
  })
})

describe('the assistant bar', () => {
  const bar = '[data-testid="dashboard-assistant"]'

  it('takes the typed question to a new chat, and sends nothing', async () => {
    const component = await mount()
    const input = component.find(`${bar} input`)
    await component.find(`${bar} form`).trigger('submit')
    expect(navigateToMock).not.toHaveBeenCalled()

    await input.setValue('  Was ist Kuriboh?  ')
    await component.find(`${bar} form`).trigger('submit')
    expect(navigateToMock).toHaveBeenCalledWith('/assistant?new=1')
    expect(takeAssistantPrompt()).toBe('Was ist Kuriboh?')
    expect(takeAssistantPrompt()).toBeNull()
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/assistant/usage'])
  })

  it('forgets the question when the user goes elsewhere before the chat opens', async () => {
    navigateToMock.mockResolvedValueOnce(new Error('cancelled'))
    await askAssistant('Was ist Kuriboh?')
    expect(takeAssistantPrompt()).toBeNull()
  })

  it('has chips that fit the account', async () => {
    const chips = (component: Awaited<ReturnType<typeof mount>>) => component.findAll(`${bar} li button`)
    expect(chips(await mount()).map(chip => chip.text())).not.toContain('Was fehlt mir für mein Deck?')
    const component = await mount({ decks: { total: 1, withFormat: 0, legal: 0, physical: 1, incomplete: 0, recent: [] } })
    expect(chips(component)[0]!.text()).toBe('Was fehlt mir für mein Deck?')
    await chips(component)[0]!.trigger('click')
    expect(takeAssistantPrompt()).toBe('Was fehlt mir für mein Deck?')
  })

  it('is not there when the assistant is switched off', async () => {
    state.chat = false
    expect((await mount()).find(bar).exists()).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('is locked while the budget is used up', async () => {
    state.usage = blockedBudget()
    const component = await mount()
    expect(component.find('[data-testid="assistant-usage-blocked"]').exists()).toBe(true)
    expect(component.find(`${bar} input`).attributes('disabled')).toBeDefined()
    expect(component.findAll(`${bar} button`).every(button => button.attributes('disabled') !== undefined)).toBe(true)
  })
})
