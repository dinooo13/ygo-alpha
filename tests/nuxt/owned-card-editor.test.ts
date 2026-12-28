import { afterEach, describe, expect, it, vi } from 'vitest'
import { DOMWrapper, enableAutoUnmount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick, type Component } from 'vue'
import { UDropdownMenu, USelect } from '#components'
import OwnedCardEditor from '~/components/inventory/OwnedCardEditor.vue'
import ConfirmDialog from '~/components/layout/ConfirmDialog.vue'
import type { CardProduct } from '~~/shared/card-price'
import { mountInApp } from './fixtures/app'
import { setTestLocale } from './fixtures/locale'

// The editor and the dialog its removal question opens in.
const EditorWithDialog = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs }) => () => [h(OwnedCardEditor, attrs as never), h(ConfirmDialog)],
})

// The inventory's detail panel editor (#135): the card's rows, edited in
// place, every write saved at once and one after another.

interface Row {
  id: string
  collectionId: string | null
  quantity: number
  note: string | null
  setCode?: string | null
  rarity?: string | null
  artworkId?: number | null
  artworkDropped?: boolean
  price?: { cents: number, from: boolean } | null
  productId?: number | null
  products?: CardProduct[]
}

// The card's set codes (`GET /api/catalog/cards/:id/printings`, ADR 0034).
const setCodes = [
  { setCode: 'LOB-005', setName: 'Legend of Blue Eyes White Dragon', rarities: ['ur'] },
  { setCode: 'SDY-006', setName: 'Starter Deck: Yugi', rarities: ['ur'] },
]
const LOB = { setCode: 'LOB-005', rarity: 'ur' }
const SDY = { setCode: 'SDY-006', rarity: 'ur' }
const UNKNOWN = { setCode: null, rarity: null }

interface Call {
  url: string
  method: string
  body?: Record<string, unknown>
}

const CARD_ID = 46986414
const collections = [
  { id: 'col-1', name: 'Box 1' },
  { id: 'col-2', name: 'Binder' },
  { id: 'col-3', name: 'Deckbox' },
]

/**
 * A tiny in-memory `/api/inventory`. `hold` makes writes wait until
 * `release()`, to see the queue at work; `fail` rejects the next write,
 * `failLoad` every load of the rows while it is set.
 */
function fakeServer(initial: Row[], artworks: number[] = [CARD_ID]) {
  let rows = initial.map(row => ({ ...row }))
  const calls: Call[] = []
  const held: Array<() => void> = []
  const state = { hold: false, fail: null as unknown, failLoad: false, mergeInto: null as string | null }

  const fetch = vi.fn(async (url: string, options: { method?: string, body?: Record<string, unknown>, query?: unknown } = {}) => {
    const method = options.method ?? 'GET'
    if (method === 'GET' && url.endsWith('/printings')) {
      return { items: setCodes, artworks: artworks.map(id => ({ id, imageUrlSmall: `https://img.example/${id}.jpg` })) }
    }
    if (method === 'GET') {
      if (state.failLoad) {
        throw new Error('offline')
      }
      return {
        items: rows.map(row => ({
          ...row,
          catalogCardId: CARD_ID,
          setCode: row.setCode ?? null,
          rarity: row.rarity ?? null,
          artworkId: row.artworkId ?? null,
        })),
        total: rows.length,
        priceDate: rows.some(row => row.price) ? '2026-12-28' : null,
      }
    }
    calls.push({ url, method, body: options.body })
    if (state.hold) {
      await new Promise<void>(resolve => held.push(resolve))
    }
    if (state.fail) {
      const error = state.fail
      state.fail = null
      throw error
    }
    const id = url.split('/').at(-1)!
    if (method === 'POST') {
      const created: Row = { id: `new-${rows.length}`, collectionId: (options.body!.collection_id as string | null), quantity: 1, note: null }
      rows.push(created)
      return created
    }
    if (method === 'DELETE') {
      rows = rows.filter(row => row.id !== id)
      return null
    }
    const row = rows.find(r => r.id === id)!
    if (state.mergeInto) {
      const target = rows.find(r => r.id === state.mergeInto)!
      target.quantity += row.quantity
      rows = rows.filter(r => r.id !== id)
      state.mergeInto = null
      return target
    }
    Object.assign(row, options.body)
    return row
  })

  return {
    fetch,
    calls,
    state,
    release: () => held.splice(0).forEach(resolve => resolve()),
    rows: () => rows,
  }
}

function body() {
  return new DOMWrapper(document.body)
}

async function mountEditor(initial: Row[], props: Record<string, unknown> = {}, artworks?: number[]) {
  const server = fakeServer(initial, artworks)
  vi.stubGlobal('$fetch', server.fetch)
  const afterWrite = vi.fn()
  const component: VueWrapper = await mountInApp(EditorWithDialog, {
    props: { catalogCardId: CARD_ID, cardLabel: 'Dunkler Magier', collections, afterWrite, ...props },
    attachTo: document.body,
  })
  await flushPromises()
  return { component, server, afterWrite }
}

