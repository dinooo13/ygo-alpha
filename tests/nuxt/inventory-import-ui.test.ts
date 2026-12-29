import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { enableAutoUnmount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import BackupMenu from '~/components/inventory/BackupMenu.vue'
import ImportModal from '~/components/inventory/ImportModal.vue'
import { readTextFile } from '~/utils/text-file'
import { INVENTORY_IMPORT_MAX_BYTES } from '~~/shared/inventory-file'
import type { InventoryImportPreview } from '~~/shared/inventory-file'
import { mountInApp } from './fixtures/app'
import { setTestLocale } from './fixtures/locale'

// Export and import of the inventory in the UI (#238, ADR 0048).

const toastAdd = vi.hoisted(() => vi.fn())
mockNuxtImport('useToast', () => () => ({ add: toastAdd }))

afterEach(async () => {
  vi.unstubAllGlobals()
  toastAdd.mockClear()
  document.body.innerHTML = ''
  await setTestLocale('de')
})
enableAutoUnmount(afterEach)

const none = { total: 0, items: [] }
const magician = { line: 2, name: 'Dark Magician', nameDe: 'Dunkler Magier', setCode: 'LOB-005', rarity: 'ur', artworkNumber: 2, productId: 7, collection: 'Box 1', quantity: 3 }

function planned(overrides: Partial<InventoryImportPreview> = {}): InventoryImportPreview {
  return {
    token: 'token-1', added: none, addedCopies: 0, different: none, same: 0, notInFile: 0,
    newCollections: [], problems: none, notices: none, ...overrides,
  }
}

type Answer = (body: Record<string, unknown>) => unknown

function stubFetch(answers: { preview: Answer, run?: Answer }) {
  const fetchMock = vi.fn(async (url: string, { body = {} }: { body?: Record<string, unknown> } = {}) =>
    url === '/api/inventory/import/preview' ? answers.preview(body) : answers.run!(body))
  vi.stubGlobal('$fetch', fetchMock)
  return fetchMock
}

const text = () => document.body.textContent ?? ''
const button = (label: string) => [...document.querySelectorAll('button')].find(element => element.textContent?.includes(label))

async function mountWithFile(file: File) {
  const wrapper = await mountInApp(ImportModal, { props: { open: false } })
  await wrapper.setProps({ open: true })
  await vi.waitFor(() => expect(document.querySelector('[data-testid="inventory-import-file"]')).not.toBeNull())
  const input = document.querySelector<HTMLInputElement>('[data-testid="inventory-import-file"]')!
  Object.defineProperty(input, 'files', { value: [file], configurable: true })
  input.dispatchEvent(new Event('change'))
  return wrapper
}

const csv = (content = 'the file') => new File([content], 'inventory.csv')

describe('ImportModal', () => {
  it('shows what will happen, then imports exactly that', async () => {
    const fetchMock = stubFetch({
      preview: () => planned({
        added: { total: 130, items: [magician] },
        addedCopies: 200,
        different: { total: 1, items: [{ ...magician, line: 5, ownedQuantity: 1, note: 'removed' }] },
        same: 1,
        notInFile: 2,
        newCollections: ['Box 1'],
        problems: { total: 1, items: [{ line: 7, code: 'card_unknown', value: '1', card: { name: 'Bar', nameDe: null } }] },
        notices: { total: 1, items: [{ line: 8, code: 'same_entry', value: '2', card: null }] },
      }),
      run: () => ({ added: 130, updated: 1 }),
    })
    const wrapper = await mountWithFile(csv())
    await vi.waitFor(() => expect(text()).toContain('Neu im Inventar'))

    expect(text()).toContain('130 Einträge mit 200 Kopien')
    expect(text()).toContain('Diese Sammlung wird angelegt: Box 1')
    expect(text()).toContain('Dunkler Magier')
    expect(text()).toContain('LOB-005 (UR) · Artwork 2 · Produkt-Nr. 7 · Box 1')
    expect(text()).toContain('… und 129 weitere')
    expect(text()).toContain('Anzahl 1 → 3 · Notiz wird entfernt')
    expect(text()).toContain('1 Eintrag ist schon genau so da.')
    expect(text()).toContain('2 Einträge in deinem Inventar stehen nicht in der Datei und bleiben.')
    expect(text()).toContain('Zeile 7: Bar: Die Karte 1 gibt es im Katalog nicht.')
    expect(text()).toContain('Zeile 8: Gleicher Eintrag wie in Zeile 2.')
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // Entries that differ only change when asked to.
    expect(button('130 Einträge importieren')).toBeDefined()
    document.querySelector<HTMLElement>('[role="checkbox"]')!.click()
    await vi.waitFor(() => expect(button('131 Einträge importieren')).toBeDefined())
    button('131 Einträge importieren')!.click()

    await vi.waitFor(() => expect(wrapper.findComponent(ImportModal).emitted('imported')).toHaveLength(1))
    expect(fetchMock).toHaveBeenLastCalledWith('/api/inventory/import', {
      method: 'POST', body: { text: 'the file', token: 'token-1', updateDifferent: true },
    })
    expect(toastAdd).toHaveBeenCalledWith(expect.objectContaining({ title: '131 Einträge importiert' }))
  })

  it('has nothing to import when everything is there already', async () => {
    stubFetch({ preview: () => planned({ same: 3 }) })
    await mountWithFile(csv())

    await vi.waitFor(() => expect(button('Nichts zu importieren')?.disabled).toBe(true))
    expect(text()).toContain('Die Datei enthält keine neuen Einträge.')
  })

  it('shows the changes again when the inventory has changed since', async () => {
    let checks = 0
    stubFetch({
      preview: () => planned({ token: `token-${++checks}`, added: { total: checks, items: [magician] } }),
      run: () => { throw Object.assign(new Error('409'), { data: { data: { code: 'import_outdated' } } }) },
    })
    await mountWithFile(csv())
    await vi.waitFor(() => expect(button('1 Eintrag importieren')).toBeDefined())
    button('1 Eintrag importieren')!.click()

    await vi.waitFor(() => expect(button('2 Einträge importieren')).toBeDefined())
    expect(document.querySelector('[role="alert"]')!.textContent).toContain('Es wurde nichts importiert.')
  })

  it('says why a file can\'t be used, in English too', async () => {
    await setTestLocale('en')
    stubFetch({
      preview: () => { throw Object.assign(new Error('400'), { data: { data: { code: 'import_columns_missing', params: { columns: 'quantity' } } } }) },
    })
    await mountWithFile(csv())
    await vi.waitFor(() => expect(text()).toContain('The file lacks columns: quantity.'))
    expect(document.querySelector('[data-testid="inventory-import-preview"]')).toBeNull()
  })

  it('drops the answer for a file when the dialog was closed meanwhile', async () => {
    let answer = (_: InventoryImportPreview) => {}
    const fetchMock = stubFetch({ preview: () => new Promise((resolve) => { answer = resolve }) })
    const wrapper = await mountWithFile(csv())
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled())
    await wrapper.setProps({ open: false })
    await wrapper.setProps({ open: true })
    answer(planned({ added: { total: 1, items: [magician] } }))
    await nextTick()
    await nextTick()

    expect(document.querySelector('[data-testid="inventory-import-preview"]')).toBeNull()
    expect(button('Datei wählen')?.disabled).toBe(false)
  })

  it('imports once, however often the form is sent', async () => {
    const fetchMock = stubFetch({ preview: () => planned({ added: { total: 1, items: [magician] } }), run: () => new Promise(() => {}) })
    await mountWithFile(csv())
    await vi.waitFor(() => expect(button('1 Eintrag importieren')).toBeDefined())
    const form = document.querySelector('form')!
    form.dispatchEvent(new Event('submit', { cancelable: true }))
    form.dispatchEvent(new Event('submit', { cancelable: true }))

    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/inventory/import')).toHaveLength(1)
  })

  it('doesn\'t send a file that is too large', async () => {
    const fetchMock = stubFetch({ preview: () => planned() })
    await mountWithFile(csv('x'.repeat(INVENTORY_IMPORT_MAX_BYTES + 1)))
    await vi.waitFor(() => expect(text()).toContain('Diese Datei ist zu groß.'))
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('BackupMenu', () => {
  it('has nothing to export from an empty inventory, but can import', async () => {
    const wrapper = await mountInApp(BackupMenu, { props: { empty: true } })
    const trigger = wrapper.find('button[aria-label="Weitere Aktionen"]')
    await trigger.trigger('pointerdown', { button: 0, pointerType: 'mouse' })
    await trigger.trigger('click')
    await nextTick()
    await vi.waitFor(() => expect(document.querySelectorAll('[role="menuitem"]')).toHaveLength(2))

    const [exportItem, importItem] = [...document.querySelectorAll('[role="menuitem"]')]
    expect(exportItem!.textContent).toContain('Ganzes Inventar exportieren')
    expect(exportItem!.hasAttribute('data-disabled')).toBe(true)
    expect(importItem!.hasAttribute('data-disabled')).toBe(false)
  })
})

describe('readTextFile', () => {
  it('reads UTF-8 and what Excel writes on Windows', async () => {
    expect(await readTextFile(new Blob(['Käse €']))).toBe('Käse €')
    expect(await readTextFile(new Blob([new Uint8Array([0x4B, 0xE4, 0x73, 0x65, 0x20, 0x80])]))).toBe('Käse €')
  })
})
