import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { mountSuspended, mockNuxtImport } from '@nuxt/test-utils/runtime'
import { InventoryAddToInventoryModal, UButton, UTooltip } from '#components'
import WishlistPage from '~/pages/wishlist.vue'
import AddToInventoryModal from '~/components/inventory/AddToInventoryModal.vue'
import AddToWishlistButton from '~/components/wishlist/AddToWishlistButton.vue'
import type { OwnProfile, WishlistItemView, WishlistResponse } from '~~/shared/sharing'
import { mountInApp } from './fixtures/app'
import { setTestLocale } from './fixtures/locale'

const state = vi.hoisted(() => ({
  wishlist: { items: [], total: 0, page: 1, pageSize: 24 } as WishlistResponse,
  profile: {
    userId: 'user-a',
    handle: 'fabian',
    displayName: 'Fabian',
    bio: null,
    inventoryVisibility: 'private',
    wishlistVisibility: 'private',
    locale: null,
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-01T00:00:00.000Z',
  } as OwnProfile,
  collections: { items: [{ id: 'col-1', name: 'Binder', description: null, cardCount: 0, visibility: 'private' }], allCount: 0 },
  /** When set, the wishlist's `refresh()` is pending until this settles. */
  wishlistRefresh: null as null | (() => Promise<void>),
  /** When set, what the wishlist's `refresh()` loads. */
  wishlistAfterRefresh: null as null | WishlistResponse,
}))

// `useOwnProfile()` shares its `/api/profile` fetch across every page that
// calls it (see app/composables/useOwnProfile.ts) — the mock has to branch
// on the URL, unlike the page's own single-endpoint fetch it replaced.
mockNuxtImport('useFetch', () => {
  return (url: string | (() => string)) => {
    const resolvedUrl = typeof url === 'function' ? url() : url
    if (resolvedUrl === '/api/profile') {
      return { data: ref(state.profile), pending: ref(false), error: ref(null), refresh: vi.fn() }
    }
    if (resolvedUrl === '/api/collections') {
      return { data: ref(state.collections), pending: ref(false), error: ref(null), refresh: vi.fn() }
    }
    const data = ref(state.wishlist)
    const pending = ref(false)
    const refresh = vi.fn(async () => {
      if (!state.wishlistRefresh) {
        return
      }
      pending.value = true
      try {
        await state.wishlistRefresh()
        if (state.wishlistAfterRefresh) {
          data.value = state.wishlistAfterRefresh
        }
      }
      finally {
        pending.value = false
      }
    })
    return { data, pending, error: ref(null), refresh }
  }
})

enableAutoUnmount(afterEach)

afterEach(async () => {
  state.wishlistRefresh = null
  state.wishlistAfterRefresh = null
  vi.unstubAllGlobals()
  await setTestLocale('de')
})

function item(overrides: Partial<WishlistItemView> = {}): WishlistItemView {
  return {
    id: 'wish-1',
    catalogCardId: 1,
    name: 'Kuriboh',
    nameDe: null,
    type: 'Effect Monster',
    imageSmall: null,
    imageDe: null,
    retired: false,
    quantity: 1,
    note: null,
    owned: 0,
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-01T00:00:00.000Z',
    ...overrides,
  }
}