// The generic Nuxt UI components need a plain `Component` for the lookup's types.
function collectionSelects(component: VueWrapper): VueWrapper[] {
  return component.findAllComponents(USelect as Component) as VueWrapper[]
}

function addMenu(component: VueWrapper): VueWrapper {
  return component.findComponent(UDropdownMenu as Component) as VueWrapper
}

function rowIds(component: VueWrapper) {
  return component.findAll('[data-row-id]').map(li => li.attributes('data-row-id'))
}

function button(label: string) {
  const found = body().find(`[aria-label="${label}"]`)
  expect(found.exists(), label).toBe(true)
  return found
}

function textButton(text: string) {
  const found = body().findAll('button').find(b => b.text() === text)
  expect(found, text).toBeTruthy()
  return found!
}

async function typeQuantity(label: string, value: string) {
  const input = body().find<HTMLInputElement>(`input[aria-label="${label}"]`)
  await input.setValue(value)
  await input.trigger('change')
}

const threeRows: Row[] = [
  { id: 'r-box', collectionId: 'col-1', quantity: 1, note: null },
  { id: 'r-binder', collectionId: 'col-2', quantity: 3, note: 'vorne' },
  { id: 'r-none', collectionId: null, quantity: 2, note: null },
]

afterEach(async () => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
  await setTestLocale('de')
})
enableAutoUnmount(afterEach)

describe('the price of a stack (ADR 0043)', () => {
  it('stands with its row, for one copy, with the source and the day of the prices', async () => {
    const { component } = await mountEditor([
      { id: 'r-exact', collectionId: 'col-1', quantity: 3, note: null, ...LOB, price: { cents: 1234, from: false } },
      { id: 'r-range', collectionId: 'col-2', quantity: 1, note: null, ...SDY, price: { cents: 859, from: true } },
      { id: 'r-none', collectionId: null, quantity: 1, note: null, ...UNKNOWN, price: null },
    ])
    const price = (id: string) => component.find(`[data-row-id="${id}"] [data-testid="stack-price"]`)
    expect(price('r-exact').text()).toMatch(/^Preis pro Karte:\s+12,34\s€$/)
    expect(price('r-range').text()).toMatch(/ab 8,59\s€$/)
    expect(price('r-none').exists()).toBe(false)
    expect(component.text()).toContain('Trendpreise von Cardmarket, 28.12.2026')
    expect(component.find('a[href="https://www.cardmarket.com/de/YuGiOh"]').exists()).toBe(true)
  })

  it('goes with the old printing until the new one is saved', async () => {
    const { component, server } = await mountEditor([
      { id: 'r-1', collectionId: 'col-1', quantity: 1, note: null, ...LOB, price: { cents: 1234, from: false } },
    ])
    server.state.hold = true
    component.findComponent({ name: 'InventoryPrintingSelect' }).vm.$emit('update:modelValue', SDY)
    await flushPromises()
    expect(component.find('[data-testid="stack-price"]').exists()).toBe(false)
    server.release()
    await flushPromises()
    expect(component.find('[data-testid="stack-price"]').exists()).toBe(true)
  })

  it('says nothing about prices where there are none', async () => {
    const { component } = await mountEditor([{ id: 'r-1', collectionId: 'col-1', quantity: 1, note: null, ...LOB }])
    expect(component.text()).not.toMatch(/€|Preis|Cardmarket/)
  })
})

