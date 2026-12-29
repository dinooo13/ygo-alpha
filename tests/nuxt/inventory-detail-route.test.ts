import { afterEach, describe, expect, it, vi } from 'vitest'
import { DOMWrapper, enableAutoUnmount } from '@vue/test-utils'
import { nextTick, toValue } from 'vue'
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import CardDetailModal from '~/components/card/CardDetailModal.vue'
import InventorySearchPanel from '~/components/inventory/InventorySearchPanel.vue'
import InventoryPage from '~/pages/inventory/index.vue'
import { mountInApp } from './fixtures/app'

// The inventory's detail panel follows `?card=` (#145), and "Liste" takes
// the search panel's filters.

// The global auth middleware would bounce `route: '/inventory?…'` to /login
// without a session — stub it so the page sees its own query (and a route
// push from a row doesn't wait on a stubbed `$fetch`).
vi.mock('~/utils/session', () => ({
  getAuthSession: vi.fn(() => Promise.resolve({ session: {}, user: { email: 'fabian@example.com', name: 'Fabian Meyer' } })),
}))

// UModal teleports its content to <body>.
function body() {
  return new DOMWrapper(document.body)
}

afterEach(() => {
  // A removal question a test left open: dismiss it like "Abbrechen".
  const confirm = useState<{ resolve: (value: boolean) => void } | null>('confirm-dialog-request')
  confirm.value?.resolve(false)
  confirm.value = null
  document.body.innerHTML = ''
  document.cookie = 'inventory_view=; max-age=0; path=/'
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  state.searchTotal = 0
})

// All tests share one router — unmount each page so an earlier one doesn't
// re-render on a later test's navigation (runs before the cleanup above).
enableAutoUnmount(afterEach)

const BLUE_EYES = 89631139

// The overlay loads the card from the catalog, its editor the card's rows.
function stubOverlayFetch() {
  vi.stubGlobal('$fetch', vi.fn((url: string) => {
    if (url === `/api/catalog/cards/${BLUE_EYES}`) {
      return Promise.resolve({
        card: {
          id: BLUE_EYES,
          name: 'Blue-Eyes White Dragon',
          nameDe: null,
          type: 'Normal Monster',
          frameType: 'normal',
          desc: 'This legendary dragon is a powerful engine of destruction.',
          descDe: null,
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
          tcgDate: null,
          ocgDate: null,
          ygoprodeckUrl: null,
        },
        printings: [],
        images: [],
      })
    }
    if (url === '/api/inventory') {
      return Promise.resolve({ items: [{ id: 'row-1', collectionId: null, quantity: 3, note: null }], total: 1 })
    }
    return Promise.reject(new Error(`unexpected ${url}`))
  }))
}

const listRow = {
  id: 'row-1',
  catalogCardId: BLUE_EYES,
  collectionId: null,
  quantity: 3,
  note: null,
  cardName: 'Blue-Eyes White Dragon',
  cardNameDe: null,
  cardType: 'Normal Monster',
  cardAttribute: 'LIGHT',
  cardTextExcerpt: null,
  cardTextExcerptDe: null,
  imageUrlSmall: null,
}

const facets = {
  types: ['Normal Monster', 'Spell Card'],
  attributes: ['LIGHT'],
  races: ['Dragon'],
  levels: [8],
}

const state = vi.hoisted(() => ({
  inventory: { items: [] as Array<Record<string, unknown>>, total: 0 },
  // Every `useFetch(url, opts)` call, so tests can read the reactive query.
  calls: [] as Array<{ url: string, opts?: { query?: unknown } }>,
  // "Galerie"'s total, for its pagination.
  searchTotal: 0,
}))

mockNuxtImport('useFetch', () => {
  return (url: string, opts?: { query?: unknown }) => {
    state.calls.push({ url, opts })
    if (url === '/api/inventory/search') {
      return { data: ref({ items: [], total: state.searchTotal, page: 1, pageSize: 24 }), pending: ref(false), error: ref(null), refresh: vi.fn() }
    }
    if (url === '/api/inventory/search/facets') {
      return { data: ref(facets), pending: ref(false), refresh: vi.fn() }
    }
    if (url === '/api/collections') {
      return { data: ref({ items: [], allCount: 3 }), pending: ref(false), status: ref('success'), refresh: vi.fn() }
    }
    return { data: ref(state.inventory), pending: ref(false), refresh: vi.fn() }
  }
})