describe('wishlist page', () => {
  it('shows the empty state when there are no items', async () => {
    state.wishlist = { items: [], total: 0, page: 1, pageSize: 24 }

    const component = await mountInApp(WishlistPage)

    expect(component.text()).toContain('Noch keine Karten auf der Wunschliste.')
    expect(component.find('[data-testid="copy-wants"]').exists()).toBe(false)
  })

  it('lists wishlist items', async () => {
    state.wishlist = { items: [item()], total: 1, page: 1, pageSize: 24 }

    const component = await mountInApp(WishlistPage)

    expect(component.text()).toContain('Kuriboh')
    expect(component.find('[data-testid="copy-wants"]').attributes('disabled')).toBeUndefined()
  })

  it('marks a card YGOPRODeck no longer lists, and only that one (ADR 0019)', async () => {
    state.wishlist = {
      items: [item(), item({ id: 'wish-2', catalogCardId: 2, name: 'Old Placeholder', retired: true })],
      total: 2,
      page: 1,
      pageSize: 24,
    }

    const component = await mountInApp(WishlistPage)

    const badges = component.findAll('[data-testid="card-retired-badge"]')
    expect(badges).toHaveLength(1)
    expect(badges[0]!.text()).toBe('Nicht mehr im Katalog')
    const rows = component.findAll('li')
    expect(rows.find(row => row.text().includes('Old Placeholder'))!.text()).toContain('Nicht mehr im Katalog')
  })

  it('links each row to the card\'s Cardmarket page, by its English name, in a new tab (#185)', async () => {
    state.wishlist = {
      items: [item({ name: 'Blue-Eyes White Dragon', nameDe: 'Blauäugiger w. Drache' })],
      total: 1,
      page: 1,
      pageSize: 24,
    }

    const component = await mountInApp(WishlistPage)
    const link = component.find('a[href="https://www.cardmarket.com/de/YuGiOh/Cards/Blue-Eyes-White-Dragon"]')
    expect(link.exists()).toBe(true)
    expect(link.attributes('target')).toBe('_blank')
    expect(link.attributes('rel')).toContain('noopener')
    expect(link.attributes('rel')).toContain('noreferrer')
    expect(link.attributes('aria-label')).toBe('Blauäugiger w. Drache bei Cardmarket (öffnet in neuem Tab)')
    // A cart with a tooltip (#199): no visible label.
    expect(link.text()).toBe('')
    expect(component.findAllComponents(UButton).find(button => button.element === link.element)!.props('icon')).toBe('i-lucide-shopping-cart')
    expect(component.findAllComponents(UTooltip).map(tooltip => tooltip.props('text'))).toContain('Auf Cardmarket ansehen')

    // The path language follows the interface language.
    await setTestLocale('en')
    await flushPromises()
    expect(component.find('a[href="https://www.cardmarket.com/en/YuGiOh/Cards/Blue-Eyes-White-Dragon"]').exists()).toBe(true)
  })

  it('removes a row via DELETE /api/wishlist/:id', async () => {
    state.wishlist = { items: [item()], total: 1, page: 1, pageSize: 24 }
    const fetchMock = vi.fn(() => Promise.resolve(undefined))
    vi.stubGlobal('$fetch', fetchMock)

    const component = await mountInApp(WishlistPage)
    const removeButton = component.find('button[aria-label="Kuriboh von der Wunschliste entfernen"]')
    expect(removeButton.text()).toBe('')

    await removeButton.trigger('click')
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledWith('/api/wishlist/wish-1', { method: 'DELETE' })
  })

  it('shows the wishlist\'s own visibility badge and a link to change it on /profile', async () => {
    state.wishlist = { items: [], total: 0, page: 1, pageSize: 24 }
    state.profile = { ...state.profile, wishlistVisibility: 'public' }

    const component = await mountInApp(WishlistPage)

    expect(component.text()).toContain('Öffentlich')
    expect(component.text()).toContain('Sichtbarkeit ändern')
    const link = component.find('a[href="/profile#wishlist"]')
    expect(link.exists()).toBe(true)
  })

  it('shows the "Privat" badge when the wishlist is not public', async () => {
    state.wishlist = { items: [], total: 0, page: 1, pageSize: 24 }
    state.profile = { ...state.profile, wishlistVisibility: 'private' }

    const component = await mountInApp(WishlistPage)

    expect(component.text()).toContain('Privat')
  })

  it('disables the minus button once a row reaches quantity 1', async () => {
    state.wishlist = { items: [item({ quantity: 1 })], total: 1, page: 1, pageSize: 24 }

    const component = await mountInApp(WishlistPage)
    const minusButton = component.find('button[aria-label="Ein Exemplar von Kuriboh entfernen"]')

    expect(minusButton.exists()).toBe(true)
    expect(minusButton.attributes('disabled')).toBeDefined()
  })

  it('keeps the minus button enabled above quantity 1', async () => {
    state.wishlist = { items: [item({ quantity: 2 })], total: 1, page: 1, pageSize: 24 }

    const component = await mountInApp(WishlistPage)
    const minusButton = component.find('button[aria-label="Ein Exemplar von Kuriboh entfernen"]')

    expect(minusButton.attributes('disabled')).toBeUndefined()
  })
})

