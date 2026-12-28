// The card detail's image with the choice of a printing (ADR 0038). The
// drawing itself needs a real canvas: e2e/printing-card.spec.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { DOMWrapper } from '@vue/test-utils'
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
    const owning = (...ownedPrintings: Array<Omit<OwnedPrinting, 'focused'>>) => ({ detail: cardDetail({}, { ownedPrintings }) })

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

  // ADR 0041
  describe('a card with several artworks', () => {
    const ALT = 46986420
    const ALT_2 = 46986421
    const scan = (id: number) => `https://images.example/${id}.jpg`
    const several = (ownedPrintings: Array<Omit<OwnedPrinting, 'focused'>> = [], card: Partial<CatalogCardDetail['card']> = {}) => ({
      detail: cardDetail(card, {
        ownedPrintings,
        images: [
          { id: 46986414, imageUrl: STANDARD, imageUrlSmall: null, imageUrlCropped: null },
          ...[ALT, ALT_2].map(id => ({ id, imageUrl: scan(id), imageUrlSmall: null, imageUrlCropped: null })),
        ],
      }),
    })
    const thumbs = (wrapper: { findAll: (selector: string) => DOMWrapper<Element>[] }) => wrapper.findAll('[data-testid="artwork-picker"] button')
    const pressed = (wrapper: { findAll: (selector: string) => DOMWrapper<Element>[] }) =>
      thumbs(wrapper).filter(button => button.attributes('aria-pressed') === 'true').map(button => button.attributes('aria-label'))

    it('catalog: the picker changes the standard image and the drawn printing', async () => {
      const { wrapper, choose, image, items } = await mountImage(several())
      expect(thumbs(wrapper).map(button => button.attributes('aria-label'))).toEqual(['Standard-Artwork', 'Artwork 2', 'Artwork 3'])
      expect(pressed(wrapper)).toEqual(['Standard-Artwork'])

      await thumbs(wrapper)[1]!.trigger('click')
      expect(pressed(wrapper)).toEqual(['Artwork 2'])
      expect(image()).toEqual({ src: scan(ALT), alt: 'Dunkler Magier' })

      await choose('LOB-005 (UR)')
      expect(drawn()).toMatchObject({ cardNumber: 'LOB-005', artwork: `/api/catalog/artwork/${ALT}` })
      expect(items()[1]!.avatar?.src).toBe(`/api/catalog/artwork/${ALT}`)

      await thumbs(wrapper)[2]!.trigger('click')
      await flushPromises()
      expect(drawn()).toMatchObject({ cardNumber: 'LOB-005', artwork: `/api/catalog/artwork/${ALT_2}` })
      expect(renderPrintingCard).toHaveBeenCalledTimes(2)
    })

    it('catalog: starts with the owned copies\' artwork, also for a card we can\'t draw', async () => {
      const owned = [{ setCode: 'LOB-005', rarity: 'ur', artworkId: ALT }]
      const { wrapper, selected } = await mountImage(several(owned))
      expect(selected()).toBe('LOB-005 (UR)')
      expect(pressed(wrapper)).toEqual(['Artwork 2'])
      expect(drawn().artwork).toBe(`/api/catalog/artwork/${ALT}`)

      const undrawable = await mountImage(several(owned, { typeLine: null }))
      expect(undrawable.select().exists()).toBe(false)
      expect(undrawable.image().src).toBe(scan(ALT))
    })

    it('catalog: a quick entry line, which only knows its printing, starts with the artwork picked for it', async () => {
      const line = { setCode: 'SDY-006', rarity: 'ur', focused: true }
      const owned = [{ setCode: 'LOB-005', rarity: 'ur', artworkId: ALT_2 }, { setCode: 'SDY-006', rarity: 'ur', artworkId: ALT }]
      const { wrapper } = await mountImage({ ...several(owned), ownedPrintings: [line] })
      expect(pressed(wrapper)).toEqual(['Artwork 2'])

      const undrawable = await mountImage({ ...several(owned, { typeLine: null }), ownedPrintings: [line] })
      expect(pressed(undrawable.wrapper)).toEqual(['Artwork 2'])

      const standard = await mountImage({ ...several(owned), ownedPrintings: [{ ...line, artworkId: null }] })
      expect(pressed(standard.wrapper)).toEqual(['Standard-Artwork'])
    })

    it('has no picker for one artwork, in the deck editor and in the inventory', async () => {
      for (const props of [{}, { ...several([{ setCode: null, rarity: null, artworkId: ALT }]), variant: 'deck' }, { ...several(), variant: 'inventory' }]) {
        const { wrapper, image } = await mountImage(props)
        expect(thumbs(wrapper)).toEqual([])
        expect(image().src).toBe(STANDARD)
      }
    })

    const inventory = (...ownedPrintings: OwnedPrinting[]) => ({ ...several(), variant: 'inventory', ownedPrintings })
    const PLAIN: OwnedPrinting = { setCode: null, rarity: null, artworkId: null, focused: false }

    it('inventory: offers each printing with its artwork, and copies known only by their artwork', async () => {
      const { items, selected, choose, image } = await mountImage(inventory(
        PLAIN, { ...PLAIN, artworkId: ALT_2 }, SDY, { ...SDY, artworkId: ALT, focused: true },
      ))
      expect(items().map(({ label, description }) => [label, description])).toEqual([
        ['Standardbild', undefined],
        ['Artwork 3', undefined],
        ['SDY-006 (UR)', 'Ultra Rare · Starter Deck: Yugi'],
        ['SDY-006 (UR)', 'Ultra Rare · Starter Deck: Yugi · Artwork 2'],
      ])
      expect(selected()).toBe('SDY-006 (UR)')
      expect(drawn().artwork).toBe(`/api/catalog/artwork/${ALT}`)

      await choose('Artwork 3')
      expect(image()).toEqual({ src: scan(ALT_2), alt: 'Dunkler Magier' })
    })

    it('inventory: an entry without a printing shows its own artwork, also the standard one next to a picked one', async () => {
      const standard = await mountImage(inventory({ ...PLAIN, focused: true }, { ...SDY, artworkId: ALT }))
      expect(standard.image().src).toBe(STANDARD)
      expect(renderPrintingCard).not.toHaveBeenCalled()

      const picked = await mountImage(inventory(PLAIN, { ...PLAIN, artworkId: ALT, focused: true }))
      expect(picked.image().src).toBe(scan(ALT))
    })

    it('inventory: follows the opened entry when its artwork changes, not another one', async () => {
      const { wrapper, image } = await mountImage(inventory({ ...PLAIN, focused: true }))
      expect(image().src).toBe(STANDARD)

      await wrapper.setProps({ ownedPrintings: [{ ...PLAIN, artworkId: ALT, focused: true }] })
      expect(image().src).toBe(scan(ALT))
      await wrapper.setProps({ ownedPrintings: [{ ...PLAIN, focused: true }, { ...PLAIN, artworkId: ALT_2 }] })
      expect(image().src).toBe(STANDARD)
      await wrapper.setProps({ ownedPrintings: [{ ...PLAIN, artworkId: ALT, focused: true }, { ...PLAIN, artworkId: ALT_2 }] })
      expect(image().src).toBe(scan(ALT))
    })

    it('inventory: keeps the image it was opened with until the entries are there', async () => {
      const { image } = await mountImage({ ...inventory(), src: scan(ALT) })
      expect(image().src).toBe(scan(ALT))
    })

    it('shows the standard image for an artwork the catalog no longer lists', async () => {
      const { image, select } = await mountImage(inventory({ ...PLAIN, artworkId: 1, focused: true }))
      expect(image().src).toBe(STANDARD)
      expect(select().exists()).toBe(false)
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
