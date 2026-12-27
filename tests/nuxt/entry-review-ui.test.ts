import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import EntryReviewTable from '~/components/entry/EntryReviewTable.vue'
import QuickEntryPage from '~/pages/inventory/quick-entry.vue'
import {
  buildBulkEntries,
  chunkBulkEntries,
  createEntryRows,
  needsRarity,
  pickPrinting,
  summarizeEntryRows,
} from '~/utils/card-entry'
import type { EntryCandidate, EntryDefaults, EntryRow, EntrySuggestResult } from '~/utils/card-entry'
import { mountInApp } from './fixtures/app'
import { setTestLocale } from './fixtures/locale'

mockNuxtImport('useFetch', () => {
  return () => ({ data: ref({ items: [], allCount: 0 }), pending: ref(false), refresh: vi.fn() })
})

mockNuxtImport('useRoute', () => {
  return () => ({ path: '/inventory/quick-entry', query: {} })
})

mockNuxtImport('useToast', () => {
  return () => ({ add: vi.fn() })
})

afterEach(async () => {
  vi.unstubAllGlobals()
  await setTestLocale('de')
})

// mountSuspended never unmounts; a later locale switch would re-render every earlier mount (#104).
enableAutoUnmount(afterEach)

function candidate(overrides: Partial<EntryCandidate> & { name: string, cardId: number }): EntryCandidate {
  return {
    nameDe: null,
    type: 'Normal Monster',
    frameType: 'normal',
    imageSmall: null,
    score: 1,
    matchedBy: 'exact',
    ...overrides,
  }
}

function result(
  raw: string,
  candidates: EntryCandidate[],
  input: Partial<EntrySuggestResult['input']> = {},
): EntrySuggestResult {
  return {
    input: { raw, quantity: 1, query: raw, ...input },
    candidates,
  }
}

const exactResult = result('Dark Magician', [
  candidate({ cardId: 46986414, name: 'Dark Magician' }),
])

const setCodeResult = result('SDY-006', [
  candidate({
    cardId: 46986414,
    name: 'Dark Magician',
    matchedBy: 'set_code',
  }),
], { setCode: 'SDY-006', query: 'SDY-006' })

const fuzzyResult = result('Dark Magican', [
  candidate({ cardId: 46986414, name: 'Dark Magician', matchedBy: 'fuzzy', score: 0.88 }),
])

const uncertainResult = result('Magier', [
  candidate({ cardId: 46986414, name: 'Dark Magician', matchedBy: 'contains', score: 0.62 }),
  candidate({ cardId: 38033121, name: 'Dark Magician Girl', matchedBy: 'contains', score: 0.51 }),
])

const noMatchResult = result('Völlig unbekannt', [])

// "Pot of Greed (SDY-006)": the set code resolves to a different card than
// the name, so neither may be trusted.
const conflictResult = result('Pot of Greed (SDY-006)', [
  candidate({ cardId: 46986414, name: 'Dark Magician', matchedBy: 'set_code' }),
  candidate({ cardId: 55144522, name: 'Pot of Greed', matchedBy: 'exact' }),
], { setCode: 'SDY-006', query: 'Pot of Greed' })

async function mountTable(rows: EntryRow[]) {
  return mountInApp(EntryReviewTable, {
    props: {
      rows,
      collections: [{ id: 'col-1', name: 'Box 1' }],
    },
  })
}

function findButton(component: Awaited<ReturnType<typeof mountTable>>, label: string) {
  return component.findAll('button').find(button => button.text().includes(label))
}

