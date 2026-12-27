import { afterEach, describe, expect, it, vi } from 'vitest'
import { DOMWrapper, flushPromises } from '@vue/test-utils'
import { nextTick, toValue } from 'vue'
import { mountSuspended, mockNuxtImport } from '@nuxt/test-utils/runtime'
import { CardDetailModal, CardFacetFilters, InventoryAddToInventoryModal, USelect } from '#components'
import CatalogPage from '~/pages/catalog.vue'
import { setTestLocale } from './fixtures/locale'
import { expectRouteKept } from './fixtures/route'
import { selectWithOption } from './fixtures/select-wrapper'

// The global auth middleware would bounce `route: '/catalog?…'` to /login
// without a session — stub it so the page sees its own query.
vi.mock('~/utils/session', () => ({
  getAuthSession: vi.fn(() => Promise.resolve({ session: {}, user: { email: 'fabian@example.com', name: 'Fabian Meyer' } })),
}))

const catalogState = vi.hoisted(() => ({
  total: 1,
  // One `pending` for the card search across mounts, so a test can flip the
  // grid to its loading skeletons (#98).
  searchPending: null as null | { value: boolean },
  // Every `useFetch(url, opts)` call, so tests can read the reactive query.
  calls: [] as Array<{ url: string, opts?: { query?: unknown } }>,
  // Replaces the one Blue-Eyes result when set.
  items: null as null | Array<Record<string, unknown>>,
  // `/api/inventory/owned-quantities` (#187); `null` stands for a request
  // that hasn't answered or failed.
  owned: { 1: 3 } as null | Record<string, number>,
  refreshOwned: null as null | ReturnType<typeof vi.fn>,
}))

function lastQuery(url: string): Record<string, unknown> {
  const call = catalogState.calls.filter(c => c.url === url).at(-1)
  return toValue(call?.opts?.query as Record<string, unknown>)
}

// UModal teleports its content to <body> (same note as in collections-ui.test.ts).
function body() {
  return new DOMWrapper(document.body)
}

// Every mounted page is unmounted before the body is cleared: a page left
// mounted (with its teleported modal) would re-render into the cleared body
// on the next route change.
const mounted: Array<{ unmount: () => void }> = []

async function mountPage(options: { route?: string } = {}) {
  const component = await mountSuspended(CatalogPage, options)
  mounted.push(component)
  if (options.route) expectRouteKept(options.route)
  return component
}

afterEach(async () => {
  for (const component of mounted.splice(0)) {
    component.unmount()
  }
  document.body.innerHTML = ''
  catalogState.total = 1
  catalogState.calls = []
  catalogState.items = null
  catalogState.owned = { 1: 3 }
  catalogState.refreshOwned = null
  if (catalogState.searchPending) {
    catalogState.searchPending.value = false
  }
  useState('card-locale-choice').value = null
  vi.unstubAllGlobals()
  await useRouter().replace('/catalog')
  await setTestLocale('de')
})

function cardDetail(overrides: { nameDe?: string | null, descDe?: string | null } = {}, printings: Array<{ setCode: string, setName: string, rarity: string | null, price: string | null }> = []) {
  return {
    card: {
      id: 1,
      name: 'Blue-Eyes White Dragon',
      nameDe: 'Blauäugiger w. Drache',
      type: 'Normal Monster',
      frameType: 'normal',
      desc: 'This legendary dragon is a powerful engine of destruction.',
      descDe: 'Dieser legendäre Drache ist eine mächtige Zerstörungsmaschine.',
      race: 'Dragon',
      archetype: null,
      attribute: 'LIGHT',
      atk: 3000,
      def: 2500,
      level: 8,
      linkval: null,
      scale: null,
      linkMarkers: null,
      typeLine: null,
      banlistInfo: null,
      cardPrices: null,
      tcgDate: null,
      ocgDate: null,
      ygoprodeckUrl: null,
      ...overrides,
    },
    printings,
    images: [],
  }
}

