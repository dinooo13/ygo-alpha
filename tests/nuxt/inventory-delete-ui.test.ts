import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DOMWrapper, enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { defineComponent, ref } from 'vue'
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import ConfirmDialog from '~/components/layout/ConfirmDialog.vue'
import AddToInventoryModal from '~/components/inventory/AddToInventoryModal.vue'
import CatalogCardPicker from '~/components/inventory/CatalogCardPicker.vue'
import OwnedCardEditor from '~/components/inventory/OwnedCardEditor.vue'
import InventoryPage from '~/pages/inventory/index.vue'
import { mountInApp } from './fixtures/app'
import { setTestLocale } from './fixtures/locale'

// "Löschen" in the selection bar of the inventory's "Liste" (#217).

// Without a session the auth middleware would send `/inventory?card=` to /login.
vi.mock('~/utils/session', () => ({
  getAuthSession: vi.fn(() => Promise.resolve({ session: {}, user: { email: 'fabian@example.com', name: 'Fabian Meyer' } })),
}))

const toastAdd = vi.hoisted(() => vi.fn())
mockNuxtImport('useToast', () => () => ({ add: toastAdd }))

const inventory = vi.hoisted(() => ({ data: null as unknown as { value: unknown }, refresh: vi.fn() }))
// Only the list has rows; collections, facets, gallery and card picker are empty.
mockNuxtImport('useFetch', () => (url: string) => ({
  data: url === '/api/inventory' ? inventory.data : ref({ items: [], total: 0 }),
  pending: ref(false),
  refresh: url === '/api/inventory' ? inventory.refresh : vi.fn(),
}))

// `useConfirm()` only settles with `ConfirmDialog` mounted alongside.
const PageWithConfirmDialog = defineComponent({
  components: { InventoryPage, ConfirmDialog },
  template: '<div><InventoryPage /><ConfirmDialog /></div>',
})

function row(id: string, cardName: string, quantity: number, catalogCardId = 1) {
  return { id, catalogCardId, collectionId: null, quantity, note: null, cardName, cardType: 'Normal Monster', imageUrlSmall: null }
}

beforeEach(() => {
  inventory.data = ref({ total: 2, items: [row('row-1', 'Dark Magician', 3), row('row-2', 'Pot of Greed', 1, 2)] })
})

afterEach(() => {
  vi.unstubAllGlobals()
  toastAdd.mockClear()
  inventory.refresh.mockClear()
  document.body.innerHTML = ''
  return setTestLocale('de')
})

// Unmount before the cleanup above (hooks run in reverse).
enableAutoUnmount(afterEach)

// UModal teleports its content to <body>.
const body = () => new DOMWrapper(document.body)

async function mountSelecting(route?: string) {
  const page = await mountInApp(PageWithConfirmDialog, { route })
  const button = (label: string) => page.findAll('button').find(candidate => candidate.text() === label)!
  await button('Auswählen').trigger('click')
  const select = (name: string) => page.find(`[aria-label="${name} auswählen"]`).trigger('click')
  const answer = async (label: string) => {
    await body().findAll('[role="dialog"] button').findLast(candidate => candidate.text() === label)!.trigger('click')
    await flushPromises()
  }
  return { page, button, select, answer }
}