// The row stepper queues its writes (#148): the new value shows at once,
// nothing is disabled, and the PATCHes go out one after another.
describe('wishlist row quantity writes', () => {
  const plus = 'button[aria-label="Ein Exemplar von Kuriboh hinzufügen"]'
  const minus = 'button[aria-label="Ein Exemplar von Kuriboh entfernen"]'
  const input = 'input[aria-label="Anzahl von Kuriboh"]'

  function deferredPatches() {
    const settle: Array<{ resolve: (value: unknown) => void, reject: (error: unknown) => void }> = []
    const fetchMock = vi.fn((url: string, _options?: unknown) => (url.startsWith('/api/wishlist/')
      ? new Promise((resolve, reject) => {
          settle.push({ resolve, reject })
        })
      : Promise.resolve(null)))
    vi.stubGlobal('$fetch', fetchMock)
    const calls = () => fetchMock.mock.calls.filter(([url]) => url.startsWith('/api/wishlist/'))
    return { calls, settle }
  }

  it('queues quick "+" clicks and keeps the stepper enabled', async () => {
    state.wishlist = { items: [item({ quantity: 1 })], total: 1, page: 1, pageSize: 24 }
    const { calls, settle } = deferredPatches()

    const component = await mountInApp(WishlistPage)
    await component.find(plus).trigger('click')
    await component.find(plus).trigger('click')
    await flushPromises()

    expect(component.find<HTMLInputElement>(input).element.value).toBe('3')
    expect(component.find(plus).attributes('disabled')).toBeUndefined()
    expect(component.find(minus).attributes('disabled')).toBeUndefined()
    expect(calls()).toEqual([['/api/wishlist/wish-1', { method: 'PATCH', body: { quantity: 2 } }]])

    settle[0]!.resolve(item({ quantity: 2 }))
    await flushPromises()
    expect(calls()[1]).toEqual(['/api/wishlist/wish-1', { method: 'PATCH', body: { quantity: 3 } }])
    // The first answer is outdated by the queued write.
    expect(component.find<HTMLInputElement>(input).element.value).toBe('3')

    settle[1]!.resolve(item({ quantity: 3 }))
    await flushPromises()
    expect(component.find<HTMLInputElement>(input).element.value).toBe('3')
    expect(component.text()).not.toContain('Die Wunschliste konnte nicht aktualisiert werden.')
  })

  it('rolls back to the last confirmed quantity when the last write fails', async () => {
    state.wishlist = { items: [item({ quantity: 1 })], total: 1, page: 1, pageSize: 24 }
    const { settle } = deferredPatches()

    const component = await mountInApp(WishlistPage)
    await component.find(plus).trigger('click')
    await component.find(plus).trigger('click')
    await flushPromises()

    settle[0]!.resolve(item({ quantity: 2 }))
    await flushPromises()
    settle[1]!.reject(new Error('[PATCH] "/api/wishlist/wish-1": 500'))
    await flushPromises()

    expect(component.find<HTMLInputElement>(input).element.value).toBe('2')
    expect(component.text()).toContain('Die Wunschliste konnte nicht aktualisiert werden.')
  })

  it('shows the server quantity again when the only write fails', async () => {
    state.wishlist = { items: [item({ quantity: 2 })], total: 1, page: 1, pageSize: 24 }
    const { settle } = deferredPatches()

    const component = await mountInApp(WishlistPage)
    await component.find(minus).trigger('click')
    await flushPromises()
    expect(component.find<HTMLInputElement>(input).element.value).toBe('1')
    // At the minimum the "−" is disabled as always, the "+" is not.
    expect(component.find(minus).attributes('disabled')).toBeDefined()

    settle[0]!.reject(new Error('offline'))
    await flushPromises()
    expect(component.find<HTMLInputElement>(input).element.value).toBe('2')
    expect(component.text()).toContain('Die Wunschliste konnte nicht aktualisiert werden.')
  })
})