function lastQuery(url: string): Record<string, unknown> {
  const call = state.calls.filter(c => c.url === url).at(-1)
  return toValue(call?.opts?.query as Record<string, unknown>)
}

describe('the detail panel in the URL (#145)', () => {
  it('opens from ?card= and drops the param when it closes', async () => {
    state.inventory = { items: [listRow], total: 1 }
    stubOverlayFetch()

    const component = await mountInApp(InventoryPage, { route: `/inventory?card=${BLUE_EYES}` })
    const route = useRouter().currentRoute

    await vi.waitFor(() => {
      expect(body().find('[role="dialog"]').exists()).toBe(true)
      expect(body().find('[aria-label="Anzahl in Ohne Sammlung"]').exists()).toBe(true)
    })
    // The card is on the page: its row is the preview.
    expect(body().find('[role="dialog"]').text()).toContain('Blue-Eyes White Dragon')
    // Not opened from a row: none is singled out.
    expect(body().find('[data-focused]').exists()).toBe(false)

    component.findComponent(CardDetailModal).vm.$emit('update:open', false)
    await vi.waitFor(() => {
      expect(route.value.query).toEqual({ view: 'list' })
    })
  })

  it('names a card that isn\'t on the page in the title and the removal question', async () => {
    // A link from the catalog (#187 follow-up): the card isn't in the list.
    state.inventory = { items: [], total: 0 }
    stubOverlayFetch()

    await mountInApp(InventoryPage, { route: `/inventory?card=${BLUE_EYES}` })

    const remove = '[aria-label="Aus Ohne Sammlung entfernen"]'
    await vi.waitFor(() => {
      expect(body().find('[role="dialog"] h2').text()).toBe('Blue-Eyes White Dragon')
      expect(body().find(remove).exists()).toBe(true)
    })
    await body().find(remove).trigger('click')

    const request = useState<{ description: string } | null>('confirm-dialog-request')
    expect(request.value?.description).toBe('Blue-Eyes White Dragon aus „Ohne Sammlung“ entfernen?')
  })

  it('drops an invalid ?card=', async () => {
    state.inventory = { items: [listRow], total: 1 }

    await mountInApp(InventoryPage, { route: '/inventory?card=abc&view=gallery' })
    const route = useRouter().currentRoute

    await vi.waitFor(() => {
      expect(route.value.query).toEqual({ view: 'gallery' })
    })
    expect(body().find('[role="dialog"]').exists()).toBe(false)
  })

  it('writes ?card= from a "Liste" row and highlights that row', async () => {
    state.inventory = { items: [listRow], total: 1 }
    stubOverlayFetch()

    const component = await mountInApp(InventoryPage, { route: '/inventory' })
    const route = useRouter().currentRoute

    await component.findAll('li button').find(button => button.text() === 'Blue-Eyes White Dragon')!.trigger('click')

    await vi.waitFor(() => {
      expect(route.value.query).toEqual({ view: 'list', card: String(BLUE_EYES) })
      expect(body().find('[aria-label="Anzahl in Ohne Sammlung"]').exists()).toBe(true)
    })
    const dialog = body().find('[role="dialog"]')
    expect(dialog.text()).toContain('Im Inventar')
    expect(dialog.find('[data-row-id="row-1"]').attributes('data-focused')).toBe('')
    expect(dialog.find<HTMLInputElement>('[aria-label="Anzahl in Ohne Sammlung"]').element.value).toBe('3')
  })
})

