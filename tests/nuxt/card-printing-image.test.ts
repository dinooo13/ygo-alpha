// The card detail's image with the choice of a printing (ADR 0038). The
// drawing itself needs a real canvas: e2e/printing-card.spec.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { mountSuspended } from '@nuxt/test-utils/runtime'
import CardPrintingImage from '~/components/card/CardPrintingImage.vue'
import type { CatalogCardDetail, OwnedPrinting } from '~/utils/card-detail'
import type { PrintingCardData } from '~/utils/printing-card/data'
import { setTestLocale } from './fixtures/locale'

const { renderPrintingCard } = vi.hoisted(() => ({ renderPrintingCard: vi.fn() }))
vi.mock('~/utils/printing-card/renderer', () => ({ renderPrintingCard }))

const STANDARD = 'https://images.example/dm.jpg'

function cardDetail(overrides: Partial<CatalogCardDetail['card']> = {}, rest: Partial<Omit<CatalogCardDetail, 'card'>> = {}): CatalogCardDetail {
  return {
    card: {
      id: 46986414,
      name: 'Dark Magician',
      nameDe: 'Dunkler Magier',
      type: 'Normal Monster',
      frameType: 'normal',
      desc: 'The ultimate wizard.',
      descDe: 'Der ultimative Hexer.',
      race: 'Spellcaster',
      archetype: null,
      attribute: 'DARK',
      atk: 2500,
      def: 2100,
      level: 7,
      linkval: null,
      scale: null,
      linkMarkers: null,
      typeLine: ['Spellcaster', 'Normal'],
      banlistInfo: null,
      cardPrices: null,
      tcgDate: null,
      ocgDate: null,
      ygoprodeckUrl: null,
      retired: false,
      replacedById: null,
      ...overrides,
    },
    printings: [
      { setCode: 'SDY-006', setName: 'Starter Deck: Yugi', rarity: 'Ultra Rare', rarityKey: 'ur', price: null },
      { setCode: 'LOB-005', setName: 'Legend of Blue Eyes White Dragon', rarity: 'Ultra Rare', rarityKey: 'ur', price: null },
      { setCode: 'LC01-EN005', setName: 'Legendary Collection', rarity: 'New', rarityKey: null, price: null },
    ],
    images: [{ id: 46986414, imageUrl: STANDARD, imageUrlSmall: null, imageUrlCropped: null }],
    ...rest,
  }
}

const SDY: OwnedPrinting = { setCode: 'SDY-006', rarity: 'ur', focused: false }
const LOB: OwnedPrinting = { setCode: 'LOB-005', rarity: null, focused: false }

interface Item { value: string, label: string, description?: string, avatar?: { src?: string } }

async function mountImage(props: Record<string, unknown> = {}) {
  const wrapper = await mountSuspended(CardPrintingImage, {
    props: { src: STANDARD, alt: 'Dunkler Magier', detail: cardDetail(), variant: 'catalog', ownedPrintings: [], ...props },
    attachTo: document.body,
  })
  await flushPromises()
  const select = () => wrapper.findComponent({ name: 'USelectMenu' })
  return {
    wrapper,
    select,
    items: () => select().props('items') as Item[],
    selected: () => (select().props('items') as Item[]).find(item => item.value === select().props('modelValue'))?.label,
    async choose(label: string) {
      const item = (select().props('items') as Item[]).find(entry => entry.label === label)!
      select().vm.$emit('update:modelValue', item.value)
      await flushPromises()
    },
    image: () => ({ src: wrapper.find('.foil img').attributes('src'), alt: wrapper.find('.foil img').attributes('alt') }),
    status: () => wrapper.find('[role="status"]').text(),
  }
}

/** The data of the latest drawing. */
const drawn = () => renderPrintingCard.mock.lastCall![0] as PrintingCardData

/** The object URLs not revoked yet. */
let urls: string[]