// The rows save on their own; the page header shows one quiet status (#199).
describe('wishlist save status', () => {
  const plus = 'button[aria-label="Ein Exemplar von Kuriboh hinzufügen"]'
  const remove = 'button[aria-label="Kuriboh von der Wunschliste entfernen"]'

  /** The page with one row, and the one write it sends, open until the test settles it. */
  async function mountWithOpenWrite() {
    state.wishlist = { items: [item({ quantity: 1 })], total: 1, page: 1, pageSize: 24 }
    let settle!: { resolve: (value: unknown) => void, reject: (error: unknown) => void }
    vi.stubGlobal('$fetch', vi.fn((url: string) => (url.startsWith('/api/wishlist/')
      ? new Promise((resolve, reject) => {
          settle = { resolve, reject }
        })
      : Promise.resolve(null))))
    useToast().clear()
    const component = await mountInApp(WishlistPage)
    const status = () => component.find('header [data-testid="save-status"]')
    expect(status().exists()).toBe(false)
    return { component, status, settle: () => settle }
  }

  it('says "Speichert…", then "Gespeichert", next to the card count, without a toast', async () => {
    const { component, status, settle } = await mountWithOpenWrite()

    await component.find(plus).trigger('click')
    await flushPromises()
    expect(status().text()).toBe('Speichert…')

    settle().resolve(item({ quantity: 2 }))
    await flushPromises()
    expect(status().text()).toBe('Gespeichert')
    expect(component.find('header p').text()).toContain('1 Karte')
    expect(useToast().toasts.value).toEqual([])
  })

  it('shows nothing after a failed write; the row says what went wrong', async () => {
    const { component, status, settle } = await mountWithOpenWrite()

    await component.find(plus).trigger('click')
    await flushPromises()
    settle().reject(new Error('offline'))
    await flushPromises()

    expect(status().exists()).toBe(false)
    expect(component.find('li').text()).toContain('Die Wunschliste konnte nicht aktualisiert werden.')
  })

  it('still says "Gespeichert" once a removed row is gone, and announces the new count instead of a toast', async () => {
    const { component, status, settle } = await mountWithOpenWrite()
    expect(component.find('header [aria-live="polite"]').text()).toBe('1 Karte')

    await component.find(remove).trigger('click')
    await flushPromises()
    expect(status().text()).toBe('Speichert…')

    settle().resolve(undefined)
    await flushPromises()
    expect(component.find(remove).exists()).toBe(false)
    expect(status().text()).toBe('Gespeichert')
    expect(component.find('header [aria-live="polite"]').text()).toBe('0 Karten')
    expect(useToast().toasts.value).toEqual([])
  })

  it('keeps the other rows mounted while a removal refreshes, so their open writes still land', async () => {
    state.wishlist = {
      items: [item({ quantity: 1 }), item({ id: 'wish-2', catalogCardId: 2, name: 'Mirror Force' })],
      total: 2,
      page: 1,
      pageSize: 24,
    }
    let settlePatch!: (value: unknown) => void
    let settleRefresh!: () => void
    state.wishlistRefresh = () => new Promise<void>((resolve) => {
      settleRefresh = resolve
    })
    vi.stubGlobal('$fetch', vi.fn((url: string, options?: { method?: string }) => (url === '/api/wishlist/wish-1' && options?.method === 'PATCH'
      ? new Promise((resolve) => {
          settlePatch = resolve
        })
      : Promise.resolve(null))))
    const component = await mountInApp(WishlistPage)
    const status = () => component.find('header [data-testid="save-status"]')

    await component.find(plus).trigger('click')
    await component.find('button[aria-label="Mirror Force von der Wunschliste entfernen"]').trigger('click')
    await flushPromises()
    // The refresh after the removal is still running: Kuriboh's row stays.
    expect(component.find(remove).exists()).toBe(true)
    expect(status().text()).toBe('Speichert…')

    settleRefresh()
    settlePatch(item({ quantity: 2 }))
    await flushPromises()
    expect(component.find<HTMLInputElement>('input[aria-label="Anzahl von Kuriboh"]').element.value).toBe('2')
    expect(status().text()).toBe('Gespeichert')
  })

  it('keeps an edit confirmed while a removal refresh runs, even if the refresh loads an older list', async () => {
    state.wishlist = {
      items: [item({ quantity: 1 }), item({ id: 'wish-2', catalogCardId: 2, name: 'Mirror Force' })],
      total: 2,
      page: 1,
      pageSize: 24,
    }
    // The refresh's list was read before Kuriboh's PATCH landed.
    state.wishlistAfterRefresh = { items: [item({ quantity: 1 })], total: 1, page: 1, pageSize: 24 }
    let settleRefresh!: () => void
    state.wishlistRefresh = () => new Promise<void>((resolve) => {
      settleRefresh = resolve
    })
    vi.stubGlobal('$fetch', vi.fn((url: string, options?: { method?: string }) => (url === '/api/wishlist/wish-1' && options?.method === 'PATCH'
      ? Promise.resolve(item({ quantity: 2 }))
      : Promise.resolve(null))))
    const component = await mountInApp(WishlistPage)
    const quantity = () => component.find<HTMLInputElement>('input[aria-label="Anzahl von Kuriboh"]').element.value

    await component.find('button[aria-label="Mirror Force von der Wunschliste entfernen"]').trigger('click')
    await flushPromises()
    await component.find(plus).trigger('click')
    await flushPromises()
    expect(quantity()).toBe('2')

    settleRefresh()
    await flushPromises()
    expect(component.findAll('li')).toHaveLength(1)
    expect(quantity()).toBe('2')
  })
})