describe('entry row preselection', () => {
  it('preselects certain and high-scoring matches only', () => {
    const [exact, fuzzy, uncertain, noMatch] = createEntryRows([
      exactResult,
      fuzzyResult,
      uncertainResult,
      noMatchResult,
    ])

    expect(exact!.selectedCardId).toBe(46986414)
    expect(fuzzy!.selectedCardId).toBe(46986414)
    expect(uncertain!.selectedCardId).toBeNull()
    expect(noMatch!.selectedCardId).toBeNull()
  })

  it('never preselects when the set code and the name disagree', () => {
    const [row] = createEntryRows([conflictResult])

    expect(row).toMatchObject({ selectedCardId: null, conflict: true })
    expect(summarizeEntryRows([row!])).toMatchObject({ unsicher: 1, sicher: 0 })
  })

  it('a parsed set code without a printing of the card preselects it, printing unknown', () => {
    const [row] = createEntryRows([setCodeResult])

    expect(row).toMatchObject({ selectedCardId: 46986414, setCode: 'SDY-006', collectionId: null, rarity: null })
    expect(needsRarity(row!)).toBe(false)
    expect(buildBulkEntries([row!], { collectionId: '__no_collection__' })[0]!.item)
      .toEqual({ catalogCardId: 46986414, collectionId: null, quantity: 1 })
  })

  it('preselects the only listed rarity of a set code and saves both (ADR 0034)', () => {
    const printing = { setCode: 'SDY-006', setName: 'Starter Deck: Yugi', rarities: ['ur'] }
    const [row] = createEntryRows([result('sdy-006', [{ ...setCodeResult.candidates[0]!, printing }], { setCode: 'sdy-006', query: 'sdy-006' })])

    expect(row).toMatchObject({ selectedCardId: 46986414, rarity: 'ur' })
    expect(needsRarity(row!)).toBe(false)
    // The set code as the catalog spells it.
    expect(buildBulkEntries([row!], { collectionId: '__no_collection__' })[0]!.item)
      .toEqual({ catalogCardId: 46986414, collectionId: null, setCode: 'SDY-006', rarity: 'ur', quantity: 1 })
  })

  it('asks for the rarity when the set code has several, and still saves without one', () => {
    const printing = { setCode: 'LC01-EN004', setName: 'Legendary Collection', rarities: ['ur', 'qcscr'] }
    const candidate = { ...setCodeResult.candidates[0]!, cardId: 89631139, name: 'Blue-Eyes White Dragon', printing }
    const [row] = createEntryRows([result('LC01-EN004', [candidate], { setCode: 'LC01-EN004', query: 'LC01-EN004' })])

    expect(row).toMatchObject({ selectedCardId: 89631139, rarity: null })
    expect(row!.printing).toEqual(printing)
    expect(needsRarity(row!)).toBe(true)
    // The rarity is optional: the row is resolved, its copies keep the set code.
    expect(summarizeEntryRows([row!])).toMatchObject({ sicher: 1 })
    expect(buildBulkEntries([row!], { collectionId: '__no_collection__' })[0]!.item)
      .toEqual({ catalogCardId: 89631139, collectionId: null, setCode: 'LC01-EN004', quantity: 1 })
    expect(needsRarity({ ...row!, rarity: 'qcscr' })).toBe(false)
  })

  it('lets every rarity be picked when the set code lists none', () => {
    const printing = { setCode: 'SDY-006', setName: 'Starter Deck: Yugi', rarities: [] }
    const [row] = createEntryRows([result('SDY-006', [{ ...setCodeResult.candidates[0]!, printing }], { setCode: 'SDY-006', query: 'SDY-006' })])

    expect(row).toMatchObject({ rarity: null })
    expect(needsRarity(row!)).toBe(false)
  })

  it('drops a rarity that only came with the old set code, and keeps a picked one (#208)', () => {
    const sdy = { setCode: 'SDY-006', setName: 'Starter Deck: Yugi', rarities: ['ur'] }
    const several = { setCode: 'LC01-EN004', setName: 'Legendary Collection', rarities: ['ur', 'qcscr'] }
    const codes = [sdy, several]
    const [row] = createEntryRows([result('SDY-006', [{ ...setCodeResult.candidates[0]!, printing: sdy }], { setCode: 'SDY-006', query: 'SDY-006' })])

    // The Ultra Rare was preselected for SDY-006: the new code asks again.
    const switched = { ...row!, ...pickPrinting(row!, { setCode: 'LC01-EN004', rarity: 'ur' }, codes) }
    expect(switched).toMatchObject({ printing: several, rarity: null })
    expect(needsRarity(switched)).toBe(true)

    const picked = { ...switched, ...pickPrinting(switched, { setCode: 'LC01-EN004', rarity: 'qcscr' }, codes) }
    expect(picked).toMatchObject({ printing: several, rarity: 'qcscr' })
    expect(pickPrinting(picked, { setCode: null, rarity: 'qcscr' }, codes)).toEqual({ printing: null, rarity: 'qcscr' })
    expect(pickPrinting(picked, { setCode: 'SDY-006', rarity: 'ur' }, codes)).toEqual({ printing: sdy, rarity: 'ur' })
  })

  it('gives every row a unique id', () => {
    const rows = createEntryRows([exactResult, exactResult, exactResult])

    expect(new Set(rows.map(row => row.id)).size).toBe(3)
  })

  it('carries the parsed quantity into the row', () => {
    const [row] = createEntryRows([result('3x Dark Magician', exactResult.candidates, { quantity: 3 })])

    expect(row!.quantity).toBe(3)
  })

  it('counts rows by status', () => {
    const rows = createEntryRows([exactResult, fuzzyResult, uncertainResult, noMatchResult])

    expect(summarizeEntryRows(rows)).toEqual({ total: 4, sicher: 2, unsicher: 1, ohneTreffer: 1 })
  })
})