describe('filters in "Liste" (#145)', () => {
  it('sends the facets and "Auch im Kartentext suchen" to the list, and stays in "Liste"', async () => {
    state.inventory = { items: [listRow], total: 1 }
    state.calls = []

    const component = await mountInApp(InventoryPage, { route: '/inventory' })
    const route = useRouter().currentRoute
    const panel = component.findComponent(InventorySearchPanel)
    const filters = panel.props('filters') as { type: string[], level: number[] }

    panel.vm.$emit('update:filters', { ...filters, type: ['Spell Card'], level: [4, 7] })
    await nextTick()
    await component.find('[role="checkbox"]').trigger('click')
    await nextTick()

    expect(lastQuery('/api/inventory')).toMatchObject({ type: 'Spell Card', level: '4,7', inText: 1, page: 1 })
    // No "only in Galerie" hint, and no switch to "Galerie".
    expect(component.text()).not.toContain('nur in "Galerie"')
    await vi.waitFor(() => {
      expect(route.value.query.view).toBe('list')
    })
    const listToggle = component.findAll('button').find(btn => btn.text() === 'Liste')!
    expect(listToggle.attributes('aria-pressed')).toBe('true')
  })

  it('sorts the list, its default "recently changed" is unset (#216)', async () => {
    state.inventory = { items: [listRow], total: 45 }
    state.calls = []

    const component = await mountInApp(InventoryPage, { route: '/inventory?page=2' })
    const route = useRouter().currentRoute
    const select = component.findComponent(InventorySearchPanel).findComponent({ name: 'USelect' })
    expect(select.props('modelValue')).toBe('recent')
    expect((select.props('items') as Array<{ label: string }>).map(item => item.label))
      .toEqual(['Zuletzt geändert', 'Name (A-Z)', 'Name (Z-A)', 'Anzahl (absteigend)', 'Anzahl (aufsteigend)', 'Set-Code (A-Z)', 'Neueste'])
    expect(lastQuery('/api/inventory')).toMatchObject({ sort: 'recent', page: 2 })
    expect(lastQuery('/api/inventory/search')).toMatchObject({ sort: 'name' })

    // The gallery's default is a choice of its own here; page 1 again.
    select.vm.$emit('update:modelValue', 'name')
    await vi.waitFor(() => {
      expect(route.value.query).toEqual({ view: 'list', sort: 'name' })
    })
    expect(lastQuery('/api/inventory')).toMatchObject({ sort: 'name', page: 1 })

    select.vm.$emit('update:modelValue', 'recent')
    await vi.waitFor(() => {
      expect(route.value.query).toEqual({ view: 'list' })
    })
    expect(lastQuery('/api/inventory')).toMatchObject({ sort: 'recent' })
  })
})

describe('closing the detail panel (#148)', () => {
  it('goes back when the previous entry is this view without the card', async () => {
    state.inventory = { items: [listRow], total: 1 }
    stubOverlayFetch()

    const component = await mountInApp(InventoryPage, { route: '/inventory?q=Blue' })
    const router = useRouter()
    await component.findAll('li button').find(button => button.text() === 'Blue-Eyes White Dragon')!.trigger('click')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.query.card).toBe(String(BLUE_EYES))
    })

    // What vue-router's web history keeps after the push (and after Back → Forward).
    vi.spyOn(window.history, 'state', 'get').mockReturnValue({ back: '/inventory?q=Blue' })
    const back = vi.spyOn(router, 'back').mockImplementation(() => {})
    component.findComponent(CardDetailModal).vm.$emit('update:open', false)

    expect(back).toHaveBeenCalledTimes(1)
  })

  it('replaces the URL when the previous entry is something else', async () => {
    state.inventory = { items: [listRow], total: 1 }
    stubOverlayFetch()

    const component = await mountInApp(InventoryPage, { route: `/inventory?q=Blue&card=${BLUE_EYES}` })
    const router = useRouter()
    // E.g. the filters changed while the panel was open, or another page.
    vi.spyOn(window.history, 'state', 'get').mockReturnValue({ back: '/inventory?q=Dark' })
    const back = vi.spyOn(router, 'back')
    component.findComponent(CardDetailModal).vm.$emit('update:open', false)

    await vi.waitFor(() => {
      expect(router.currentRoute.value.query).toEqual({ view: 'list', q: 'Blue' })
    })
    expect(back).not.toHaveBeenCalled()
  })
})