beforeEach(() => {
  urls = []
  let count = 0
  renderPrintingCard.mockReset().mockImplementation(async () => new Blob(['card'], { type: 'image/webp' }))
  // No Cache API here, so everything is drawn (as over plain HTTP).
  vi.stubGlobal('caches', undefined)
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
    urls.push(`blob:drawing-${++count}`)
    return urls.at(-1)!
  })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => {
    urls = urls.filter(entry => entry !== url)
  })
})

afterEach(async () => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  useState('card-locale-choice').value = null
  document.body.innerHTML = ''
  await setTestLocale('de')
})
enableAutoUnmount(afterEach)

describe('CardPrintingImage', () => {
  it('catalog: offers every printing and starts with the standard image, drawing nothing', async () => {
    const { wrapper, items, selected, image, status } = await mountImage()

    expect(wrapper.text()).toContain('Printing anzeigen')
    expect(items().map(({ label, description }) => [label, description])).toEqual([
      ['Standardbild', undefined],
      ['SDY-006 (UR)', 'Ultra Rare · Starter Deck: Yugi'],
      ['LOB-005 (UR)', 'Ultra Rare · Legend of Blue Eyes White Dragon'],
      ['LC01-EN005', 'New · Legendary Collection'],
    ])
    expect(items()[1]!.avatar?.src).toBe('/api/catalog/artwork/46986414')
    expect(selected()).toBe('Standardbild')
    expect(image()).toEqual({ src: STANDARD, alt: 'Dunkler Magier' })
    expect(status()).toBe('')
    expect(renderPrintingCard).not.toHaveBeenCalled()
  })

  it('draws the chosen printing in German; the standard image stays until it is ready', async () => {
    let finish!: (blob: Blob) => void
    renderPrintingCard.mockReturnValue(new Promise((resolve) => {
      finish = resolve
    }))
    const { wrapper, choose, image, status } = await mountImage()
    const busy = () => wrapper.find('[aria-busy="true"]')

    await choose('LOB-005 (UR)')
    expect(image().src).toBe(STANDARD)
    expect(status()).toBe('Printing wird gezeichnet…')
    expect(busy().find('img').exists()).toBe(true)
    // Screen readers skip status messages in a busy region.
    expect(busy().find('[role="status"]').exists()).toBe(false)

    finish(new Blob(['card']))
    await flushPromises()
    expect(image()).toEqual({ src: 'blob:drawing-1', alt: 'Dunkler Magier, Printing LOB-005' })
    expect(status()).toBe('')
    expect(busy().exists()).toBe(false)
    expect(drawn()).toMatchObject({ name: 'Dunkler Magier', cardNumber: 'LOB-005', labelLocale: 'de', monsterTypeLine: 'Hexer/Normal' })

    await choose('Standardbild')
    expect(image()).toEqual({ src: STANDARD, alt: 'Dunkler Magier' })
    expect(urls).toEqual([])
  })

  it('follows the card language, not the interface language, also while it is open', async () => {
    const { choose, image } = await mountImage()
    await choose('SDY-006 (UR)')

    useState('card-locale-choice').value = 'en'
    await flushPromises()

    expect(renderPrintingCard).toHaveBeenCalledTimes(2)
    expect(drawn()).toMatchObject({ name: 'Dark Magician', labelLocale: 'en', monsterTypeLine: 'Spellcaster/Normal' })
    expect(image().src).toBe('blob:drawing-2')
    expect(urls).toEqual(['blob:drawing-2'])
  })

  it('shows only the last of two quick choices and stops the first', async () => {
    const finish: Array<(blob: Blob) => void> = []
    renderPrintingCard.mockImplementation(() => new Promise(resolve => finish.push(resolve)))
    const { choose, image } = await mountImage()

    await choose('SDY-006 (UR)')
    await choose('LOB-005 (UR)')
    expect((renderPrintingCard.mock.calls[0]![1] as AbortSignal).aborted).toBe(true)

    finish[1]!(new Blob(['LOB']))
    finish[0]!(new Blob(['SDY']))
    await flushPromises()
    expect(image()).toEqual({ src: 'blob:drawing-1', alt: 'Dunkler Magier, Printing LOB-005' })
  })

  it('falls back to the standard image when drawing fails, and tries again on request', async () => {
    renderPrintingCard.mockRejectedValueOnce(new Error('artwork 502'))
    const { wrapper, choose, image, status } = await mountImage()

    await choose('SDY-006 (UR)')
    expect(image()).toEqual({ src: STANDARD, alt: 'Dunkler Magier' })
    expect(status()).toBe('Dieses Printing lässt sich gerade nicht zeichnen. Du siehst das Standardbild.')

    const retry = wrapper.findAll('button').find(button => button.text() === 'Erneut versuchen')!
    await retry.trigger('click')
    await flushPromises()
    expect(image().src).toBe('blob:drawing-1')
    expect(wrapper.text()).not.toContain('Erneut versuchen')
    // The button is gone; the focus went to the select.
    expect(document.activeElement?.getAttribute('data-testid')).toBe('card-printing')
    // Its own URL, or it would wait for a hung request of the select's icon.
    expect(drawn().artwork).toMatch(/^\/api\/catalog\/artwork\/46986414\?retry=\d+$/)
  })

  it('counts a broken picture from the cache as a failure, and draws anew on request', async () => {
    const match = vi.fn(async () => ({ blob: async () => new Blob(['broken']) }))
    vi.stubGlobal('caches', { open: async () => ({ match }), keys: async () => [], delete: async () => true })
    vi.spyOn(HTMLImageElement.prototype, 'decode').mockRejectedValueOnce(new DOMException('broken', 'EncodingError'))
    const { wrapper, choose, image, status } = await mountImage()

    await choose('SDY-006 (UR)')
    expect(image().src).toBe(STANDARD)
    expect(status()).toContain('lässt sich gerade nicht zeichnen')
    expect(urls).toEqual([])
    expect(renderPrintingCard).not.toHaveBeenCalled()

    await wrapper.findAll('button').find(button => button.text() === 'Erneut versuchen')!.trigger('click')
    await flushPromises()
    expect(image().src).toBe('blob:drawing-2')
    expect(renderPrintingCard).toHaveBeenCalledOnce()
    expect(match).toHaveBeenCalledOnce()
  })

  it('starts over with another card, and cleans up when it goes away', async () => {
    const { wrapper, choose, selected, image } = await mountImage()
    await choose('SDY-006 (UR)')
    expect(urls).toHaveLength(1)

    await wrapper.setProps({ detail: cardDetail({ id: 1 }) })
    await flushPromises()
    expect(selected()).toBe('Standardbild')
    expect(image().src).toBe(STANDARD)

    await choose('SDY-006 (UR)')
    wrapper.unmount()
    expect(urls).toEqual([])
  })

  describe('starts with the printing the user owns', () => {
    const owning = (...ownedPrintings: Array<Pick<OwnedPrinting, 'setCode' | 'rarity'>>) => ({ detail: cardDetail({}, { ownedPrintings }) })

    it('catalog: the first owned one, and still offers all and the standard image', async () => {
      const { items, selected, choose, image } = await mountImage(owning({ setCode: 'LOB-005', rarity: 'ur' }, { setCode: 'SDY-006', rarity: 'ur' }))

      expect(selected()).toBe('LOB-005 (UR)')
      expect(image()).toEqual({ src: 'blob:drawing-1', alt: 'Dunkler Magier, Printing LOB-005' })
      expect(items()).toHaveLength(4)

      await choose('Standardbild')
      expect(image().src).toBe(STANDARD)
    })

    it.each([
      ['without a rarity', { setCode: 'LOB-005', rarity: null }, 'LOB-005'],
      ['in a rarity the catalog doesn\'t list', { setCode: 'LOB-005', rarity: 'scr' }, 'LOB-005 (ScR)'],
      ['with a set code the catalog no longer lists', { setCode: 'OLD-001', rarity: 'ur' }, 'OLD-001 (UR)'],
    ])('as the user recorded it, %s', async (_name, printing, label) => {
      const { items, selected } = await mountImage(owning(printing))
      expect(selected()).toBe(label)
      expect(items()).toHaveLength(5)
      expect(drawn().cardNumber).toBe(printing.setCode)
    })

    it('but first the one the overlay was opened from', async () => {
      const { items, selected } = await mountImage({ ...owning({ setCode: 'LOB-005', rarity: 'ur' }), ownedPrintings: [{ ...SDY, focused: true }] })
      expect(selected()).toBe('SDY-006 (UR)')
      expect(items()).toHaveLength(4)
    })

    it('not for a card we can\'t draw', async () => {
      const { select, image } = await mountImage({ detail: cardDetail({ typeLine: null }, { ownedPrintings: [{ setCode: 'LOB-005', rarity: 'ur' }] }) })
      expect(select().exists()).toBe(false)
      expect(image().src).toBe(STANDARD)
    })
  })

  describe('inventory', () => {
    it('offers the owned printings and starts with the row it was opened from', async () => {
      const { wrapper, items, selected } = await mountImage({ variant: 'inventory', ownedPrintings: [SDY, { ...LOB, focused: true }] })

      expect(wrapper.text()).toContain('Dein Printing anzeigen')
      expect(items().map(({ label, description }) => [label, description])).toEqual([
        ['Standardbild', undefined],
        ['SDY-006 (UR)', 'Ultra Rare · Starter Deck: Yugi'],
        ['LOB-005', 'Legend of Blue Eyes White Dragon'],
      ])
      expect(selected()).toBe('LOB-005')
      expect(drawn().cardNumber).toBe('LOB-005')
    })

    it('starts with the one with the most copies when it wasn\'t opened from a row', async () => {
      const { selected } = await mountImage({
        variant: 'inventory',
        detail: cardDetail({}, { ownedPrintings: [{ setCode: 'LOB-005', rarity: null }, { setCode: 'SDY-006', rarity: 'ur' }] }),
        ownedPrintings: [SDY, LOB],
      })
      expect(selected()).toBe('LOB-005')
    })

    it('starts with the only one, once the rows are there, and keeps it while they are edited', async () => {
      const { wrapper, selected } = await mountImage({ variant: 'inventory' })
      await wrapper.setProps({ ownedPrintings: [SDY] })
      expect(selected()).toBe('SDY-006 (UR)')

      await wrapper.setProps({ ownedPrintings: [SDY, LOB] })
      await flushPromises()
      expect(selected()).toBe('SDY-006 (UR)')
      expect(renderPrintingCard).toHaveBeenCalledOnce()
    })

    it('keeps the opened row\'s printing when that row is merged into another', async () => {
      const { wrapper, selected } = await mountImage({ variant: 'inventory', ownedPrintings: [SDY, { ...LOB, focused: true }] })

      await wrapper.setProps({ ownedPrintings: [SDY, LOB] })
      expect(selected()).toBe('LOB-005')
    })

    it('follows the row when its printing changes, but keeps the user\'s own choice', async () => {
      const { wrapper, choose, selected } = await mountImage({ variant: 'inventory', ownedPrintings: [{ ...SDY, focused: true }] })

      await wrapper.setProps({ ownedPrintings: [{ ...LOB, focused: true }] })
      expect(selected()).toBe('LOB-005')

      await choose('Standardbild')
      await wrapper.setProps({ ownedPrintings: [{ ...SDY, focused: true }] })
      expect(selected()).toBe('Standardbild')
    })
  })

  it.each([
    ['in the deck editor', { variant: 'deck' }],
    ['in the inventory without a known set code', { variant: 'inventory' }],
    ['for a monster without a type line', { detail: cardDetail({ typeLine: null }) }],
    ['for a Skill Card', { detail: cardDetail({ type: 'Skill Card', frameType: 'skill' }) }],
    ['for a card without printings', { detail: cardDetail({}, { printings: [] }) }],
    ['while the card loads', { detail: null }],
  ])('has no choice %s', async (_name, props) => {
    const { select, image } = await mountImage(props)

    expect(select().exists()).toBe(false)
    expect(image().src).toBe(STANDARD)
    expect(renderPrintingCard).not.toHaveBeenCalled()
  })
})
