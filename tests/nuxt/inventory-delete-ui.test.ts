import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DOMWrapper, enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { defineComponent, ref } from 'vue'
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import ConfirmDialog from '~/components/layout/ConfirmDialog.vue'
import InventoryPage from '~/pages/inventory/index.vue'
import { mountInApp } from './fixtures/app'
import { setTestLocale } from './fixtures/locale'

// "Löschen" in the selection bar of the inventory's "Liste" (#217).

const toastAdd = vi.hoisted(() => vi.fn())
mockNuxtImport('useToast', () => () => ({ add: toastAdd }))

const inventory = vi.hoisted(() => ({ data: null as unknown as { value: unknown }, refresh: vi.fn() }))
mockNuxtImport('useFetch', () => () => ({ data: inventory.data, pending: ref(false), refresh: inventory.refresh }))

// `useConfirm()` only settles with `ConfirmDialog` mounted alongside.
const PageWithConfirmDialog = defineComponent({
  components: { InventoryPage, ConfirmDialog },
  template: '<div><InventoryPage /><ConfirmDialog /></div>',
})

function row(id: string, cardName: string, quantity: number) {
  return { id, catalogCardId: 1, collectionId: null, quantity, note: null, cardName, cardType: 'Normal Monster', imageUrlSmall: null }
}

beforeEach(() => {
  inventory.data = ref({ total: 2, items: [row('row-1', 'Dark Magician', 3), row('row-2', 'Pot of Greed', 1)] })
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

async function mountSelecting() {
  const page = await mountInApp(PageWithConfirmDialog)
  const button = (label: string) => page.findAll('button').find(candidate => candidate.text() === label)!
  await button('Auswählen').trigger('click')
  const select = (name: string) => page.find(`[aria-label="${name} auswählen"]`).trigger('click')
  const answer = async (label: string) => {
    await body().findAll('[role="dialog"] button').find(candidate => candidate.text() === label)!.trigger('click')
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

  it('asks about the copies there are now when a selected row changed', async () => {
    const { button, select } = await mountSelecting()
    await select('Dark Magician')

    inventory.data.value = { total: 1, items: [row('row-1', 'Dark Magician', 5)] }
    await flushPromises()
    await button('Löschen').trigger('click')

    expect(body().text()).toContain('1 Eintrag mit 5 Kopien löschen?')
  })
})