describe('add to wishlist button', () => {
  // Presentational since #98: the catalog page owns the state and the
  // request (useWishlistToggle, see wishlist-toggle.test.ts).
  it('shows "Zur Wunschliste" or "Auf der Wunschliste" and emits toggle', async () => {
    const component = await mountSuspended(AddToWishlistButton, {
      props: { inWishlist: false },
    })

    expect(component.text()).toContain('Zur Wunschliste')
    await component.find('button').trigger('click')
    expect(component.emitted('toggle')).toEqual([[]])

    await component.setProps({ inWishlist: true })
    expect(component.text()).toContain('Auf der Wunschliste')
  })

  it('shows the loading state and an error', async () => {
    const component = await mountSuspended(AddToWishlistButton, {
      props: { inWishlist: false, loading: true, error: 'Wunschliste konnte nicht aktualisiert werden.' },
    })

    expect(component.find('button').attributes('aria-busy') ?? component.find('button').attributes('disabled')).toBeDefined()
    expect(component.find('p.text-error').text()).toBe('Wunschliste konnte nicht aktualisiert werden.')
  })
})

// "Zum Inventar" (#196): bought cards go from the wishlist into the
// inventory, and come off the wish.
describe('wishlist row to the inventory', () => {
  function stubFetch(failWishlist = false) {
    const fetchMock = vi.fn((url: string, _options?: unknown) => {
      if (failWishlist && url.startsWith('/api/wishlist/')) {
        return Promise.reject(new Error('offline'))
      }
      return Promise.resolve(null)
    })
    vi.stubGlobal('$fetch', fetchMock)
    const wishlistCalls = () => fetchMock.mock.calls.filter(([url]) => url.startsWith('/api/wishlist/'))
    return { fetchMock, wishlistCalls }
  }

  async function openFor(quantity: number) {
    state.wishlist = { items: [item({ quantity, name: 'Blue-Eyes White Dragon', nameDe: 'Blauäugiger w. Drache' })], total: 1, page: 1, pageSize: 24 }
    const component = await mountInApp(WishlistPage)
    const button = component.findAll('button').find(btn => btn.text() === 'Zum Inventar')
    expect(button).toBeTruthy()
    await button!.trigger('click')
    const modal = component.findComponent(InventoryAddToInventoryModal)
    return { component, modal }
  }

  it('opens the add dialog for the card, at the wished quantity, with the collections', async () => {
    stubFetch()
    const { modal } = await openFor(3)

    expect(modal.props('open')).toBe(true)
    expect(modal.props('card')).toEqual({ id: 1, name: 'Blue-Eyes White Dragon', nameDe: 'Blauäugiger w. Drache', type: 'Effect Monster' })
    expect(modal.props('presetQuantity')).toBe(3)
    expect(modal.props('wishedQuantity')).toBe(3)
    expect(modal.props('collections')).toEqual([expect.objectContaining({ id: 'col-1', name: 'Binder' })])
  })

  it('takes a met wish off the list', async () => {
    const { wishlistCalls } = stubFetch()
    const { modal } = await openFor(3)

    modal.vm.$emit('saved', { quantity: 3, settleWish: true })
    await flushPromises()

    expect(wishlistCalls()).toEqual([['/api/wishlist/wish-1', { method: 'DELETE' }]])
  })

  it('keeps the rest of a bigger wish', async () => {
    const { wishlistCalls } = stubFetch()
    const { modal } = await openFor(3)

    modal.vm.$emit('saved', { quantity: 1, settleWish: true })
    await flushPromises()

    expect(wishlistCalls()).toEqual([['/api/wishlist/wish-1', { method: 'PATCH', body: { quantity: 2 } }]])
  })

  it('leaves the wish alone when the box is unticked', async () => {
    const { wishlistCalls } = stubFetch()
    const { modal } = await openFor(3)

    modal.vm.$emit('saved', { quantity: 3, settleWish: false })
    await flushPromises()

    expect(wishlistCalls()).toEqual([])
  })

  it('starts at the quantity the row shows while its stepper write is still out, and settles the wish after it', async () => {
    // The stepper's PATCH answers only when the test says so; the page's own wishlist write at once.
    const calls: Array<[string, unknown]> = []
    let answerStepper!: (value: unknown) => void
    vi.stubGlobal('$fetch', vi.fn((url: string, options?: unknown) => {
      calls.push([url, options])
      return calls.length === 1
        ? new Promise((resolve) => {
            answerStepper = resolve
          })
        : Promise.resolve(null)
    }))
    state.wishlist = { items: [item({ quantity: 1 })], total: 1, page: 1, pageSize: 24 }
    const component = await mountInApp(WishlistPage)

    await component.find('button[aria-label="Ein Exemplar von Kuriboh hinzufügen"]').trigger('click')
    await component.findAll('button').find(btn => btn.text() === 'Zum Inventar')!.trigger('click')
    const modal = component.findComponent(InventoryAddToInventoryModal)
    expect(modal.props('presetQuantity')).toBe(2)
    expect(modal.props('wishedQuantity')).toBe(2)

    modal.vm.$emit('saved', { quantity: 1, settleWish: true })
    await flushPromises()
    // The settlement waits: the stepper's older answer must not land after it.
    expect(calls.filter(([url]) => url === '/api/wishlist/wish-1')).toHaveLength(1)

    answerStepper(item({ quantity: 2 }))
    await flushPromises()
    expect(calls).toContainEqual(['/api/wishlist/wish-1', { method: 'PATCH', body: { quantity: 1 } }])
    expect(calls.filter(([, options]) => (options as { method?: string } | undefined)?.method === 'DELETE')).toEqual([])
  })

  it('settles the waiting wish with its own quantity when the dialog opens for another card meanwhile', async () => {
    const calls: Array<[string, unknown]> = []
    let answerStepper!: (value: unknown) => void
    vi.stubGlobal('$fetch', vi.fn((url: string, options?: unknown) => {
      calls.push([url, options])
      return calls.length === 1
        ? new Promise((resolve) => {
            answerStepper = resolve
          })
        : Promise.resolve(null)
    }))
    state.wishlist = {
      items: [item({ quantity: 3 }), item({ id: 'wish-2', catalogCardId: 2, name: 'Mirror Force', quantity: 1 })],
      total: 2,
      page: 1,
      pageSize: 24,
    }
    const component = await mountInApp(WishlistPage)
    const toInventory = () => component.findAll('button').filter(btn => btn.text() === 'Zum Inventar')

    await component.find('button[aria-label="Ein Exemplar von Kuriboh hinzufügen"]').trigger('click')
    await toInventory()[0]!.trigger('click')
    const modal = component.findComponent(InventoryAddToInventoryModal)
    modal.vm.$emit('saved', { quantity: 1, settleWish: true })
    await flushPromises()
    // Kuriboh's settlement waits for its stepper; the dialog opens for Mirror Force.
    await toInventory()[1]!.trigger('click')
    expect(modal.props('wishedQuantity')).toBe(1)

    answerStepper(item({ quantity: 4 }))
    await flushPromises()
    expect(calls).toContainEqual(['/api/wishlist/wish-1', { method: 'PATCH', body: { quantity: 3 } }])
    expect(calls.filter(([, options]) => (options as { method?: string } | undefined)?.method === 'DELETE')).toEqual([])
  })

  it('says the cards are in when only the wishlist update fails', async () => {
    const { wishlistCalls } = stubFetch(true)
    const { modal } = await openFor(2)

    modal.vm.$emit('saved', { quantity: 2, settleWish: true })
    await flushPromises()

    expect(wishlistCalls()).toHaveLength(1)
    expect(useToast().toasts.value).toContainEqual(expect.objectContaining({
      title: 'Blauäugiger w. Drache ins Inventar übernommen (2 Exemplare)',
      description: 'Die Karten sind im Inventar, aber die Wunschliste konnte nicht angepasst werden.',
      color: 'warning',
    }))
  })

  it('says what became of the wish', async () => {
    stubFetch()
    const { modal } = await openFor(3)

    modal.vm.$emit('saved', { quantity: 1, settleWish: true })
    await flushPromises()

    expect(useToast().toasts.value).toContainEqual(expect.objectContaining({
      title: 'Blauäugiger w. Drache ins Inventar übernommen (1 Exemplar)',
      description: 'Noch 2 Exemplare auf der Wunschliste.',
      color: 'success',
    }))
  })
})