async function openDetail(detail: ReturnType<typeof cardDetail>) {
  vi.stubGlobal('$fetch', vi.fn(() => Promise.resolve(detail)))
  // The detail opens through the route (`?card=`), then loads the card.
  const component = await mountPage({ route: '/catalog?card=1' })
  await flushPromises()
  return component
}

mockNuxtImport('useFetch', () => {
  return vi.fn((url: string | (() => string | null), opts?: { query?: unknown }) => {
    const resolvedUrl = typeof url === 'function' ? url() : url
    catalogState.calls.push({ url: resolvedUrl ?? '', opts })

    if (resolvedUrl === '/api/catalog/facets') {
      return {
        data: ref({
          types: ['Normal Monster'],
          attributes: ['LIGHT'],
          races: ['Dragon'],
          levels: [8],
          sets: [{ id: 'legend-of-blue-eyes', name: 'Legend of Blue Eyes' }],
        }),
      }
    }

    if (resolvedUrl === '/api/catalog/cards') {
      return {
        data: ref({
          items: catalogState.items ?? [{
            id: 1,
            name: 'Blue-Eyes White Dragon',
            nameDe: 'Blauäugiger w. Drache',
            type: 'Normal Monster',
            frameType: 'normal',
            attribute: 'LIGHT',
            race: 'Dragon',
            level: 8,
            linkval: null,
            atk: 3000,
            def: 2500,
            imageSmall: 'https://img/blue-small.jpg',
          }],
          total: catalogState.total,
          page: 1,
          pageSize: 24,
        }),
        pending: (catalogState.searchPending ??= ref(false)),
        error: ref(null),
        refresh: vi.fn(),
      }
    }

    if (resolvedUrl === '/api/inventory/owned-quantities') {
      return {
        data: ref(catalogState.owned),
        pending: ref(false),
        error: ref(null),
        refresh: (catalogState.refreshOwned = vi.fn(() => Promise.resolve())),
      }
    }

    // "Zum Inventar" refreshes the collections after a save.
    if (resolvedUrl === '/api/collections') {
      return {
        data: ref({ items: [], allCount: 0 }),
        pending: ref(false),
        error: ref(null),
        refresh: vi.fn(() => Promise.resolve()),
      }
    }

    return {
      data: ref(null),
      pending: ref(false),
      error: ref(null),
    }
  })
})

// The tile of card 1: the owned line and the buttons below it.
function tile(component: Awaited<ReturnType<typeof mountPage>>) {
  return component.find('article')
}