describe('the search in the URL (#148)', () => {
  it('reads the search text, "Auch im Kartentext suchen" and the facets from a deep link', async () => {
    state.inventory = { items: [listRow], total: 1 }
    state.calls = []

    const component = await mountInApp(InventoryPage, { route: '/inventory?q=Blue&inText=1&type=Spell%20Card&level=4,7' })

    expect(lastQuery('/api/inventory')).toMatchObject({ q: 'Blue', inText: 1, type: 'Spell Card', level: '4,7', page: 1 })
    expect(lastQuery('/api/inventory/search')).toMatchObject({ q: 'Blue', inText: 1, type: 'Spell Card', level: '4,7' })
    expect(component.find<HTMLInputElement>('input[aria-label="Inventar durchsuchen"]').element.value).toBe('Blue')
    expect(component.find('[role="checkbox"]').attributes('aria-checked')).toBe('true')
    const filters = component.findComponent(InventorySearchPanel).props('filters') as { type: string[], level: number[] }
    expect(filters.type).toEqual(['Spell Card'])
    expect(filters.level).toEqual([4, 7])
  })

  it('writes "Auch im Kartentext suchen" to the URL and removes it again', async () => {
    state.inventory = { items: [listRow], total: 1 }

    const component = await mountInApp(InventoryPage, { route: '/inventory' })
    const route = useRouter().currentRoute

    await component.find('[role="checkbox"]').trigger('click')
    await vi.waitFor(() => {
      expect(route.value.query).toEqual({ view: 'list', inText: '1' })
    })

    await component.find('[role="checkbox"]').trigger('click')
    await vi.waitFor(() => {
      expect(route.value.query).toEqual({ view: 'list' })
    })
  })

  it('writes a facet change as a comma list, the sort and the debounced search text', async () => {
    state.inventory = { items: [listRow], total: 1 }

    const component = await mountInApp(InventoryPage, { route: '/inventory?view=gallery' })
    const route = useRouter().currentRoute
    const panel = component.findComponent(InventorySearchPanel)
    const filters = panel.props('filters') as unknown as Record<string, unknown>

    panel.vm.$emit('update:filters', { ...filters, type: ['Spell Card', 'Normal Monster'], sort: 'quantity' })
    await vi.waitFor(() => {
      expect(route.value.query).toEqual({ view: 'gallery', type: 'Spell Card,Normal Monster', sort: 'quantity' })
    })

    await component.find('input[aria-label="Inventar durchsuchen"]').setValue('Drache')
    await vi.waitFor(() => {
      expect(route.value.query.q).toBe('Drache')
    }, { timeout: 2000 })
  })

  it('reads and writes the list\'s page; a filter change goes back to page 1', async () => {
    state.inventory = { items: [listRow], total: 45 }
    state.calls = []

    const component = await mountInApp(InventoryPage, { route: '/inventory?page=2' })
    const route = useRouter().currentRoute
    expect(lastQuery('/api/inventory')).toMatchObject({ page: 2 })

    const pagination = component.findComponent({ name: 'UPagination' })
    pagination.vm.$emit('update:page', 3)
    await vi.waitFor(() => {
      expect(route.value.query).toEqual({ view: 'list', page: '3' })
    })
    expect(lastQuery('/api/inventory')).toMatchObject({ page: 3 })

    await component.find('[role="checkbox"]').trigger('click')
    await vi.waitFor(() => {
      expect(route.value.query).toEqual({ view: 'list', inText: '1' })
    })
    expect(lastQuery('/api/inventory')).toMatchObject({ page: 1 })
  })

  it('keeps "Galerie"\'s page in the URL, not the list\'s', async () => {
    state.inventory = { items: [listRow], total: 45 }
    state.searchTotal = 100
    state.calls = []

    await mountInApp(InventoryPage, { route: '/inventory?view=gallery&page=3' })

    expect(lastQuery('/api/inventory/search')).toMatchObject({ page: 3 })
    expect(lastQuery('/api/inventory')).toMatchObject({ page: 1 })
    expect(useRouter().currentRoute.value.query).toEqual({ view: 'gallery', page: '3' })
  })

  it('shows the last page for a `?page=` past the end', async () => {
    state.inventory = { items: [listRow], total: 45 }
    state.calls = []

    await mountInApp(InventoryPage, { route: '/inventory?page=9' })
    const route = useRouter().currentRoute

    await vi.waitFor(() => {
      expect(route.value.query).toEqual({ view: 'list', page: '3' })
    })
    expect(lastQuery('/api/inventory')).toMatchObject({ page: 3 })
  })
})