describe('AddToInventoryModal from the wishlist (#196)', () => {
  async function mountModal(props: { wishedQuantity?: number, presetQuantity?: number }) {
    const fetchMock = vi.fn(async (url: string) => url.endsWith('/printings') ? { items: [] } : { id: 'stack-1' })
    vi.stubGlobal('$fetch', fetchMock)
    const component = await mountSuspended(AddToInventoryModal, {
      props: { open: true, card: { id: 1, name: 'Kuriboh', type: 'Effect Monster' }, collections: [], ...props },
    })
    await flushPromises()
    return component
  }

  function checkbox() {
    return document.querySelector<HTMLButtonElement>('button[role="checkbox"]')
  }

  async function submit() {
    [...document.querySelectorAll('button')].find(entry => entry.textContent?.trim() === 'Hinzufügen')!.click()
    await flushPromises()
  }

  it('offers to take the copies off the wish, ticked, and says what stays', async () => {
    const component = await mountModal({ wishedQuantity: 3, presetQuantity: 3 })

    expect(checkbox()?.getAttribute('aria-checked')).toBe('true')
    expect(document.body.textContent).toContain('Von der Wunschliste abziehen')
    expect(document.body.textContent).toContain('Danach ist die Karte nicht mehr auf der Wunschliste.')

    component.findComponent({ name: 'CardQuantityStepper' }).vm.$emit('update:modelValue', 1)
    await flushPromises()
    expect(document.body.textContent).toContain('Danach bleiben 2 Exemplare auf der Wunschliste.')

    await submit()
    expect(component.emitted('saved')).toEqual([[{ quantity: 1, settleWish: true }]])
  })

  it('reports an unticked box and no longer says what becomes of the wish', async () => {
    const component = await mountModal({ wishedQuantity: 2, presetQuantity: 2 })

    checkbox()!.click()
    await flushPromises()
    expect(document.body.textContent).toContain('Von der Wunschliste abziehen')
    expect(document.body.textContent).not.toContain('Danach ist die Karte nicht mehr auf der Wunschliste.')
    await submit()
    expect(component.emitted('saved')).toEqual([[{ quantity: 2, settleWish: false }]])
  })

  it('has no wishlist box outside the wishlist', async () => {
    const component = await mountModal({})

    expect(checkbox()).toBeNull()
    expect(document.body.textContent).not.toContain('Von der Wunschliste abziehen')
    await submit()
    expect(component.emitted('saved')).toEqual([[{ quantity: 1, settleWish: false }]])
  })
})