describe('deleting selected inventory rows', () => {
  it('asks with the number of entries and copies, deletes them in one request and ends the selection', async () => {
    const fetchMock = vi.fn(async () => ({ entries: 2, copies: 4 }))
    vi.stubGlobal('$fetch', fetchMock)
    const { page, button, select, answer } = await mountSelecting()
    expect(button('Löschen').attributes('disabled')).toBeDefined()

    await select('Dark Magician')
    await select('Pot of Greed')
    await button('Löschen').trigger('click')
    expect(body().text()).toContain('2 Einträge mit 4 Kopien löschen?')
    expect(fetchMock).not.toHaveBeenCalled()

    await answer('Bestätigen')
    expect(fetchMock.mock.calls).toEqual([
      ['/api/inventory/delete', { method: 'POST', body: { ownedCardIds: ['row-1', 'row-2'] } }],
    ])
    expect(toastAdd).toHaveBeenCalledWith(expect.objectContaining({ title: '2 Einträge mit 4 Kopien gelöscht', color: 'success' }))
    expect(inventory.refresh).toHaveBeenCalled()
    expect(page.text()).not.toContain('ausgewählt')
  })

  it('changes nothing when the question is canceled', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('$fetch', fetchMock)
    const { page, button, select, answer } = await mountSelecting()

    await select('Pot of Greed')
    await button('Löschen').trigger('click')
    expect(body().text()).toContain('1 Eintrag mit 1 Kopie löschen?')
    await answer('Abbrechen')

    expect(fetchMock).not.toHaveBeenCalled()
    expect(page.text()).toContain('1 Eintrag ausgewählt')
  })

  it('keeps the selection and says why when deleting fails', async () => {
    vi.stubGlobal('$fetch', vi.fn(async () => {
      throw { data: { statusCode: 400, data: { code: 'too_many_entries_to_delete', params: { max: 200 } } } }
    }))
    const { page, button, select, answer } = await mountSelecting()

    await select('Pot of Greed')
    await button('Löschen').trigger('click')
    await answer('Bestätigen')

    expect(toastAdd).toHaveBeenCalledWith(expect.objectContaining({ title: 'Bitte höchstens 200 Einträge auf einmal löschen.', color: 'error' }))
    expect(page.text()).toContain('1 Eintrag ausgewählt')
    expect(button('Löschen').attributes('disabled')).toBeUndefined()
  })

  it('drops only the rows that are gone, so the rest can be deleted', async () => {
    vi.stubGlobal('$fetch', vi.fn(async () => {
      throw { data: { statusCode: 404, data: { code: 'owned_cards_not_found', params: { ids: ['row-1'] } } } }
    }))
    const { page, button, select, answer } = await mountSelecting()

    await select('Dark Magician')
    await select('Pot of Greed')
    await button('Löschen').trigger('click')
    await answer('Bestätigen')

    expect(page.text()).toContain('1 Eintrag ausgewählt')
    await button('Löschen').trigger('click')
    expect(body().text()).toContain('1 Eintrag mit 1 Kopie löschen?')
  })

  it('follows what the detail panel does to selected rows, also ones on another page', async () => {
    let stored = [row('row-1', 'Dark Magician', 40)]
    vi.stubGlobal('$fetch', vi.fn(async (url: string) => {
      if (url === '/api/inventory') return { items: stored, total: stored.length }
      throw new Error(`unexpected ${url}`)
    }))
    const { page, button, select, answer } = await mountSelecting('/inventory?card=1')
    await select('Dark Magician')
    await select('Pot of Greed')
    // An edited row jumps to the first page, so the shown one may not have it.
    inventory.data.value = { total: 2, items: [] }

    // The page behind the panel reloads once a burst of edits has settled.
    const panelWrote = async () => {
      inventory.refresh.mockClear()
      page.findComponent(OwnedCardEditor).props('afterWrite')!(1)
      await vi.waitFor(() => expect(inventory.refresh).toHaveBeenCalled())
      await flushPromises()
    }
    await panelWrote()
    await button('Löschen').trigger('click')
    expect(body().text()).toContain('2 Einträge mit 41 Kopien löschen?')
    await answer('Abbrechen')

    stored = []
    await panelWrote()
    expect(page.text()).toContain('1 Eintrag ausgewählt')
  })

  it('counts the copies "Karte hinzufügen" put on a selected row', async () => {
    vi.stubGlobal('$fetch', vi.fn(async (url: string) => {
      if (url === '/api/inventory') return { items: [row('row-1', 'Dark Magician', 5)], total: 1 }
      throw new Error(`unexpected ${url}`)
    }))
    const { page, button, select } = await mountSelecting()
    await select('Dark Magician')

    await button('Karte hinzufügen').trigger('click')
    await vi.waitFor(() => expect(page.findComponent(CatalogCardPicker).exists()).toBe(true))
    page.findComponent(CatalogCardPicker).vm.$emit('select', { id: 1, name: 'Dark Magician', type: 'Normal Monster' })
    await flushPromises()
    page.findComponent(AddToInventoryModal).vm.$emit('saved', { quantity: 2, settleWish: false })
    page.findComponent(AddToInventoryModal).vm.$emit('update:open', false)
    await vi.waitFor(() => expect(inventory.refresh).toHaveBeenCalled())
    await flushPromises()

    await button('Löschen').trigger('click')
    expect(body().text()).toContain('1 Eintrag mit 5 Kopien löschen?')
  })

  it('reloads selected rows only from the open collection, so a row moved out of it is not deleted', async () => {
    const queries: unknown[] = []
    vi.stubGlobal('$fetch', vi.fn(async (url: string, options?: { query?: { collectionId?: string } }) => {
      if (url !== '/api/inventory') throw new Error(`unexpected ${url}`)
      queries.push(options?.query)
      return { items: options?.query?.collectionId ? [] : [row('row-1', 'Dark Magician', 3)], total: 0 }
    }))
    const { page, select } = await mountSelecting('/inventory?card=1&collectionId=__none__')
    await select('Dark Magician')
    await select('Pot of Greed')

    page.findComponent(OwnedCardEditor).props('afterWrite')!(1)
    await vi.waitFor(() => expect(queries).toContainEqual({ catalogCardId: 1, collectionId: '__none__', pageSize: 100 }))
    await flushPromises()
    expect(page.text()).toContain('1 Eintrag ausgewählt')
  })
})
