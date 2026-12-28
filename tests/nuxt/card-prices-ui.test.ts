import { enableAutoUnmount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import InventoryListRow from '~/components/inventory/InventoryListRow.vue'
import ValueSummary from '~/components/inventory/ValueSummary.vue'
import { mountInApp } from './fixtures/app'
import { setTestLocale } from './fixtures/locale'

enableAutoUnmount(afterEach)
afterEach(() => setTestLocale('de'))

// Intl puts a no-break space before the €.
const text = (value: string) => value.replace(/\s+/g, ' ').trim()

describe('a price in the inventory list (ADR 0043)', () => {
  const item = { id: 'a', collectionId: null, quantity: 3, cardName: 'Dark Magician', cardType: 'Normal Monster', imageUrlSmall: null }
  async function rowPrice(price: { cents: number, from: boolean } | null) {
    const row = await mountInApp(InventoryListRow, { props: { item: { ...item, price }, collectionLabel: '', showCollection: false } })
    const element = row.find('[data-testid="row-price"]')
    return element.exists() ? text(element.text()) : null
  }

  it('is exact, the lowest of a range, or missing', async () => {
    expect(await rowPrice({ cents: 78, from: false })).toBe('Preis pro Karte: 0,78 €')
    expect(await rowPrice({ cents: 123456, from: true })).toBe('Preis pro Karte: ab 1.234,56 €')
    expect(await rowPrice(null)).toBeNull()
  })

  it('is in English, too', async () => {
    await setTestLocale('en')
    expect(await rowPrice({ cents: 78, from: true })).toBe('Price per card: from €0.78')
  })
})

describe('the value of a collection (ADR 0043)', () => {
  async function summary(value: { cents: number, from: boolean, unpriced: number }) {
    const component = await mountInApp(ValueSummary, { props: { value, date: '2026-12-28' } })
    return component.find('[data-testid="inventory-value"]')
  }

  it('names the sum, the cards without a price, the source and the day', async () => {
    const element = await summary({ cents: 4530, from: true, unpriced: 12 })
    expect(text(element.text())).toBe('Wert ab 45,30 €12 Karten ohne PreisTrendpreise von Cardmarket, 28.12.2026')
    expect(element.find('a').attributes()).toMatchObject({ href: 'https://www.cardmarket.com/de/YuGiOh', target: '_blank' })
  })

  it('leaves out what there is nothing of', async () => {
    expect(text((await summary({ cents: 100, from: false, unpriced: 0 })).text())).toBe('Wert 1,00 €Trendpreise von Cardmarket, 28.12.2026')
    expect(text((await summary({ cents: 0, from: false, unpriced: 1 })).text())).toBe('1 Karte ohne PreisTrendpreise von Cardmarket, 28.12.2026')
  })

  it('links the English Cardmarket in English', async () => {
    await setTestLocale('en')
    const element = await summary({ cents: 100, from: true, unpriced: 2 })
    expect(text(element.text())).toBe('Value from €1.002 cards without a priceTrend prices from Cardmarket, 12/28/2026')
    expect(element.find('a').attributes('href')).toBe('https://www.cardmarket.com/en/YuGiOh')
  })
})