describe('picking the Cardmarket product (ADR 0044)', () => {
  const products: CardProduct[] = [
    { id: 578089, cents: 14619, addedOn: '2021-10-13', anniversary: false },
    { id: 102241, cents: 21658, addedOn: '2007-01-01', anniversary: false },
    { id: 706688, cents: null, addedOn: '2023-04-14', anniversary: true },
  ]
  const range = { id: 'r-1', collectionId: null, quantity: 1, note: null, ...LOB, price: { cents: 14619, from: true }, productId: null, products }
  const picker = () => body().find('[data-testid="product-picker"]')
  const options = () => picker().findAll('li')
  const text = (value: string) => value.replace(/\s+/g, ' ').trim()

  async function openPicker(row: Partial<Row> = {}) {
    const mounted = await mountEditor([{ ...range, ...row }])
    const trigger = mounted.component.find('[data-product-select]')
    await trigger.trigger('click')
    await flushPromises()
    return { ...mounted, trigger }
  }

  it('shows the range as before, with nothing else until it is opened', async () => {
    const { component } = await mountEditor([range])
    expect(text(component.find('[data-testid="stack-price"]').text())).toBe('Preis pro Karte: ab 146,19 €')
    expect(component.find('[data-product-select]').attributes('aria-label')).toMatch(/^Cardmarket-Produkt wählen: Ohne Sammlung · LOB-005 \(UR\), ab 146,19\s€$/)
    expect(picker().exists()).toBe(false)
  })

  it('isn\'t offered for an exact price', async () => {
    const { component } = await mountEditor([{ ...range, price: { cents: 5, from: false }, products: [] }])
    expect(component.find('[data-product-select]').exists()).toBe(false)
  })

  it('lists what Cardmarket says about each product, and links to it', async () => {
    await openPicker()
    expect(options().map(option => text(option.text()))).toEqual([
      'Nicht festgelegtab 146,19 €',
      '146,19 €Seit 13.10.2021 bei Cardmarket · Produkt-Nr. 578089',
      '216,58 €Seit 2015 oder früher bei Cardmarket · Produkt-Nr. 102241',
      'Kein Preis25th Anniversary · Seit 14.04.2023 bei Cardmarket · Produkt-Nr. 706688',
    ])
    expect(options().map(option => option.find('button').attributes('aria-pressed'))).toEqual(['true', 'false', 'false', 'false'])
    expect(options()[1]!.find('a').attributes()).toMatchObject({
      'href': 'https://www.cardmarket.com/de/YuGiOh/Products?idProduct=578089',
      'target': '_blank',
      'rel': 'noopener noreferrer',
      'aria-label': 'Produkt-Nr. 578089 auf Cardmarket ansehen, öffnet in neuem Tab',
    })
    // One copy: nothing to say about how many.
    expect(picker().find('input').exists()).toBe(false)
  })

  it('leaves the day out where all have the same, and links the English page in English', async () => {
    await setTestLocale('en')
    await openPicker({ products: products.map(product => ({ ...product, addedOn: '2018-03-05', anniversary: false })) })
    expect(text(options()[1]!.text())).toBe('€146.19Product no. 578089')
    expect(options()[1]!.find('a').attributes('href')).toBe('https://www.cardmarket.com/en/YuGiOh/Products?idProduct=578089')
  })

  it('saves a pick, with its price at once, and closes', async () => {
    const { component, server } = await openPicker()
    server.state.hold = true
    await options()[2]!.find('button').trigger('click')
    await flushPromises()
    expect(server.calls).toEqual([{ url: '/api/inventory/r-1', method: 'PATCH', body: { productId: 102241 } }])
    expect(text(component.find('[data-testid="stack-price"]').text())).toBe('Preis pro Karte: 216,58 €')
    server.release()
    await flushPromises()
    expect(picker().exists()).toBe(false)
  })

  it('takes a pick back to the range', async () => {
    const { component, server } = await openPicker({ productId: 102241, price: { cents: 21658, from: false } })
    server.state.hold = true
    await options()[0]!.find('button').trigger('click')
    await flushPromises()
    expect(server.calls).toMatchObject([{ body: { productId: null } }])
    expect(text(component.find('[data-testid="stack-price"]').text())).toBe('Preis pro Karte: ab 146,19 €')
    server.release()
    await flushPromises()
  })

  it('saves nothing for the option that is picked already', async () => {
    const { server } = await openPicker()
    await options()[0]!.find('button').trigger('click')
    await flushPromises()
    expect(server.calls).toEqual([])
  })

  it('can be for some of several copies', async () => {
    const { server } = await openPicker({ quantity: 3 })
    expect(text(picker().text())).toContain('Gilt für von 3 Kopien')
    await picker().find('button[aria-label="Für eine Kopie weniger"]').trigger('click')
    await options()[1]!.find('button').trigger('click')
    await flushPromises()
    expect(server.calls).toMatchObject([{ body: { productId: 578089, copies: 2 } }])
  })

  it.each([['saved', null], ['refused', new Error('offline')]])('for some copies locks the quantities until the pick is %s: a number would count the leaving ones', async (_, fail) => {
    const { component, server } = await openPicker({ quantity: 3 })
    const plus = () => component.find('[data-row-id] button[aria-label^="Eine Kopie mehr"]')
    server.state.hold = true
    await plus().trigger('click')
    await picker().find('button[aria-label="Für eine Kopie weniger"]').trigger('click')
    await options()[1]!.find('button').trigger('click')
    await flushPromises()
    // The "+" from before is saved first; the pick still waits.
    server.release()
    await flushPromises()
    expect(plus().attributes('disabled')).toBeDefined()
    await plus().trigger('click')
    expect(component.text()).toContain('×4 ges.')
    server.state.fail = fail
    server.release()
    await flushPromises()
    expect(plus().attributes('disabled')).toBeUndefined()
    expect(server.calls.map(call => call.body)).toEqual([{ quantity: 4 }, { productId: 578089, copies: 2 }])
  })

  it('for some copies locks the quantity of the row they join as well', async () => {
    const { component, server } = await mountEditor([
      { ...range, quantity: 3 },
      { ...range, id: 'r-2', productId: 102241, price: { cents: 21658, from: false } },
    ])
    const plus = () => component.findAll('[data-row-id] button[aria-label^="Eine Kopie mehr"]').map(found => 'disabled' in found.attributes())
    await component.find('[data-product-select]').trigger('click')
    await flushPromises()
    server.state.hold = true
    await picker().find('button[aria-label="Für eine Kopie weniger"]').trigger('click')
    await options()[2]!.find('button').trigger('click')
    await flushPromises()
    expect(plus()).toEqual([true, true])
    server.release()
    await flushPromises()
    expect(plus()).toEqual([false, false])
  })

  it('says why a pick gives no price', async () => {
    const gone = await openPicker({ productId: 4711 })
    expect(picker().find('[data-testid="product-note"]').text()).toContain('Dein Produkt (Nr. 4711) passt laut Preisliste gerade nicht')
    gone.component.unmount()
    await openPicker({ productId: 706688 })
    expect(picker().find('[data-testid="product-note"]').text()).toContain('Dein Produkt (Nr. 706688) hat gerade keinen Preis')
  })

  it('with one other product left, taking it back shows its exact price', async () => {
    const { component, server } = await openPicker({ productId: 4711, products: products.slice(0, 1) })
    expect(picker().text()).not.toContain('Hier passen mehrere Produkte')
    expect(text(options()[0]!.text())).toBe('Nicht festgelegt146,19 €')
    server.state.hold = true
    await options()[0]!.find('button').trigger('click')
    await flushPromises()
    expect(text(component.find('[data-testid="stack-price"]').text())).toBe('Preis pro Karte: 146,19 €')
    server.release()
    await flushPromises()
  })

  it('can be taken back even when nothing fits any more', async () => {
    const { server, trigger } = await openPicker({ productId: 4711, price: null, products: [] })
    expect(text(trigger.text())).toBe('Kein Preis')
    await options()[0]!.find('button').trigger('click')
    await flushPromises()
    expect(server.calls).toMatchObject([{ body: { productId: null } }])
  })
})