describe('EntryReviewTable', () => {
  it('renders a summary and a status per row', async () => {
    const component = await mountTable(createEntryRows([exactResult, uncertainResult, noMatchResult]))
    const text = component.text()

    expect(text).toContain('3 gesamt')
    expect(text).toContain('1 sicher')
    expect(text).toContain('1 unsicher')
    expect(text).toContain('1 ohne Treffer')
    expect(text).toContain('Dark Magician')
    expect(text).toContain('Kein Treffer')
    expect(text).toContain('Standard-Sammlung')
    expect(text).toContain('Normales Monster')
    // No collector details since ADR 0017.
    expect(text).not.toMatch(/Drucksprache|Neuwertig|Unlimitiert|Printing/)
    expect(component.find('[aria-label="Sammlung für Dark Magician"]').exists()).toBe(true)
    expect(component.find('[aria-label="Standard-Sammlung"]').exists()).toBe(true)
  })

  it('formats the summary counts for the locale (#62)', async () => {
    const component = await mountInApp(EntryReviewTable, {
      props: { rows: createEntryRows(Array.from({ length: 1234 }, () => exactResult)), collections: [] },
      global: { stubs: { EntryReviewRow: true } },
    })

    expect(component.text()).toContain('1.234 gesamt')
    // 1234 (stubbed) rows would slow every later locale switch down.
    component.unmount()
  }, 20_000)

  it('explains a contradicting set code on the row', async () => {
    const component = await mountTable(createEntryRows([conflictResult]))

    expect(component.text()).toContain('Set-Code und Name zeigen auf verschiedene Karten')
    expect(findButton(component, 'Alle speichern')!.attributes('disabled')).toBeDefined()
  })

  it('blocks "Alle speichern" while a row is unresolved', async () => {
    const component = await mountTable(createEntryRows([exactResult, uncertainResult]))

    const saveAll = findButton(component, 'Alle speichern')
    expect(saveAll).toBeTruthy()
    expect(saveAll!.attributes('disabled')).toBeDefined()

    // The escape hatch for partially resolved batches is offered instead.
    const saveResolved = findButton(component, 'Nur aufgelöste speichern')
    expect(saveResolved).toBeTruthy()
    expect(saveResolved!.attributes('disabled')).toBeUndefined()
    expect(component.text()).toContain('Es gibt noch offene Zeilen')
  })

  it('enables "Alle speichern" once every row is resolved', async () => {
    const component = await mountTable(createEntryRows([exactResult, setCodeResult]))

    expect(findButton(component, 'Alle speichern')!.attributes('disabled')).toBeUndefined()
    expect(findButton(component, 'Nur aufgelöste speichern')).toBeUndefined()
  })

  it('applies the default collection to rows without their own collection', async () => {
    const rows = createEntryRows([exactResult, setCodeResult])
    rows[1]!.collectionId = 'col-1'

    const component = await mountTable(rows)
    const rowSelects = component.findAll('[aria-label^="Sammlung für"]')
    expect(rowSelects.map(select => select.text())).toEqual(['Standard', 'Box 1'])

    const vm = component.findComponent(EntryReviewTable).vm as unknown as { defaults: EntryDefaults }
    expect(buildBulkEntries(rows, vm.defaults).map(entry => entry.item.collectionId)).toEqual([null, 'col-1'])

    vm.defaults.collectionId = 'col-1'
    await nextTick()
    expect(buildBulkEntries(rows, vm.defaults).map(entry => entry.item.collectionId)).toEqual(['col-1', 'col-1'])

    // A row's own "no collection" survives a change of the default.
    rows[1]!.collectionId = '__no_collection__'
    expect(buildBulkEntries(rows, vm.defaults).map(entry => entry.item.collectionId)).toEqual(['col-1', null])
  })

  it('preselects the collection the user came from', async () => {
    const component = await mountInApp(EntryReviewTable, {
      props: {
        rows: createEntryRows([exactResult]),
        collections: [{ id: 'col-1', name: 'Box 1' }],
        presetCollectionId: 'col-1',
      },
    })

    const vm = component.findComponent(EntryReviewTable).vm as unknown as { defaults: { collectionId: string } }
    expect(vm.defaults.collectionId).toBe('col-1')
  })

  it('emits nothing and keeps rows untouched until the user saves', async () => {
    const component = await mountTable(createEntryRows([exactResult]))

    expect(component.findComponent(EntryReviewTable).emitted('saved')).toBeUndefined()
    expect(component.findComponent(EntryReviewTable).emitted('update:rows')).toBeUndefined()
  })

  it('sets a row\'s quantity with the stepper (#148)', async () => {
    const component = await mountTable(createEntryRows([exactResult]))
    const minus = () => component.find('button[aria-label="Eine Kopie weniger für Dark Magician"]')
    const input = () => component.find<HTMLInputElement>('input[aria-label="Anzahl für Dark Magician"]')

    expect(input().element.value).toBe('1')
    // A line always stands for at least one copy.
    expect(minus().attributes('disabled')).toBeDefined()

    await component.find('button[aria-label="Eine Kopie mehr für Dark Magician"]').trigger('click')
    const updates = component.findComponent(EntryReviewTable).emitted('update:rows') as Array<[EntryRow[]]>
    const updated = updates.at(-1)![0]
    expect(updated[0]!.quantity).toBe(2)

    await component.setProps({ rows: updated })
    expect(input().element.value).toBe('2')
    expect(minus().attributes('disabled')).toBeUndefined()
  })

  it('opens the card with the printing of the line (ADR 0038)', async () => {
    vi.stubGlobal('$fetch', vi.fn(async () => ({ items: [] })))
    const printing = { setCode: 'SDY-006', setName: 'Starter Deck: Yugi', rarities: ['ur'] }
    const [row] = createEntryRows([result('SDY-006', [{ ...setCodeResult.candidates[0]!, printing }], { setCode: 'SDY-006', query: 'SDY-006' })])
    const component = await mountTable([row!])

    await component.find('button[aria-haspopup="dialog"]').trigger('click')
    const overlay = component.findComponent({ name: 'CardDetailModal' })
    expect(overlay.props()).toMatchObject({
      open: true,
      ownedPrintings: [{ setCode: 'SDY-006', rarity: 'ur', focused: true }],
    })
  })

  it('asks for the rarity of a set code with several and saves the pick (ADR 0034)', async () => {
    const printing = { setCode: 'LC01-EN004', setName: 'Legendary Collection', rarities: ['ur', 'qcscr'] }
    const blueEyes = candidate({ cardId: 89631139, name: 'Blue-Eyes White Dragon', matchedBy: 'set_code', printing })
    const component = await mountTable(createEntryRows([result('LC01-EN004', [blueEyes], { setCode: 'LC01-EN004', query: 'LC01-EN004' })]))

    expect(component.text()).toContain('LC01-EN004 gibt es in 2 Seltenheiten. Bitte wähle deine aus.')
    const rarity = component.findComponent({ name: 'InventoryRaritySelect' })
    expect(rarity.props('suggested')).toEqual(['ur', 'qcscr'])
    const menu = rarity.findComponent({ name: 'USelectMenu' })
    expect(menu.props('modelValue')).toBeUndefined()
    expect((menu.props('items') as Array<Array<{ label: string }>>).map(group => group.map(item => item.label))).toEqual([
      ['Seltenheit unbekannt', 'Ultra Rare (UR)', 'Quarter Century Secret Rare (QCScR)'],
      ['Andere Seltenheit…'],
    ])

    await menu.vm.$emit('update:modelValue', 'qcscr')
    const updated = (component.findComponent(EntryReviewTable).emitted('update:rows') as Array<[EntryRow[]]>).at(-1)![0]
    expect(updated[0]).toMatchObject({ rarity: 'qcscr' })
    expect(buildBulkEntries(updated, { collectionId: '__no_collection__' })[0]!.item).toMatchObject({ setCode: 'LC01-EN004', rarity: 'qcscr' })

    await component.setProps({ rows: updated })
    expect(component.text()).not.toContain('Seltenheiten')
  })

  it('offers set code and rarity on a row found by name, loading the codes once the menu opens (#208)', async () => {
    const setCodes = [
      { setCode: 'LOB-005', setName: 'Legend of Blue Eyes White Dragon', rarities: ['ur'] },
      { setCode: 'SDY-006', setName: 'Starter Deck: Yugi', rarities: ['ur', 'c'] },
    ]
    const fetchMock = vi.fn(async (_url: string) => ({ items: setCodes }))
    vi.stubGlobal('$fetch', fetchMock)
    const printingCalls = () => fetchMock.mock.calls.map(([url]) => url).filter(url => url.endsWith('/printings'))
    const component = await mountTable(createEntryRows([exactResult, noMatchResult, uncertainResult]))

    // Only the row with a card selected has the pickers.
    expect(component.findAll('[data-testid="entry-printing"]')).toHaveLength(1)
    expect(printingCalls()).toEqual([])
    const select = component.findComponent({ name: 'InventoryPrintingSelect' })
    expect(select.props('modelValue')).toEqual({ setCode: null, rarity: null })

    const menu = select.findComponent({ name: 'USelectMenu' })
    await menu.vm.$emit('update:open', true)
    await flushPromises()
    expect(printingCalls()).toEqual(['/api/catalog/cards/46986414/printings'])
    expect((menu.props('items') as Array<{ label: string }>).map(item => item.label))
      .toEqual(['Set-Code unbekannt', 'LOB-005', 'SDY-006'])

    await menu.vm.$emit('update:modelValue', 'SDY-006')
    const updated = (component.findComponent(EntryReviewTable).emitted('update:rows') as Array<[EntryRow[]]>).at(-1)![0]
    expect(buildBulkEntries(updated, { collectionId: '__no_collection__' })[0]!.item).toMatchObject({ setCode: 'SDY-006' })
    await component.setProps({ rows: updated })
    expect(component.text()).toContain('SDY-006 gibt es in 2 Seltenheiten. Bitte wähle deine aus.')
  })

  it('tries again to load the set codes when the menu opens after a failed load (#208)', async () => {
    let online = false
    vi.stubGlobal('$fetch', vi.fn(async () => {
      if (!online) {
        throw new Error('offline')
      }
      return { items: [{ setCode: 'LOB-005', setName: 'Legend of Blue Eyes White Dragon', rarities: ['ur'] }] }
    }))
    const component = await mountTable(createEntryRows([exactResult]))
    const menu = component.findComponent({ name: 'InventoryPrintingSelect' }).findComponent({ name: 'USelectMenu' })

    await menu.vm.$emit('update:open', true)
    await flushPromises()
    expect(menu.props('items')).toHaveLength(1)

    online = true
    await menu.vm.$emit('update:open', false)
    await menu.vm.$emit('update:open', true)
    await flushPromises()
    expect(menu.props('items')).toHaveLength(2)
  })

  it('keeps the line\'s set code for a suggested card picked in the catalog, and offers the codes of any other (#208)', async () => {
    const printing = { setCode: 'SDY-006', setName: 'Starter Deck: Yugi', rarities: ['ur'] }
    const [bySetCode, byName] = conflictResult.candidates
    const component = await mountTable(createEntryRows([{ ...conflictResult, candidates: [{ ...bySetCode!, printing }, byName!] }]))
    expect(component.find('[data-testid="entry-printing"]').exists()).toBe(false)

    await findButton(component, 'Katalog')!.trigger('click')
    const pick = async (card: { id: number, name: string }) => {
      component.findComponent({ name: 'InventoryCatalogCardPicker' }).vm
        .$emit('select', { ...card, nameDe: null, type: 'Normal Monster', imageUrlSmall: null })
      await nextTick()
      return (component.findComponent(EntryReviewTable).emitted('update:rows') as Array<[EntryRow[]]>).at(-1)![0]
    }
    expect((await pick({ id: 46986414, name: 'Dark Magician' }))[0]).toMatchObject({ selectedCardId: 46986414, printing, rarity: 'ur', conflict: false })

    const other = await pick({ id: 83764718, name: 'Monster Reborn' })
    expect(other[0]).toMatchObject({ selectedCardId: 83764718, printing: null, rarity: null })
    await component.setProps({ rows: other })
    expect(component.find('[data-testid="entry-printing"]').exists()).toBe(true)
  })

  it('removes a row through its remove button', async () => {
    const component = await mountTable(createEntryRows([exactResult, noMatchResult]))

    const remove = component.findAll('button').find(button => button.attributes('aria-label')?.includes('entfernen'))
    expect(remove).toBeTruthy()
    await remove!.trigger('click')

    const updates = component.findComponent(EntryReviewTable).emitted('update:rows') as Array<[EntryRow[]]> | undefined
    expect(updates?.at(-1)?.[0]).toHaveLength(1)
  })

  it('saves in server-sized batches and drops the saved rows', async () => {
    const fetchMock = vi.fn(async () => ({ created: 50, merged: 0 }))
    vi.stubGlobal('$fetch', fetchMock)

    // Row rendering is irrelevant here (and slow at this size) — the batching
    // is what is under test.
    const component = await mountInApp(EntryReviewTable, {
      props: {
        rows: createEntryRows(Array.from({ length: 52 }, () => exactResult)),
        collections: [],
      },
      global: { stubs: { EntryReviewRow: true } },
    })

    await findButton(component, 'Alle speichern')!.trigger('click')
    await flushPromises()

    // Other globals (icons) share $fetch, so only look at bulk requests.
    const bulkCalls = (fetchMock.mock.calls as unknown as Array<[string, { body: { items: unknown[] } }]>)
      .filter(call => call[0] === '/api/inventory/bulk')
    expect(bulkCalls.map(call => call[1].body.items.length)).toEqual([50, 2])

    const updates = component.findComponent(EntryReviewTable).emitted('update:rows') as Array<[EntryRow[]]>
    expect(updates.at(-1)?.[0]).toHaveLength(0)
    expect(component.findComponent(EntryReviewTable).emitted('saved')?.at(-1)).toEqual([{ created: 100, merged: 0 }])
  }, 20_000)

  it('reports what was written, stack by stack, without putting the rows back', async () => {
    const fetchMock = vi.fn(async () => ({ created: 1, merged: 1, items: [{ id: 'stack-a' }, { id: 'stack-b' }] }))
    vi.stubGlobal('$fetch', fetchMock)

    const rows = createEntryRows([
      result('3x Dark Magician', [candidate({ cardId: 46986414, name: 'Dark Magician', nameDe: 'Dunkler Magier' })], { quantity: 3 }),
      result('Pot of Greed', [candidate({ cardId: 55144522, name: 'Pot of Greed' })]),
    ])
    rows[1]!.collectionId = 'col-1'
    const component = await mountTable(rows)

    await findButton(component, 'Alle speichern')!.trigger('click')
    await flushPromises()

    expect(component.findComponent(EntryReviewTable).emitted('savedCopies')?.at(-1)).toEqual([[
      { ownedCardId: 'stack-a', catalogCardId: 46986414, name: 'Dark Magician', nameDe: 'Dunkler Magier', quantity: 3, collectionId: null },
      { ownedCardId: 'stack-b', catalogCardId: 55144522, name: 'Pot of Greed', nameDe: null, quantity: 1, collectionId: 'col-1' },
    ]])
    // The saved rows leave the queue for good; the panel does not feed it.
    const updates = component.findComponent(EntryReviewTable).emitted('update:rows') as Array<[EntryRow[]]>
    expect(updates.at(-1)?.[0]).toHaveLength(0)
    expect(fetchMock.mock.calls.filter(call => (call as unknown as [string])[0] === '/api/inventory/bulk')).toHaveLength(1)
  })

  it('maps per-item errors back to the rows the user sees and keeps them', async () => {
    vi.stubGlobal('$fetch', vi.fn(async () => {
      throw {
        data: {
          statusCode: 400,
          statusMessage: 'Some items are invalid',
          data: {
            code: 'items_invalid',
            errors: [{ index: 1, message: 'quantity must be at most 999', code: 'quantity_too_large', params: { max: 999 } }],
          },
        },
      }
    }))

    const component = await mountTable(createEntryRows([exactResult, setCodeResult]))

    await findButton(component, 'Alle speichern')!.trigger('click')
    await flushPromises()

    const text = component.text()
    // The server's technical English never reaches the UI (ADR 0014).
    expect(text).toContain('Einige Zeilen sind ungültig.')
    expect(text).not.toContain('Some items are invalid')
    // Index 1 of the batch is the second row ("SDY-006"), not "Zeile 2".
    expect(text).toContain('„SDY-006“: Die Anzahl darf höchstens 999 betragen.')
    expect(text).not.toContain('Dark Magician“: Die Anzahl')

    const updates = component.findComponent(EntryReviewTable).emitted('update:rows') as Array<[EntryRow[]]>
    expect(updates.at(-1)?.[0]).toHaveLength(2)
    expect(component.findComponent(EntryReviewTable).emitted('saved')).toBeUndefined()
  })
})

