import { afterEach, describe, expect, it } from 'vitest'
import { DOMWrapper, enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { reactive } from 'vue'
import CardFacetFilters from '~/components/card/CardFacetFilters.vue'
import InventorySearchPanel from '~/components/inventory/InventorySearchPanel.vue'
import type { InventorySearchFilters } from '~/components/inventory/InventorySearchPanel.vue'
import { mountInApp } from './fixtures/app'
import { setTestLocale } from './fixtures/locale'

// "Mehr Filter" (#239) and the sorts by price in the inventory's panel.

afterEach(async () => {
  document.body.innerHTML = ''
  await setTestLocale('de')
})
// After the cleanup above, so it runs before it.
enableAutoUnmount(afterEach)

const facets = {
  types: [], attributes: [], races: ['Dragon', 'Continuous', 'Counter'], levels: [], rarities: ['c', 'ur'], hasUnknownRarity: true,
}

function filters(overrides: Partial<InventorySearchFilters> = {}): InventorySearchFilters {
  return reactive({ kind: [], type: [], attribute: [], race: [], level: [], set: [], rarity: [], notes: false, noPrice: false, priceMin: '', priceMax: '', ...overrides })
}

async function mountPanel(model: InventorySearchFilters, prices = true) {
  const component = await mountInApp(InventorySearchPanel, { props: { view: 'list', prices, filters: model, facets } })
  return { component, button: component.find('[data-testid="more-filters"]') }
}

// The popover teleports its content to <body>.
async function open(button: DOMWrapper<Element>) {
  await button.trigger('click')
  await flushPromises()
  return new DOMWrapper(document.body).find('[role="group"][aria-label="Mehr Filter"]')
}

function sortValues(component: VueWrapper) {
  return component.findAllComponents({ name: 'USelect' })
    .flatMap(select => (select.props('items') as Array<{ value: string }>).map(item => item.value))
}

describe('"Mehr Filter" in the inventory', () => {
  it('counts the filters set in it, the price once, and not those on the bar', async () => {
    const { button } = await mountPanel(filters({ type: ['Spell Card'], race: ['Dragon'] }))
    expect(button.text()).toBe('Mehr Filter')

    const { button: full } = await mountPanel(filters({
      rarity: ['ur', 'c'], race: ['Dragon', 'Counter'], copies: 'duplicates', notes: true, priceMin: '1', priceMax: '5,50',
    }))
    expect(full.text()).toMatch(/^Mehr Filter\s*5$/)
    expect(full.attributes('aria-label')).toBe('Mehr Filter, 5 aktiv')
  })

  it('has every filter of the issue, and Reset clears them', async () => {
    const model = filters({ rarity: ['ur'], race: ['Counter'], copies: 'singletons', notes: true, noPrice: true, priceMin: '1' })
    const { component, button } = await mountPanel(model)
    const group = await open(button)

    for (const label of ['Seltenheit', 'Zauber-/Fallenart', 'Kopien der Karte', 'Preis pro Karte ab, in Euro', 'Preis pro Karte bis, in Euro']) {
      expect(group.find(`[aria-label="${label}"]`).exists(), label).toBe(true)
    }
    expect(group.find('[aria-label="Kopien der Karte"]').text()).toContain('Einzelstücke (genau 1)')
    expect(group.text()).toContain('Nur ohne Preis')
    expect(group.text()).toContain('Nur mit Notiz')
    // Without a price there is no range.
    expect(group.find('[aria-label="Preis pro Karte ab, in Euro"]').attributes('disabled')).toBeDefined()

    await component.findAll('button').find(item => item.text() === 'Reset')!.trigger('click')
    expect(model).toMatchObject({ rarity: [], race: [], copies: undefined, notes: false, noPrice: false, priceMin: '', priceMax: '' })
    expect(button.text()).toBe('Mehr Filter')
  })

  it('marks what is no price, says so and doesn\'t count it', async () => {
    const model = filters({ priceMin: '1.234' })
    const { button } = await mountPanel(model)
    expect(button.text()).toBe('Mehr Filter')
    const group = await open(button)
    const input = group.find('[aria-label="Preis pro Karte ab, in Euro"]')
    expect(input.attributes('aria-invalid')).toBe('true')
    expect(group.find(`[id="${input.attributes('aria-describedby')}"]`).text()).toBe('Bitte einen Betrag wie 1,50 eingeben.')

    // Without a price the range doesn't count, so nothing in it is wrong.
    model.noPrice = true
    await flushPromises()
    expect(input.attributes('aria-invalid')).toBeUndefined()
    expect(group.text()).not.toContain('Bitte einen Betrag')
  })

  it('offers nothing by price while prices are off (ADR 0043)', async () => {
    const { component, button } = await mountPanel(filters({ noPrice: true, sort: '-price' }), false)
    expect(sortValues(component)).toEqual(['recent', 'name', '-name', 'quantity', 'quantity-asc', 'set-code', 'newest'])
    expect(component.find('[aria-label="Sortierung"]').text()).toContain('Zuletzt geändert')
    expect(button.text()).toBe('Mehr Filter')
    expect((await open(button)).text()).not.toContain('Preis')
  })

  it('offers the price sorts, in English too', async () => {
    await setTestLocale('en')
    const { component, button } = await mountPanel(filters({ sort: '-value', notes: true }))
    expect(sortValues(component)).toEqual(expect.arrayContaining(['-price', 'price', '-value', 'value']))
    expect(component.find('[aria-label="Sort by"]').text()).toContain('Total value (high to low)')
    expect(button.attributes('aria-label')).toBe('More filters, 1 active')
  })
})

describe('monster types and Spell/Trap properties', () => {
  it('are apart in the menus and stay together in the filter', async () => {
    const component = await mountInApp(CardFacetFilters, {
      props: { facets, type: [], attribute: [], race: ['Continuous'], monsterRaces: true },
    })
    const inner = component.findComponent(CardFacetFilters)
    const menu = inner.findAllComponents({ name: 'USelectMenu' }).at(-1)!
    expect((menu.props('items') as Array<{ value: string }>).map(item => item.value)).toEqual(['Dragon'])
    expect(menu.props('modelValue')).toEqual([])
    menu.vm.$emit('update:modelValue', ['Dragon'])
    expect(inner.emitted('update:race')).toEqual([[['Dragon', 'Continuous']]])
  })
})
