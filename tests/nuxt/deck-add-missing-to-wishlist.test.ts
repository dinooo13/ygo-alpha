// "Fehlende Karten auf die Wunschliste" (#178): the deck editor's dialog that
// puts the cards a deck is short of on the wishlist; what is already there
// keeps its note and only gets more copies, never fewer (#241).

import { afterEach, describe, expect, it, vi } from 'vitest'
import { DOMWrapper, enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import AddMissingToWishlistModal from '~/components/decks/DeckAddMissingToWishlistModal.vue'
import type { MissingCard } from '~/utils/deck-shortfall'
import { MAX_WISHLIST_QUANTITY } from '~~/shared/sharing'
import { setTestLocale } from './fixtures/locale'

const toastAdd = vi.hoisted(() => vi.fn())
mockNuxtImport('useToast', () => () => ({ add: toastAdd }))

const DARK_MAGICIAN = 46986414
const STARDUST = 44508094
const KURIBOH = 40640057

function card(catalogCardId: number, name: string, missing: number, wishlisted = false, nameDe: string | null = null): MissingCard {
  return { catalogCardId, name, nameDe, missing, wishlisted }
}

// Registered first, so it runs after the unmount: Vue can't remove a
// teleported dialog whose nodes are already gone.
afterEach(async () => {
  vi.unstubAllGlobals()
  toastAdd.mockClear()
  document.body.innerHTML = ''
  await setTestLocale('de')
})

enableAutoUnmount(afterEach)

function body() {
  return new DOMWrapper(document.body)
}

function button(label: string) {
  return body().findAll('[role="dialog"] button').find(entry => entry.text() === label)
}

function rows() {
  return body().findAll('[data-testid="missing-cards"] li')
}

function stubFetch(answer: () => Promise<unknown>) {
  const fetchMock = vi.fn(answer)
  vi.stubGlobal('$fetch', fetchMock)
  return fetchMock
}

async function mountModal(cards: MissingCard[], props: { wishedQuantities?: Record<number, number>, isWishlistPublic?: boolean } = {}) {
  const component = await mountSuspended(AddMissingToWishlistModal, {
    props: { open: true, cards, wishedQuantities: {}, deckName: 'Drachen', ...props },
  })
  await flushPromises()
  return component
}

describe('DeckAddMissingToWishlistModal', () => {
  it('lists every missing card with its count and what happens to the wished ones', async () => {
    await mountModal([
      card(DARK_MAGICIAN, 'Dark Magician', 2, false, 'Dunkler Magier'),
      card(STARDUST, 'Stardust Dragon', 1, true),
      card(KURIBOH, 'Kuriboh', 3, true),
    ], { wishedQuantities: { [STARDUST]: 4, [KURIBOH]: 1 } })

    expect(body().text()).toContain('Fehlende Karten auf die Wunschliste')
    expect(rows().map(row => row.text())).toEqual([
      'Dunkler Magier2 fehlen',
      'Stardust Dragonschon auf der Wunschliste1 fehlt',
      'KuribohWunschliste: 1 → 33 fehlen',
    ])
    expect(rows().map(row => row.attributes('data-wishlisted'))).toEqual([undefined, '', ''])
    expect(body().text()).toContain('behalten ihre Notiz')
    expect(body().text()).toContain('Neue Einträge bekommen die Notiz „Benötigt für Drachen“.')
    expect(body().text()).not.toContain('öffentlich')
    // 2 new copies and 2 more of Kuriboh.
    expect(button('4 Kopien auf die Wunschliste')).toBeTruthy()
  })

  it('sends the cards that change in one request, with the note, and links to the wishlist', async () => {
    const fetchMock = stubFetch(() => Promise.resolve({ added: [DARK_MAGICIAN], raised: [KURIBOH], copies: 100 }))
    const component = await mountModal([
      card(DARK_MAGICIAN, 'Dark Magician', 2),
      card(STARDUST, 'Stardust Dragon', 1, true),
      card(KURIBOH, 'Kuriboh', MAX_WISHLIST_QUANTITY + 1, true),
    ], { wishedQuantities: { [STARDUST]: 1, [KURIBOH]: 1 } })

    await button('100 Kopien auf die Wunschliste')!.trigger('click')
    await flushPromises()

    expect(fetchMock.mock.calls).toEqual([['/api/wishlist/missing', {
      method: 'POST',
      body: {
        cards: [{ catalogCardId: DARK_MAGICIAN, quantity: 2 }, { catalogCardId: KURIBOH, quantity: MAX_WISHLIST_QUANTITY }],
        note: 'Benötigt für Drachen',
      },
    }]])
    expect(toastAdd).toHaveBeenCalledWith(expect.objectContaining({
      title: '100 fehlende Kopien auf die Wunschliste gesetzt',
      color: 'success',
      actions: [expect.objectContaining({ label: 'Wunschliste öffnen' })],
    }))
    expect(component.emitted('added')).toEqual([[[DARK_MAGICIAN, KURIBOH]]])
    expect(component.emitted('update:open')).toEqual([[false]])
  })

  it('says that others see the note while the wishlist is public', async () => {
    await mountModal([card(DARK_MAGICIAN, 'Dark Magician', 1)], { isWishlistPublic: true })
    expect(body().find('[data-testid="missing-note"]').text()).toContain('Deine Wunschliste ist öffentlich, andere sehen die Notiz also auch.')
  })

  it('names no note when only existing entries change', async () => {
    await mountModal([card(KURIBOH, 'Kuriboh', 3, true)], { wishedQuantities: { [KURIBOH]: 1 } })
    expect(body().find('[data-testid="missing-note"]').exists()).toBe(false)
    expect(button('2 Kopien auf die Wunschliste')).toBeTruthy()
  })

  it('says so and offers no confirm when enough of every missing card is wished', async () => {
    const fetchMock = stubFetch(() => Promise.resolve(null))
    await mountModal([card(STARDUST, 'Stardust Dragon', 1, true)], { wishedQuantities: { [STARDUST]: 1 } })

    expect(body().text()).toContain('Alle fehlenden Karten sind schon auf der Wunschliste.')
    expect(button('Schließen')).toBeTruthy()
    expect(body().findAll('[role="dialog"] button').some(entry => entry.text().includes('auf die Wunschliste'))).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('shows the error, stays open and has the page read the wishlist again', async () => {
    stubFetch(() => Promise.reject(new Error('offline')))
    const component = await mountModal([card(DARK_MAGICIAN, 'Dark Magician', 2)])

    await button('2 Kopien auf die Wunschliste')!.trigger('click')
    await flushPromises()

    expect(body().find('[role="alert"]').text()).toBe('Die Wunschliste konnte nicht aktualisiert werden.')
    expect(toastAdd).not.toHaveBeenCalled()
    expect(component.emitted('added')).toEqual([[[]]])
    expect(component.emitted('update:open')).toBeUndefined()
  })

  it('counts what the server added, and says so when all of it was wished elsewhere', async () => {
    stubFetch(() => Promise.resolve({ added: [], raised: [], copies: 0 }))
    const component = await mountModal([card(DARK_MAGICIAN, 'Dark Magician', 2)])

    await button('2 Kopien auf die Wunschliste')!.trigger('click')
    await flushPromises()

    expect(toastAdd).toHaveBeenCalledWith(expect.objectContaining({ title: 'Alle fehlenden Karten sind schon auf der Wunschliste.' }))
    expect(component.emitted('update:open')).toEqual([[false]])
  })

  it('reads in English, the note too', async () => {
    await setTestLocale('en')
    const fetchMock = stubFetch(() => Promise.resolve({ added: [DARK_MAGICIAN], raised: [], copies: 1 }))
    await mountModal([card(DARK_MAGICIAN, 'Dark Magician', 1), card(STARDUST, 'Stardust Dragon', 2, true)], { wishedQuantities: { [STARDUST]: 2 } })

    expect(body().text()).toContain('Add missing cards to wishlist')
    expect(rows().map(row => row.text())).toEqual(['Dark Magician1 missing', 'Stardust Dragonalready on your wishlist2 missing'])
    expect(body().text()).toContain('New entries get the note “Needed for Drachen”.')
    expect(body().text()).not.toMatch(/Karte|Wunschliste|fehlt/)

    await button('Add 1 copy to wishlist')!.trigger('click')
    await flushPromises()
    expect(fetchMock.mock.calls).toEqual([['/api/wishlist/missing', expect.objectContaining({ body: expect.objectContaining({ note: 'Needed for Drachen' }) })]])
    expect(toastAdd).toHaveBeenCalledWith(expect.objectContaining({ title: 'Added 1 missing copy to your wishlist' }))
  })
})