describe('catalog page', () => {
  it('renders German catalog controls and result tiles', async () => {
    const component = await mountPage()

    expect(component.text()).toContain('Katalog')
    expect(component.find('input[aria-label="Karten suchen"]').exists()).toBe(true)
    // The inventory's filter menus, no native selects left (#63).
    expect(component.find('select').exists()).toBe(false)
    for (const label of ['Typ', 'Attribut', 'Monsterart', 'Stufe/Rang', 'Sortierung']) {
      expect(component.find(`[aria-label="${label}"]`).exists()).toBe(true)
    }
    // German card names by default: the card language follows the interface (ADR 0015).
    expect(component.text()).toContain('Blauäugiger w. Drache')
    expect(component.text()).not.toContain('Blue-Eyes White Dragon')
    // Konami's word on the tile (#101).
    expect(component.text()).toContain('Stufe 8')

    // The set filter used to be a native `<select>` with 1000+ unsearchable
    // options (UX review #5) — now a searchable `USelectMenu`.
    expect(component.find('select[aria-label="Set"]').exists()).toBe(false)
    expect(component.find('[aria-label="Set"]').exists()).toBe(true)
  })

  it('shows a Link monster\'s rating on its tile', async () => {
    catalogState.items = [{
      id: 1861629,
      name: 'Decode Talker',
      nameDe: 'Dekodier-Sprecher',
      type: 'Link Monster',
      frameType: 'link',
      attribute: 'DARK',
      race: 'Cyberse',
      level: null,
      linkval: 3,
      atk: 2300,
      def: null,
      imageSmall: null,
    }]
    const component = await mountPage()

    expect(component.text()).toContain('Dekodier-Sprecher')
    expect(component.text()).toContain('Link 3')
  })

  it('reads the facet filters from a deep link (#63)', async () => {
    const component = await mountPage({ route: '/catalog?attribute=LIGHT&level=8' })

    expect(lastQuery('/api/catalog/cards')).toMatchObject({ attribute: 'LIGHT', level: '8' })
    // The triggers show the selection in the card language; the value stays English.
    expect(component.find('[aria-label="Attribut"]').text()).toContain('LICHT')
    expect(component.find('[aria-label="Stufe/Rang"]').text()).toContain('Stufe/Rang 8')
  })

  it('writes a multi-selection as a comma list; reset clears it (#63)', async () => {
    const component = await mountPage()
    const route = useRouter().currentRoute

    component.findComponent(CardFacetFilters).vm.$emit('update:attribute', ['LIGHT', 'DARK'])
    await vi.waitFor(() => {
      expect(route.value.query.attribute).toBe('LIGHT,DARK')
    })
    expect(lastQuery('/api/catalog/cards')).toMatchObject({ attribute: 'LIGHT,DARK', page: 1 })

    const reset = component.findAll('button').find(btn => btn.text() === 'Zurücksetzen')
    await reset!.trigger('click')
    await vi.waitFor(() => {
      expect(route.value.query.attribute).toBeUndefined()
    })
    expect(lastQuery('/api/catalog/cards').attribute).toBeUndefined()
    expect(component.findComponent(CardFacetFilters).props('attribute')).toEqual([])
  })

  it('writes the sort to the URL (#63)', async () => {
    const component = await mountPage()
    const route = useRouter().currentRoute

    const sort = selectWithOption(component.findAllComponents(USelect), '-name')
    expect(sort).toBeTruthy()
    await sort!.setValue('-name')
    await vi.waitFor(() => {
      expect(route.value.query.sort).toBe('-name')
    })
    expect(lastQuery('/api/catalog/cards')).toMatchObject({ sort: '-name' })
  })

  // "Auch im Kartentext suchen" (owner feedback in #148): the server already
  // takes `inText`; the page sends it only with a search text and keeps it in the URL.
  it('reads "Auch im Kartentext suchen" from a deep link', async () => {
    const component = await mountPage({ route: '/catalog?q=Hexer&inText=1' })

    expect(lastQuery('/api/catalog/cards')).toMatchObject({ q: 'Hexer', inText: 1 })
    const checkbox = component.find('[role="checkbox"]')
    expect(checkbox.attributes('aria-checked')).toBe('true')
    expect(component.text()).toContain('Auch im Kartentext suchen')
  })

  it('writes "Auch im Kartentext suchen" to the URL and goes back to page 1', async () => {
    const component = await mountPage({ route: '/catalog?q=Hexer&page=3' })
    const route = useRouter().currentRoute
    expect(lastQuery('/api/catalog/cards')).toMatchObject({ q: 'Hexer', page: 3 })
    expect(lastQuery('/api/catalog/cards').inText).toBeUndefined()

    await component.find('[role="checkbox"]').trigger('click')
    await vi.waitFor(() => {
      expect(route.value.query.inText).toBe('1')
    })
    expect(route.value.query.page).toBeUndefined()
    expect(lastQuery('/api/catalog/cards')).toMatchObject({ q: 'Hexer', inText: 1, page: 1 })
  })

  it('keeps "Auch im Kartentext suchen" in the URL without a search text, but not in the query; reset clears it', async () => {
    const component = await mountPage()
    const route = useRouter().currentRoute

    await component.find('[role="checkbox"]').trigger('click')
    await vi.waitFor(() => {
      expect(route.value.query.inText).toBe('1')
    })
    // Without a search text it would change nothing, so the grid isn't refetched.
    expect(lastQuery('/api/catalog/cards').inText).toBeUndefined()

    const reset = component.findAll('button').find(btn => btn.text() === 'Zurücksetzen')
    await reset!.trigger('click')
    await vi.waitFor(() => {
      expect(route.value.query.inText).toBeUndefined()
    })
    expect(component.find('[role="checkbox"]').attributes('aria-checked')).toBe('false')
  })

  it('opens the add-to-inventory modal pre-filled with the clicked card (#6)', async () => {
    const component = await mountPage()

    const addButton = component.findAll('button').find(btn => btn.text() === 'Zum Inventar')
    expect(addButton).toBeTruthy()
    await addButton!.trigger('click')

    expect(body().text()).toContain('Karte hinzufügen')
    expect(body().text()).toContain('Blauäugiger w. Drache')
    expect(body().text()).toContain('Anzahl')
    expect(body().text()).toContain('Sammlung')
    // No collector details since ADR 0017.
    expect(body().text()).not.toContain('Drucksprache')
  })

  it('keeps a wishlist toggle that finishes while the grid reloads (#98)', async () => {
    const component = await mountPage()
    let finish!: () => void
    vi.stubGlobal('$fetch', vi.fn(() => new Promise<void>((resolve) => {
      finish = resolve
    })))

    const wishlistButton = component.findAll('button').find(btn => btn.text() === 'Zur Wunschliste')
    await wishlistButton!.trigger('click')

    // A new search starts: the previous grid stays, dimmed (#148)…
    catalogState.searchPending!.value = true
    await nextTick()
    const results = component.find('[data-testid="catalog-results"]')
    expect(results.attributes('aria-busy')).toBe('true')
    expect(results.classes()).toContain('opacity-50')
    expect(component.text()).toContain('Blauäugiger w. Drache')
    expect(component.text()).toContain('Zur Wunschliste')

    // …the toggle finishes meanwhile, and the new grid shows it.
    finish()
    await flushPromises()
    catalogState.searchPending!.value = false
    await nextTick()
    expect(component.text()).toContain('Auf der Wunschliste')
    expect(component.find('[data-testid="catalog-results"]').attributes('aria-busy')).toBeUndefined()
    expect(component.find('[data-testid="catalog-results"]').classes()).not.toContain('opacity-50')
  })

  it('shows skeletons only while the very first search loads (#148)', async () => {
    catalogState.searchPending = ref(true)
    const component = await mountPage()

    expect(component.text()).not.toContain('Blauäugiger w. Drache')
    expect(component.find('[data-testid="catalog-results"]').exists()).toBe(false)
    expect(component.findAll('[data-slot="base"].animate-pulse, .animate-pulse').length).toBeGreaterThanOrEqual(12)
  })

  it('pushes a history entry when a tile opens the card (#148)', async () => {
    const component = await mountPage()
    const push = vi.spyOn(useRouter(), 'push')
    try {
      const tileButton = component.findAll('button').find(btn => btn.text() === 'Blauäugiger w. Drache')
      await tileButton!.trigger('click')

      expect(push).toHaveBeenCalledWith({ query: expect.objectContaining({ card: '1' }) })
    }
    finally {
      push.mockRestore()
    }
  })

  it('drops `?card=` with a replace when a deep-linked overlay closes (#148)', async () => {
    const component = await openDetail(cardDetail())
    const route = useRouter().currentRoute
    const back = vi.spyOn(useRouter(), 'back')
    try {
      expect(route.value.query.card).toBe('1')

      component.findComponent(CardDetailModal).vm.$emit('update:open', false)
      await vi.waitFor(() => {
        expect(route.value.query.card).toBeUndefined()
      })
      expect(route.value.path).toBe('/catalog')
      // The previous entry isn't this catalog view without the card.
      expect(back).not.toHaveBeenCalled()
    }
    finally {
      back.mockRestore()
    }
  })

  it('replaces the entry when an alias passcode resolves to its canonical card (ADR 0024)', async () => {
    const component = await openDetail(cardDetail())
    // Card 2 loads as itself (the stub above answers card 1 for every id).
    const detail = cardDetail()
    vi.stubGlobal('$fetch', vi.fn((url: string) => Promise.resolve({
      ...detail,
      card: { ...detail.card, id: Number(url.split('/').pop()) },
    })))
    const replace = vi.spyOn(useRouter(), 'replace')
    const push = vi.spyOn(useRouter(), 'push')
    try {
      component.findComponent(CardDetailModal).vm.$emit('resolved', 2)
      await vi.waitFor(() => {
        expect(useRouter().currentRoute.value.query.card).toBe('2')
      })
      expect(replace).toHaveBeenCalledWith({ query: expect.objectContaining({ card: '2' }) })
      expect(push).not.toHaveBeenCalled()
    }
    finally {
      replace.mockRestore()
      push.mockRestore()
    }
  })

  it('offers "Zum Deck" in the card detail (#148)', async () => {
    await openDetail(cardDetail())

    const dialog = body().find('[role="dialog"]')
    const buttons = dialog.findAll('button').map(button => button.text())
    expect(buttons).toContain('Zum Deck')
    // After "Zum Inventar", before the wishlist toggle.
    expect(buttons.indexOf('Zum Deck')).toBeGreaterThan(buttons.indexOf('Zum Inventar'))
    expect(buttons.indexOf('Zum Deck')).toBeLessThan(buttons.indexOf('Zur Wunschliste'))
  })

  it('shows "Besitz: x" directly above "Zum Inventar" on the tile (#187)', async () => {
    const component = await mountPage()

    const count = tile(component).find('[data-testid="owned-count"]')
    expect(count.exists()).toBe(true)
    expect(count.text()).toBe('Besitz: 3')
    // The count comes before "Zum Inventar" in the tile.
    const html = tile(component).html()
    expect(html.indexOf('owned-count')).toBeLessThan(html.indexOf('Zum Inventar'))
    expect(html.indexOf('owned-count')).toBeGreaterThan(html.indexOf('Stufe 8'))
  })

  it('links the count to the card\'s panel in the inventory', async () => {
    const component = await mountPage()

    const link = tile(component).find('a[href="/inventory?card=1"]')
    expect(link.exists()).toBe(true)
    expect(link.find('[data-testid="owned-count"]').text()).toBe('Besitz: 3')
    expect(link.attributes('aria-label')).toBe('Besitz: 3. Blauäugiger w. Drache im Inventar öffnen')
    // Above the tile's stretched link, or that link swallows the click.
    expect(link.classes()).toContain('z-10')
  })

  it('shows no count for an unowned card, or while the counts load, but keeps the line (#187)', async () => {
    const owned = await mountPage()
    const ownedLines = tile(owned).findAll('[data-testid="owned-line"]')

    catalogState.owned = { 1: 0 }
    const unowned = await mountPage()
    expect(tile(unowned).find('[data-testid="owned-count"]').exists()).toBe(false)
    expect(tile(unowned).text()).not.toContain('Besitz')
    expect(tile(unowned).find('a[href^="/inventory"]').exists()).toBe(false)
    // Same reserved line on both tiles, so the grid doesn't move.
    expect(tile(unowned).findAll('[data-testid="owned-line"]')).toHaveLength(ownedLines.length)
    expect(ownedLines).toHaveLength(1)
    expect(ownedLines[0]!.classes()).toContain('h-4')

    catalogState.owned = {}
    const missing = await mountPage()
    expect(tile(missing).find('[data-testid="owned-count"]').exists()).toBe(false)
    expect(tile(missing).find('a[href^="/inventory"]').exists()).toBe(false)
    expect(tile(missing).findAll('[data-testid="owned-line"]')).toHaveLength(ownedLines.length)

    catalogState.owned = null
    const failed = await mountPage()
    expect(tile(failed).find('[data-testid="owned-count"]').exists()).toBe(false)
    expect(tile(failed).find('a[href^="/inventory"]').exists()).toBe(false)
    expect(tile(failed).findAll('[data-testid="owned-line"]')).toHaveLength(ownedLines.length)
  })

  it('asks for the page\'s cards plus a deep-linked card (#187)', async () => {
    await mountPage()
    expect(lastQuery('/api/inventory/owned-quantities')).toEqual({ ids: '1' })

    catalogState.calls = []
    const detail = cardDetail()
    vi.stubGlobal('$fetch', vi.fn(() => Promise.resolve({ ...detail, card: { ...detail.card, id: 7 } })))
    await mountPage({ route: '/catalog?card=7' })
    await flushPromises()
    expect(lastQuery('/api/inventory/owned-quantities')).toEqual({ ids: '1,7' })
  })

  it('shows the count above the buttons in the card detail (#187)', async () => {
    await openDetail(cardDetail())

    const dialog = body().find('[role="dialog"]')
    const count = dialog.find('[data-testid="owned-count"]')
    expect(count.exists()).toBe(true)
    expect(count.text()).toBe('Besitz: 3')
    const html = dialog.html()
    expect(html.indexOf('owned-count')).toBeLessThan(html.indexOf('Zum Inventar'))
    // The count links to the card's panel in the inventory.
    const link = dialog.find('a[href="/inventory?card=1"]')
    expect(link.exists()).toBe(true)
    expect(link.attributes('aria-label')).toBe('Besitz: 3. Blauäugiger w. Drache im Inventar öffnen')
    expect(dialog.find('[data-testid="owned-line"]').classes()).toContain('h-5')
  })

  it('shows no count in the card detail for an unowned card (#187)', async () => {
    catalogState.owned = { 1: 0 }
    await openDetail(cardDetail())

    const dialog = body().find('[role="dialog"]')
    expect(dialog.text()).toContain('Zum Inventar')
    expect(dialog.find('[data-testid="owned-count"]').exists()).toBe(false)
    expect(dialog.find('a[href^="/inventory"]').exists()).toBe(false)
    // The line is still there, so the buttons don't move when a count appears.
    const line = dialog.find('[data-testid="owned-line"]')
    expect(line.exists()).toBe(true)
    expect(line.classes()).toContain('h-5')
  })

  it('refreshes the counts after "Zum Inventar" saves (#187)', async () => {
    const component = await mountPage()
    expect(catalogState.refreshOwned).not.toHaveBeenCalled()

    component.findComponent(InventoryAddToInventoryModal).vm.$emit('saved')
    await flushPromises()

    expect(catalogState.refreshOwned).toHaveBeenCalledTimes(1)
  })

  it('shows the count in English (#187)', async () => {
    await setTestLocale('en')
    catalogState.owned = { 1: 1234 }
    const component = await mountPage()

    expect(tile(component).find('[data-testid="owned-count"]').text()).toBe('Owned: 1,234')
    expect(tile(component).find('a[href="/inventory?card=1"]').attributes('aria-label'))
      .toBe('Owned: 1,234. Open Blue-Eyes White Dragon in the inventory')
  })

  it('shows the result count with a thousands separator and the right plural', async () => {
    const one = await mountPage()
    expect(one.text()).toContain('1 Karte')
    expect(one.text()).not.toContain('1 Karten')

    catalogState.total = 13_000
    const many = await mountPage()
    expect(many.text()).toContain('13.000 Karten')
  })

  it('renders in English', async () => {
    await setTestLocale('en')
    catalogState.total = 13_000
    const component = await mountPage()

    const text = component.text()
    expect(text).toContain('Catalog')
    expect(text).toContain('13,000 cards')
    expect(text).toContain('Add to inventory')
    expect(text).toContain('Add to wishlist')
    expect(text).toContain('Level 8')
    expect(text).toContain('Blue-Eyes White Dragon')
    expect(text).not.toContain('Blauäugiger')
    expect(component.find('input[aria-label="Search cards"]').exists()).toBe(true)
    expect(text).toContain('Also search card text')
    expect(component.find('[aria-label="Type"]').exists()).toBe(true)
    expect(component.find('[aria-label="Sort by"]').exists()).toBe(true)
    expect(text).not.toContain('Karten')
    expect(text).not.toContain('Zum Inventar')

    const addButton = component.findAll('button').find(btn => btn.text() === 'Add to inventory')
    await addButton!.trigger('click')

    const modal = body().text()
    expect(modal).toContain('Add card')
    expect(modal).toContain('Quantity')
    expect(modal).toContain('Collection')
    expect(modal).not.toContain('Anzahl')
  })

  it('shows English card names in a German interface when the profile says so', async () => {
    useState('card-locale-choice').value = 'en'
    const component = await mountPage()

    expect(component.text()).toContain('Katalog')
    expect(component.text()).toContain('Blue-Eyes White Dragon')
    expect(component.text()).not.toContain('Blauäugiger')
  })

  it('shows the German name, the English name, the German text and no source credit in the detail', async () => {
    await openDetail(cardDetail())
    const detail = body().text()

    expect(detail).toContain('Blauäugiger w. Drache')
    expect(detail).toContain('Englisch: Blue-Eyes White Dragon')
    expect(detail).toContain('Dieser legendäre Drache')
    expect(detail).not.toContain('powerful engine')
    // No source credit in the UI (#87, ADR 0017); the README names the source.
    expect(detail).not.toContain('Deutsche Kartentexte')
    expect(body().find('a[href*="yugioh-card-history"]').exists()).toBe(false)
  })

  it('shows the printings and the actions in the detail; "Zum Inventar" opens the add dialog on top (#88)', async () => {
    await openDetail(cardDetail({}, [{ setCode: 'LOB-001', setName: 'Legend of Blue Eyes White Dragon', rarity: 'Ultra Rare', price: null }]))

    const dialog = body().find('[role="dialog"]')
    expect(dialog.find('h2').text()).toBe('Blauäugiger w. Drache')
    expect(dialog.text()).toContain('Printings')
    expect(dialog.text()).toContain('Legend of Blue Eyes White Dragon')
    expect(dialog.text()).toMatch(/LOB-001\s*·\s*Ultra Rare/)
    expect(dialog.text()).toContain('Zur Wunschliste')

    const addButton = dialog.findAll('button').find(btn => btn.text() === 'Zum Inventar')
    expect(addButton).toBeTruthy()
    await addButton!.trigger('click')

    await vi.waitFor(() => {
      expect(body().findAll('[role="dialog"]')).toHaveLength(2)
    })
    const addDialog = body().findAll('[role="dialog"]')[1]!
    expect(addDialog.text()).toContain('Karte hinzufügen')
    expect(addDialog.text()).toContain('Blauäugiger w. Drache')
  })

  it('falls back to the English text with a hint when a card has no German data', async () => {
    await openDetail(cardDetail({ nameDe: null, descDe: null }))
    const detail = body().text()

    expect(detail).toContain('Blue-Eyes White Dragon')
    expect(detail).not.toContain('Englisch:')
    expect(detail).toContain('powerful engine')
    expect(detail).toContain('Für diese Karte gibt es keinen deutschen Kartentext.')
    expect(detail).not.toContain('Deutsche Kartentexte')
  })

  it('shows only English in the detail in English', async () => {
    await setTestLocale('en')
    await openDetail(cardDetail())
    const detail = body().text()

    expect(detail).toContain('Blue-Eyes White Dragon')
    expect(detail).toContain('powerful engine')
    expect(detail).not.toContain('Blauäugiger')
    expect(detail).not.toContain('English:')
    expect(detail).not.toContain('German card texts')
  })
})