describe('bulk payload', () => {
  it('only includes resolved rows and applies the default plus per-row collections', () => {
    const rows = createEntryRows([exactResult, setCodeResult, noMatchResult])
    rows[0]!.quantity = 2
    rows[1]!.collectionId = 'col-1'

    const entries = buildBulkEntries(rows, { collectionId: '__no_collection__' })

    expect(entries.map(entry => entry.rowId)).toEqual([rows[0]!.id, rows[1]!.id])
    expect(entries.map(entry => entry.item)).toEqual([
      { catalogCardId: 46986414, collectionId: null, quantity: 2 },
      { catalogCardId: 46986414, collectionId: 'col-1', quantity: 1 },
    ])
  })

  it('splits the payload into batches the endpoint accepts', () => {
    const entries = buildBulkEntries(createEntryRows(Array.from({ length: 120 }, () => exactResult)), {
      collectionId: '__no_collection__',
    })

    expect(chunkBulkEntries(entries).map(chunk => chunk.length)).toEqual([50, 50, 20])
  })
})

describe('Schnellerfassung page', () => {
  it('appends to the review queue on every "Karten erkennen"', async () => {
    const fetchMock = vi.fn(async () => ({ results: [exactResult, noMatchResult] }))
    vi.stubGlobal('$fetch', fetchMock)

    const component = await mountInApp(QuickEntryPage)
    const textarea = component.find('textarea')

    await textarea.setValue('Dark Magician\nVöllig unbekannt')
    await component.findAll('button').find(button => button.text().includes('Karten erkennen'))!.trigger('click')
    await flushPromises()

    expect(component.text()).toContain('2 gesamt')

    await component.find('textarea').setValue('Dark Magician\nVöllig unbekannt')
    await component.findAll('button').find(button => button.text().includes('Karten erkennen'))!.trigger('click')
    await flushPromises()

    const suggestCalls = (fetchMock.mock.calls as unknown as Array<[string]>)
      .filter(call => call[0] === '/api/inventory/entry/suggest')
    expect(suggestCalls).toHaveLength(2)
    expect(component.text()).toContain('4 gesamt')
  })

  it('asks to split a typed list that has more lines than the review list has room for, and keeps it (#207)', async () => {
    const fetchMock = vi.fn(async () => ({ results: [exactResult, noMatchResult] }))
    vi.stubGlobal('$fetch', fetchMock)
    const component = await mountInApp(QuickEntryPage)
    const submit = () => component.findAll('button').find(button => button.text().includes('Karten erkennen'))!
    const equalLines = (count: number) => Array.from({ length: count }, () => 'Dark Magician').join('\n')

    await component.find('textarea').setValue(equalLines(200))
    expect(submit().attributes('disabled')).toBeUndefined()
    await submit().trigger('click')
    await flushPromises()

    // Two rows are in the review list now (the mocked answer).
    await component.find('textarea').setValue(equalLines(199))
    expect(component.text()).toContain('Die Liste hat 199 Zeilen, die Prüfliste hat noch Platz für 198.')
    expect(submit().attributes('disabled')).toBeDefined()

    // A YDK has one line per copy, but one row per card.
    await component.find('textarea').setValue(`#main\n${equalLines(199)}`)
    expect(submit().attributes('disabled')).toBeUndefined()
  })

  it('keeps a "gerade gespeichert" panel after the save emptied the review table', async () => {
    const fetchMock = vi.fn(async (url: string) => url === '/api/inventory/bulk'
      ? { created: 1, merged: 0, items: [{ id: 'stack-a' }] }
      : { results: [exactResult] })
    vi.stubGlobal('$fetch', fetchMock)

    const component = await mountInApp(QuickEntryPage)
    expect(component.find('[data-testid="just-saved"]').exists()).toBe(false)

    await component.find('textarea').setValue('Dark Magician')
    await component.findAll('button').find(button => button.text().includes('Karten erkennen'))!.trigger('click')
    await flushPromises()
    await component.findAll('button').find(button => button.text().includes('Alle speichern'))!.trigger('click')
    await flushPromises()

    const panel = component.find('[data-testid="just-saved"]')
    expect(panel.exists()).toBe(true)
    expect(panel.text()).toContain('Gerade gespeichert')
    expect(panel.text()).toContain('Dark Magician')
    // The review table is empty again: nothing is queued twice.
    expect(component.text()).not.toContain('Prüfen und korrigieren')

    await panel.findAll('button').find(button => button.text().includes('Schließen'))!.trigger('click')
    expect(component.find('[data-testid="just-saved"]').exists()).toBe(false)
  })

  it('renders in English', async () => {
    await setTestLocale('en')
    vi.stubGlobal('$fetch', vi.fn(async () => ({ results: [exactResult, noMatchResult] })))

    const component = await mountInApp(QuickEntryPage)
    expect(component.text()).toContain('Quick entry')
    expect(component.text()).toContain('Card list')
    expect(component.text()).toContain('Examples: 3x Dark Magician, Dark Magician x3')
    expect(component.text()).toContain('Nothing to check yet')

    await component.find('textarea').setValue('Dark Magician\nVöllig unbekannt')
    await component.findAll('button').find(button => button.text().includes('Recognize cards'))!.trigger('click')
    await flushPromises()

    const text = component.text()
    expect(text).toContain('Check and correct')
    expect(text).toContain('Default collection')
    expect(text).not.toContain('Printing language')
    expect(text).toContain('2 total')
    expect(text).toContain('1 certain')
    expect(text).toContain('1 without a match')
    expect(text).toContain('No match')
    expect(text).toContain('Dark Magician · Exact 100%')
    expect(text).toContain('Normal Monster')
    expect(component.find('[aria-label="Collection for Dark Magician"]').exists()).toBe(true)
    expect(text).toContain('Set code unknown')
    expect(text).toContain('Rarity unknown')
    expect(text).toContain('Save resolved only')
    expect(text).not.toMatch(/gesamt|sicher|Treffer|Standard|Neuwertig|Zustand|Sammlung/)
  })
})