describe('InventoryOwnedCardEditor', () => {
  it('loads the card\'s rows and sorts them: no collection first, then by name', async () => {
    const { component, server } = await mountEditor(threeRows)

    expect(server.fetch).toHaveBeenCalledWith('/api/inventory', { query: { catalogCardId: CARD_ID, pageSize: 100 } })
    expect(rowIds(component)).toEqual(['r-none', 'r-binder', 'r-box'])
    expect(component.text()).toContain('Im Inventar')
    expect(component.text()).toContain('×6 ges.')
    expect(component.text()).toContain('Notiz: vorne')
    expect(component.find<HTMLInputElement>('input[aria-label="Anzahl in Binder"]').element.value).toBe('3')
    expect(component.find('[aria-label="Sammlung ändern (jetzt: Ohne Sammlung)"]').exists()).toBe(true)
    expect(component.find('[data-focused]').exists()).toBe(false)
  })

  it('tells the overlay which printings and artworks the rows have, once each, and which row it was opened from (ADR 0038)', async () => {
    const { component } = await mountEditor([
      { id: 'r-none', collectionId: null, quantity: 1, note: null, ...LOB },
      { id: 'r-box', collectionId: 'col-1', quantity: 1, note: null, ...LOB },
      { id: 'r-binder', collectionId: 'col-2', quantity: 1, note: null, ...SDY },
      { id: 'r-deckbox', collectionId: 'col-3', quantity: 1, note: null, ...UNKNOWN },
      { id: 'r-alt', collectionId: 'col-3', quantity: 1, note: null, ...UNKNOWN, artworkId: 2 },
    ], { focusRowId: 'r-box' })
    const emitted = component.findComponent(OwnedCardEditor).emitted('printings')!
    // Null while the rows load: the overlay doesn't know yet what to draw.
    expect(emitted[0]).toEqual([null])
    const printings = () => emitted.at(-1)![0]

    const others = [
      { ...SDY, artworkId: null, rowIds: ['r-binder'], focused: false },
      { ...UNKNOWN, artworkId: null, rowIds: ['r-deckbox'], focused: false },
      { ...UNKNOWN, artworkId: 2, rowIds: ['r-alt'], focused: false },
    ]
    const lob = { ...LOB, artworkId: null, rowIds: ['r-none', 'r-box'] }
    expect(printings()).toEqual([{ ...lob, focused: true }, ...others])

    await component.setProps({ focusRowId: null })
    expect(printings()).toEqual([{ ...lob, focused: false }, ...others])
  })

  it('+ saves the new quantity at once, and a quick "+ +" sends 3, then 4, one after another', async () => {
    const { server, afterWrite } = await mountEditor([{ id: 'r-none', collectionId: null, quantity: 2, note: null }])
    server.state.hold = true

    await button('Eine Kopie mehr in Ohne Sammlung').trigger('click')
    await button('Eine Kopie mehr in Ohne Sammlung').trigger('click')
    await flushPromises()

    // Optimistic: the field shows 4 already; only the first write is out.
    expect(body().find<HTMLInputElement>('input[aria-label="Anzahl in Ohne Sammlung"]').element.value).toBe('4')
    expect(server.calls).toEqual([{ url: '/api/inventory/r-none', method: 'PATCH', body: { quantity: 3 } }])

    server.release()
    await flushPromises()
    expect(server.calls).toHaveLength(2)
    server.release()
    await flushPromises()

    expect(server.calls.map(call => call.body)).toEqual([{ quantity: 3 }, { quantity: 4 }])
    expect(server.rows()[0]!.quantity).toBe(4)
    expect(afterWrite).toHaveBeenCalledTimes(2)
    expect(body().text()).toContain('Ohne Sammlung: 4 Kopien')
  })

  it('saves a typed quantity', async () => {
    const { server } = await mountEditor(threeRows)

    await typeQuantity('Anzahl in Box 1', '5')
    await flushPromises()

    expect(server.calls).toEqual([{ url: '/api/inventory/r-box', method: 'PATCH', body: { quantity: 5 } }])
  })

  it('asks before removing a row: typing 0 and Bestätigen deletes it', async () => {
    const { component, server, afterWrite } = await mountEditor(threeRows)

    await typeQuantity('Anzahl in Box 1', '0')
    await vi.waitFor(() => {
      expect(body().text()).toContain('Dunkler Magier aus „Box 1“ entfernen?')
    })
    await textButton('Bestätigen').trigger('click')
    await flushPromises()

    expect(server.calls).toEqual([{ url: '/api/inventory/r-box', method: 'DELETE', body: undefined }])
    expect(rowIds(component)).toEqual(['r-none', 'r-binder'])
    expect(afterWrite).toHaveBeenCalledTimes(1)
  })

  it('− at 1 asks too, and Abbrechen keeps the row without a request', async () => {
    const { component, server } = await mountEditor(threeRows)

    await button('Eine Kopie weniger in Box 1').trigger('click')
    await vi.waitFor(() => {
      expect(body().text()).toContain('Aus Sammlung entfernen')
    })
    await textButton('Abbrechen').trigger('click')
    await flushPromises()

    expect(server.calls).toEqual([])
    expect(rowIds(component)).toEqual(['r-none', 'r-binder', 'r-box'])
    expect(component.find<HTMLInputElement>('input[aria-label="Anzahl in Box 1"]').element.value).toBe('1')
  })

  it('the remove button asks and deletes', async () => {
    const { server } = await mountEditor(threeRows)

    await button('Aus Binder entfernen').trigger('click')
    await vi.waitFor(() => {
      expect(body().text()).toContain('Dunkler Magier aus „Binder“ entfernen?')
    })
    await textButton('Bestätigen').trigger('click')
    await flushPromises()

    expect(server.calls).toEqual([{ url: '/api/inventory/r-binder', method: 'DELETE', body: undefined }])
  })

  it('moves a row to another collection, or to none', async () => {
    const { component, server } = await mountEditor(threeRows)
    const selects = collectionSelects(component)

    // Rows in display order: none, Binder, Box 1.
    selects[2]!.vm.$emit('update:modelValue', 'col-3')
    await flushPromises()
    selects[1]!.vm.$emit('update:modelValue', '__no_collection__')
    await flushPromises()

    expect(server.calls).toEqual([
      { url: '/api/inventory/r-box', method: 'PATCH', body: { collectionId: 'col-3' } },
      { url: '/api/inventory/r-binder', method: 'PATCH', body: { collectionId: null } },
    ])
  })

  it('reloads the rows and says so when a move merges into another row', async () => {
    const { component, server } = await mountEditor(threeRows)
    server.state.mergeInto = 'r-none'

    collectionSelects(component)[2]!.vm.$emit('update:modelValue', '__no_collection__')
    await flushPromises()

    expect(rowIds(component)).toEqual(['r-none', 'r-binder'])
    expect(component.find<HTMLInputElement>('input[aria-label="Anzahl in Ohne Sammlung"]').element.value).toBe('3')
    await vi.waitFor(() => {
      expect(body().text()).toContain('Mit den Kopien in „Ohne Sammlung“ zusammengelegt.')
    })
  })

  it('offers only the collections the card isn\'t in yet, and adds one copy', async () => {
    const { component, server } = await mountEditor([{ id: 'r-box', collectionId: 'col-1', quantity: 1, note: null }])

    const items = (addMenu(component).props() as { items: unknown }).items as Array<{ label: string, onSelect: () => void }>
    expect(items.map(item => item.label)).toEqual(['Ohne Sammlung', 'Binder', 'Deckbox'])

    items[2]!.onSelect()
    await flushPromises()

    expect(server.calls).toEqual([{ url: '/api/inventory', method: 'POST', body: { catalog_card_id: CARD_ID, collection_id: 'col-3', quantity: 1 } }])
    expect(rowIds(component)).toEqual(['r-box', 'new-1'])
  })

  it('hides "Zu Sammlung hinzufügen" when the card is in every collection', async () => {
    const { component } = await mountEditor([
      { id: 'a', collectionId: null, quantity: 1, note: null },
      { id: 'b', collectionId: 'col-1', quantity: 1, note: null },
      { id: 'c', collectionId: 'col-2', quantity: 1, note: null },
      { id: 'd', collectionId: 'col-3', quantity: 1, note: null },
    ])

    expect(addMenu(component).exists()).toBe(false)
  })

  it('says so when nothing is left, and keeps the add menu', async () => {
    const { component } = await mountEditor([])

    expect(component.text()).toContain('Diese Karte ist nicht mehr in deinem Inventar.')
    expect(addMenu(component).exists()).toBe(true)
  })

  it('edits a note with an explicit save; an empty one is sent as null; Abbrechen sends nothing', async () => {
    const { component, server } = await mountEditor(threeRows)
    const binder = () => component.find('[data-row-id="r-binder"]')

    await binder().findAll('button').find(b => b.text() === 'Notiz bearbeiten')!.trigger('click')
    await binder().find('textarea[aria-label="Notiz für Binder"]').setValue('  hinten  ')
    await binder().find('form').trigger('submit')
    await flushPromises()
    expect(binder().text()).toContain('Notiz: hinten')

    await binder().findAll('button').find(b => b.text() === 'Notiz bearbeiten')!.trigger('click')
    await binder().find('textarea').setValue('   ')
    await binder().find('form').trigger('submit')
    await flushPromises()

    const box = () => component.find('[data-row-id="r-box"]')
    await box().findAll('button').find(b => b.text() === 'Notiz hinzufügen')!.trigger('click')
    await box().find('textarea').setValue('egal')
    await box().findAll('button').find(b => b.text() === 'Abbrechen')!.trigger('click')
    await flushPromises()

    expect(server.calls).toEqual([
      { url: '/api/inventory/r-binder', method: 'PATCH', body: { note: 'hinten' } },
      { url: '/api/inventory/r-binder', method: 'PATCH', body: { note: null } },
    ])
    expect(binder().text()).not.toContain('Notiz:')
    expect(box().find('textarea').exists()).toBe(false)
  })

  it('shows the translated error and reloads when a write fails', async () => {
    const { component, server } = await mountEditor(threeRows)
    server.state.fail = { data: { statusCode: 400, data: { code: 'quantity_too_large', params: { max: 999 } } } }
    const loads = () => server.fetch.mock.calls.filter(([url, options]) => !options?.method && url === '/api/inventory').length

    expect(loads()).toBe(1)
    await typeQuantity('Anzahl in Binder', '7')
    await flushPromises()

    expect(component.find('p[role="alert"]').text()).toBe('Die Anzahl darf höchstens 999 betragen.')
    expect(loads()).toBe(2)
    // Back to what the server has.
    expect(component.find<HTMLInputElement>('input[aria-label="Anzahl in Binder"]').element.value).toBe('3')
  })

  it('a retry after a failed reload doesn\'t take the overlay\'s printings away', async () => {
    const { component, server } = await mountEditor([{ id: 'r-box', collectionId: 'col-1', quantity: 1, note: null }])
    server.state.fail = new Error('offline')
    server.state.failLoad = true
    await typeQuantity('Anzahl in Box 1', '4')
    await flushPromises()

    server.state.failLoad = false
    await component.findAll('button').find(found => found.text() === 'Erneut versuchen')!.trigger('click')
    await flushPromises()
    expect(component.find<HTMLInputElement>('input[aria-label="Anzahl in Box 1"]').element.value).toBe('1')
    const emitted = component.findComponent(OwnedCardEditor).emitted('printings')!
    // Only before the first load.
    expect(emitted.map(([printings]) => printings === null)).toEqual([true, ...emitted.slice(1).map(() => false)])
    expect(emitted.length).toBeGreaterThan(1)
  })

  // The queue is the shared `useQueuedWrites` (#148): a failed write reloads
  // before the next one starts, doesn't block it, and skips `afterWrite`.
  it('runs the write queued behind a failed one after the reload', async () => {
    const { server, afterWrite } = await mountEditor(threeRows)
    server.state.hold = true
    server.state.fail = new Error('offline')
    const requests = () => server.fetch.mock.calls
      .filter(([url]) => !url.endsWith('/printings'))
      .map(([url, options]) => `${options?.method ?? 'GET'} ${url}`)

    await typeQuantity('Anzahl in Binder', '7')
    await typeQuantity('Anzahl in Box 1', '4')
    await flushPromises()
    expect(server.calls).toHaveLength(1)

    server.release()
    await flushPromises()
    // The failed PATCH, then the reload, then the queued PATCH.
    expect(requests().slice(1)).toEqual(['PATCH /api/inventory/r-binder', 'GET /api/inventory', 'PATCH /api/inventory/r-box'])
    expect(body().find('p[role="alert"]').text()).toBe('Die Änderung konnte nicht gespeichert werden.')

    server.release()
    await flushPromises()
    expect(server.rows().find(row => row.id === 'r-box')!.quantity).toBe(4)
    expect(server.rows().find(row => row.id === 'r-binder')!.quantity).toBe(3)
    expect(afterWrite).toHaveBeenCalledTimes(1)
  })

  it('highlights the row it was opened from', async () => {
    const { component } = await mountEditor(threeRows, { focusRowId: 'r-binder' })

    const focused = component.find('[data-focused]')
    expect(focused.attributes('data-row-id')).toBe('r-binder')
    // A bar in the gutter, no ring around a box (#197).
    expect(focused.classes()).not.toContain('ring-1')
    expect(component.findAll('[data-focused]')).toHaveLength(1)
  })

  describe('save status (#197)', () => {
    const status = () => body().find('[data-testid="save-status"]')

    it('says "Speichert…" while a write is out and "Gespeichert" once it is saved', async () => {
      const { server } = await mountEditor(threeRows)
      expect(status().exists()).toBe(false)
      server.state.hold = true

      await button('Eine Kopie mehr in Binder').trigger('click')
      await flushPromises()
      expect(status().text()).toBe('Speichert…')
      expect(status().attributes('data-state')).toBe('saving')

      server.release()
      await flushPromises()
      expect(status().text()).toBe('Gespeichert')
      expect(status().attributes('aria-hidden')).toBe('true')
    })

    it('shows the error, and no "Gespeichert", when a write fails', async () => {
      const { component, server } = await mountEditor(threeRows)
      server.state.fail = new Error('offline')

      await button('Eine Kopie mehr in Binder').trigger('click')
      await flushPromises()

      expect(component.find('p[role="alert"]').text()).toBe('Die Änderung konnte nicht gespeichert werden.')
      expect(status().exists()).toBe(false)
      expect(body().text()).not.toContain('Gespeichert')
    })

    it('leaves the announcement to the one existing live region', async () => {
      const { component } = await mountEditor(threeRows)

      await button('Eine Kopie mehr in Binder').trigger('click')
      await flushPromises()

      // The editor's own live region (UApp's toaster has another one).
      const editor = component.findComponent(OwnedCardEditor)
      expect(editor.findAll('[aria-live]')).toHaveLength(1)
      expect(editor.find('[aria-live]').text()).toBe('Binder: 4 Kopien')
    })
  })

  it('names the empty collection option "Ohne Sammlung" (#197)', async () => {
    const { component } = await mountEditor(threeRows)

    const firstItem = () => ((collectionSelects(component)[0]!.props() as { items: Array<{ label: string }> }).items[0]!.label)
    expect(firstItem()).toBe('Ohne Sammlung')

    await setTestLocale('en')
    await nextTick()
    expect(firstItem()).toBe('No collection')
  })

  it('renders in English', async () => {
    await setTestLocale('en')
    const { component } = await mountEditor(threeRows)

    const text = component.text()
    expect(text).toContain('In your inventory')
    expect(text).toContain('Add to collection')
    expect(text).toContain('Edit note')
    expect(component.find('[aria-label="Quantity in No collection"]').exists()).toBe(true)
    expect(component.find('[aria-label="One more copy in Binder"]').exists()).toBe(true)
    expect(component.find('[aria-label="Remove from Box 1"]').exists()).toBe(true)
    expect(component.find('[aria-label="Change collection (now: Binder)"]').exists()).toBe(true)
    expect(text).not.toMatch(/Sammlung|Notiz|Kopie/)
  })

  describe('printings (ADR 0034)', () => {
    // Found by name, the component loses its prop types; narrowed to what the tests use.
    interface PrintingSelectWrapper {
      props: (key: string) => unknown
      vm: { $emit: (event: string, ...args: unknown[]) => void }
    }

    function printingSelects(component: VueWrapper): PrintingSelectWrapper[] {
      return component.findAllComponents({ name: 'InventoryPrintingSelect' }) as unknown as PrintingSelectWrapper[]
    }

    it('shows each stack\'s printing, "unknown" ones first, and names it in the labels', async () => {
      const { component } = await mountEditor([
        { id: 'r-sdy', collectionId: 'col-1', quantity: 1, note: null, ...SDY },
        { id: 'r-unknown', collectionId: 'col-1', quantity: 2, note: null },
        { id: 'r-lob', collectionId: 'col-1', quantity: 1, note: null, ...LOB },
      ])

      expect(rowIds(component)).toEqual(['r-unknown', 'r-lob', 'r-sdy'])
      expect(printingSelects(component).map(select => select.props('modelValue'))).toEqual([UNKNOWN, LOB, SDY])
      expect(printingSelects(component)[0]!.props('setCodes')).toEqual(setCodes)
      // Two stacks in one collection stay apart in the controls' names.
      button('Anzahl in Box 1 · LOB-005 (UR)')
      button('Set-Code: Box 1 · SDY-006 (UR)')
      button('Seltenheit: Box 1')
    })

    it.each([
      ['de', 'Aus Box 1 · LOB-005 (UR) entfernen', 'Dunkler Magier · LOB-005 (UR) aus „Box 1“ entfernen?'],
      ['en', 'Remove from Box 1 · LOB-005 (UR)', 'Remove Dunkler Magier · LOB-005 (UR) from "Box 1"?'],
    ] as const)('asks with the printing next to the card and only the collection quoted (%s)', async (locale, label, question) => {
      await setTestLocale(locale)
      await mountEditor([{ id: 'r-lob', collectionId: 'col-1', quantity: 1, note: null, ...LOB }])

      await button(label).trigger('click')
      await vi.waitFor(() => {
        expect(body().text()).toContain(question)
      })
    })

    it('saves a picked printing at once and reports a merge into an existing stack', async () => {
      const { component, server, afterWrite } = await mountEditor([
        { id: 'r-unknown', collectionId: null, quantity: 2, note: null },
        { id: 'r-lob', collectionId: null, quantity: 1, note: null, ...LOB },
      ])

      await printingSelects(component)[0]!.vm.$emit('update:modelValue', SDY)
      await flushPromises()
      // Set code and rarity in one request.
      expect(server.calls).toEqual([{ url: '/api/inventory/r-unknown', method: 'PATCH', body: SDY }])
      expect(afterWrite).toHaveBeenCalledTimes(1)

      // Back to "unknown" … and then into the LOB-005 stack, which merges.
      server.state.mergeInto = 'r-lob'
      await printingSelects(component).find(select => (select.props('modelValue') as typeof SDY).setCode === 'SDY-006')!.vm.$emit('update:modelValue', LOB)
      await flushPromises()
      expect(server.calls.at(-1)).toEqual({ url: '/api/inventory/r-unknown', method: 'PATCH', body: LOB })
      expect(body().text()).toContain('Mit den Kopien in „Ohne Sammlung“ zusammengelegt.')
      expect(rowIds(component)).toEqual(['r-lob'])
    })
  })

  describe('artworks (ADR 0041)', () => {
    const ARTWORKS = [CARD_ID, 46986420, 46986421]
    const entry = (id: string, artworkId: number | null = null) => ({ id, collectionId: 'col-1', quantity: 1, note: null, artworkId })

    it('offers none for a card with one artwork', async () => {
      const { component } = await mountEditor([entry('r-1')])
      expect(component.find('[data-artwork-select]').exists()).toBe(false)
    })

    it('shows each entry\'s artwork, the standard one first, and names it in the labels', async () => {
      const { component } = await mountEditor([entry('r-alt', ARTWORKS[2]), entry('r-standard')], {}, ARTWORKS)

      expect(rowIds(component)).toEqual(['r-standard', 'r-alt'])
      expect(component.findAll('[data-artwork-select]').map(select => select.text())).toEqual(['Standard-Artwork', 'Artwork 3'])
      button('Artwork: Box 1, Standard-Artwork')
      button('Artwork: Box 1 · Artwork 3, Artwork 3')

      await button('Aus Box 1 · Artwork 3 entfernen').trigger('click')
      await vi.waitFor(() => {
        expect(body().text()).toContain('Dunkler Magier · Artwork 3 aus „Box 1“ entfernen?')
      })
    })

    it('a dropped pick can go back to the standard one, also when that is the only one left', async () => {
      const { component, server } = await mountEditor([entry('r-standard'), { ...entry('r-dropped'), artworkDropped: true }])
      expect(component.findAll('[data-artwork-select]')).toHaveLength(1)

      server.state.mergeInto = 'r-standard'
      await button('Artwork: Box 1, Standard-Artwork').trigger('click')
      await vi.waitFor(() => button('Standard-Artwork'))
      await button('Standard-Artwork').trigger('click')
      await flushPromises()
      expect(server.calls).toEqual([{ url: '/api/inventory/r-dropped', method: 'PATCH', body: { artworkId: null } }])
      expect(rowIds(component)).toEqual(['r-standard'])
      // The select is gone, the focus stays in the row.
      expect(document.activeElement?.matches('[data-collection-select]')).toBe(true)
    })

    it('picking the shown artwork closes the popover and saves nothing', async () => {
      const { server } = await mountEditor([entry('r-alt', ARTWORKS[1])], {}, ARTWORKS)
      await button('Artwork: Box 1 · Artwork 2, Artwork 2').trigger('click')
      await vi.waitFor(() => button('Artwork 2'))
      await button('Artwork 2').trigger('click')
      await vi.waitFor(() => expect(body().find('[data-testid="artwork-picker"]').exists()).toBe(false))
      expect(server.calls).toEqual([])
    })

    it('saves a picked one at once, and reports a merge into the entry that has it', async () => {
      const { component, server, afterWrite } = await mountEditor([entry('r-standard'), entry('r-alt', ARTWORKS[1])], {}, ARTWORKS)

      await button('Artwork: Box 1, Standard-Artwork').trigger('click')
      await vi.waitFor(() => button('Artwork 3'))
      await button('Artwork 3').trigger('click')
      await flushPromises()
      expect(server.calls).toEqual([{ url: '/api/inventory/r-standard', method: 'PATCH', body: { artworkId: ARTWORKS[2] } }])
      expect(afterWrite).toHaveBeenCalledTimes(1)

      server.state.mergeInto = 'r-alt'
      const select = component.findAllComponents({ name: 'InventoryArtworkSelect' }).at(-1)!
      select.vm.$emit('update:modelValue', ARTWORKS[1])
      await flushPromises()
      expect(server.calls.at(-1)).toMatchObject({ url: '/api/inventory/r-standard', body: { artworkId: ARTWORKS[1] } })
      expect(body().text()).toContain('Mit den Kopien in „Box 1“ zusammengelegt.')
      expect(rowIds(component)).toEqual(['r-alt'])
    })
  })
})
