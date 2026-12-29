// The card detail's image with the choice of a printing (ADR 0038). The
// drawing itself needs a real canvas: e2e/printing-card.spec.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { DOMWrapper } from '@vue/test-utils'
import { mountSuspended } from '@nuxt/test-utils/runtime'
import CardPrintingImage from '~/components/card/CardPrintingImage.vue'
import type { CardEffect, CardEffectRequest } from '~/utils/card-effect/pictures'
import type { CatalogCardDetail, OwnedPrinting } from '~/utils/card-detail'
import { renderCacheKey, toPrintingCardData } from '~/utils/printing-card/data'
import type { PrintingCardData } from '~/utils/printing-card/data'
import { setTestLocale } from './fixtures/locale'

const { renderPrintingCard, prepareCardEffect, cardEffectsSupported } = vi.hoisted(() => ({
  renderPrintingCard: vi.fn(),
  prepareCardEffect: vi.fn(),
  cardEffectsSupported: vi.fn(),
}))
vi.mock('~/utils/printing-card/renderer', () => ({ renderPrintingCard }))
// The pictures of an effect need a real canvas, too (ADR 0045).
vi.mock('~/utils/card-effect/pictures', () => ({ prepareCardEffect, cardEffectsSupported }))

const IMAGE = ':is(.foil, .card-effect) img'
const STANDARD = 'https://images.example/dm.jpg'
const LIST_IMAGE = '/api/catalog/german-images/46986414?v=1-abc'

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
      tcgDate: null,
      ocgDate: null,
      ygoprodeckUrl: null,
      retired: false,
      replacedById: null,
      ...overrides,
    },
    printings: [
      { setCode: 'SDY-006', setName: 'Starter Deck: Yugi', rarity: 'Ultra Rare', rarityKey: 'ur' },
      { setCode: 'LOB-005', setName: 'Legend of Blue Eyes White Dragon', rarity: 'Ultra Rare', rarityKey: 'ur' },
      { setCode: 'LC01-EN005', setName: 'Legendary Collection', rarity: 'New', rarityKey: null },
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
    image: () => ({ src: wrapper.find(IMAGE).attributes('src'), alt: wrapper.find(IMAGE).attributes('alt') }),
    /** The foil and the name of the effect on show, with the drawing it was made for; null for none. */
    effect: () => {
      const card = wrapper.find('.card-effect')
      return card.exists()
        ? [card.attributes('data-foil'), card.attributes('data-name'), (card.element as HTMLElement).style.getPropertyValue('--fx-made-for')]
        : null
    },
    status: () => wrapper.find('[role="status"]').text(),
  }
}

/** The data of the latest drawing. */
const drawn = () => renderPrintingCard.mock.lastCall![0] as PrintingCardData

/** In English, the standard image is the scan and is never drawn. */
function inEnglish() {
  useState('card-locale-choice').value = 'en'
}

/** The object URLs not revoked yet. */
let urls: string[]

/** The set codes of the effects not released yet. */
let effects: string[]

function makeEffect({ effect, data }: CardEffectRequest): { effect: CardEffect, release: () => void } {
  const setCode = data.cardNumber
  effects.push(setCode)
  return {
    effect: { ...effect, pendulum: false, extended: data.extended !== undefined, pictures: { '--fx-made-for': setCode } },
    release: () => effects.splice(effects.indexOf(setCode), 1),
  }
}

beforeEach(() => {
  urls = []
  let count = 0
  renderPrintingCard.mockReset().mockImplementation(async () => new Blob(['card'], { type: 'image/webp' }))
  cardEffectsSupported.mockReset().mockReturnValue(true)
  effects = []
  prepareCardEffect.mockReset().mockImplementation(async (request: CardEffectRequest) => makeEffect(request))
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
  it('catalog: offers every printing and starts with the standard image, drawn without a set code', async () => {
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
    expect(image()).toEqual({ src: 'blob:drawing-1', alt: 'Dunkler Magier' })
    expect(status()).toBe('')
    expect(renderPrintingCard).toHaveBeenCalledOnce()
    expect(drawn()).toMatchObject({ name: 'Dunkler Magier', cardNumber: '', labelLocale: 'de', artwork: '/api/catalog/artwork/46986414' })
  })

  it('draws the chosen printing in German; the standard image stays until it is ready, and comes back', async () => {
    const { wrapper, choose, image, status } = await mountImage()
    const busy = () => wrapper.find('[aria-busy="true"]')
    let finish!: (blob: Blob) => void
    renderPrintingCard.mockReturnValueOnce(new Promise((resolve) => {
      finish = resolve
    }))

    await choose('LOB-005 (UR)')
    expect(image()).toEqual({ src: 'blob:drawing-1', alt: 'Dunkler Magier' })
    expect(status()).toBe('Printing wird gezeichnet…')
    expect(busy().find('img').exists()).toBe(true)
    // Screen readers skip status messages in a busy region.
    expect(busy().find('[role="status"]').exists()).toBe(false)

    finish(new Blob(['card']))
    await flushPromises()
    expect(image()).toEqual({ src: 'blob:drawing-2', alt: 'Dunkler Magier, Printing LOB-005' })
    expect(status()).toBe('')
    expect(busy().exists()).toBe(false)
    expect(drawn()).toMatchObject({ name: 'Dunkler Magier', cardNumber: 'LOB-005', labelLocale: 'de', monsterTypeLine: 'Hexer/Normal' })

    await choose('Standardbild')
    expect(image()).toEqual({ src: 'blob:drawing-3', alt: 'Dunkler Magier' })
    expect(drawn().cardNumber).toBe('')
    expect(urls).toEqual(['blob:drawing-3'])
  })

  it('English: the standard image is the scan, and only a printing is drawn', async () => {
    inEnglish()
    const { choose, image, status } = await mountImage()
    expect(image().src).toBe(STANDARD)
    expect(status()).toBe('')
    expect(renderPrintingCard).not.toHaveBeenCalled()

    await choose('LOB-005 (UR)')
    expect(drawn()).toMatchObject({ name: 'Dark Magician', cardNumber: 'LOB-005', labelLocale: 'en' })
    await choose('Standardbild')
    expect(image()).toEqual({ src: STANDARD, alt: 'Dunkler Magier' })
    expect(renderPrintingCard).toHaveBeenCalledOnce()
    expect(urls).toEqual([])
  })

  it('the standard image follows the card language while it is open, both ways', async () => {
    const { image } = await mountImage()
    expect(image().src).toBe('blob:drawing-1')

    inEnglish()
    await flushPromises()
    expect(image().src).toBe(STANDARD)
    expect(urls).toEqual([])

    useState('card-locale-choice').value = 'de'
    await flushPromises()
    expect(image().src).toBe('blob:drawing-2')
    expect(drawn()).toMatchObject({ name: 'Dunkler Magier', cardNumber: '' })
  })

  it.each([
    ['without German data', { nameDe: null, descDe: null }],
    ['we can\'t draw', { typeLine: null }],
  ])('shows the scan of a card %s', async (_name, card) => {
    const { image } = await mountImage({ detail: cardDetail(card) })
    expect(image().src).toBe(STANDARD)
    expect(renderPrintingCard).not.toHaveBeenCalled()
  })

  describe('the German list image (ADR 0042)', () => {
    const withListImage = () => cardDetail({}, {
      images: [{ id: 46986414, imageUrl: STANDARD, imageUrlSmall: null, imageUrlCropped: null, imageDe: LIST_IMAGE }],
    })

    it('stands in until the first drawing is ready, from the caller\'s preview on', async () => {
      let finish!: (blob: Blob) => void
      renderPrintingCard.mockReturnValue(new Promise((resolve) => {
        finish = resolve
      }))
      const { wrapper, image, status } = await mountImage({ detail: null, srcDe: LIST_IMAGE })
      expect(image().src).toBe(LIST_IMAGE)

      await wrapper.setProps({ detail: withListImage() })
      await flushPromises()
      expect(image().src).toBe(LIST_IMAGE)
      expect(status()).toBe('Karte wird gezeichnet…')

      finish(new Blob(['card']))
      await flushPromises()
      expect(image().src).toBe('blob:drawing-1')
    })

    it('stands in for a failed drawing', async () => {
      renderPrintingCard.mockRejectedValue(new Error('artwork 502'))
      const { image, status, choose } = await mountImage({ detail: withListImage() })
      expect(image()).toEqual({ src: LIST_IMAGE, alt: 'Dunkler Magier' })
      expect(status()).toBe('Diese Karte lässt sich gerade nicht zeichnen. Du siehst ein Ersatzbild.')

      await choose('LOB-005 (UR)')
      expect(image().src).toBe(LIST_IMAGE)
      expect(status()).toBe('Dieses Printing lässt sich gerade nicht zeichnen. Du siehst das Standardbild.')
    })

    it('gives way to the scan when its file is gone, and never shows in English', async () => {
      renderPrintingCard.mockRejectedValue(new Error('artwork 502'))
      const { wrapper, image } = await mountImage({ detail: withListImage() })
      await wrapper.find(IMAGE).trigger('error')
      expect(image().src).toBe(STANDARD)

      inEnglish()
      const english = await mountImage({ detail: withListImage(), srcDe: LIST_IMAGE })
      expect(english.image().src).toBe(STANDARD)
    })
  })

  it('follows the card language, not the interface language, also while it is open', async () => {
    const { choose, image } = await mountImage()
    await choose('SDY-006 (UR)')

    inEnglish()
    await flushPromises()

    expect(renderPrintingCard).toHaveBeenCalledTimes(3)
    expect(drawn()).toMatchObject({ name: 'Dark Magician', labelLocale: 'en', monsterTypeLine: 'Spellcaster/Normal' })
    expect(image().src).toBe('blob:drawing-3')
    expect(urls).toEqual(['blob:drawing-3'])
  })

  it('shows only the last of two quick choices and stops the first', async () => {
    const { choose, image } = await mountImage()
    const finish: Array<(blob: Blob) => void> = []
    renderPrintingCard.mockImplementation(() => new Promise(resolve => finish.push(resolve)))

    await choose('SDY-006 (UR)')
    await choose('LOB-005 (UR)')
    expect((renderPrintingCard.mock.calls[1]![1] as AbortSignal).aborted).toBe(true)

    finish[1]!(new Blob(['LOB']))
    finish[0]!(new Blob(['SDY']))
    await flushPromises()
    expect(image()).toEqual({ src: 'blob:drawing-2', alt: 'Dunkler Magier, Printing LOB-005' })
  })

  it('falls back to the scan when drawing fails, and tries again on request', async () => {
    const { wrapper, choose, image, status } = await mountImage()
    renderPrintingCard.mockRejectedValueOnce(new Error('artwork 502'))

    await choose('SDY-006 (UR)')
    expect(image()).toEqual({ src: STANDARD, alt: 'Dunkler Magier' })
    expect(status()).toBe('Dieses Printing lässt sich gerade nicht zeichnen. Du siehst das Standardbild.')

    const retry = wrapper.findAll('button').find(button => button.text() === 'Erneut versuchen')!
    await retry.trigger('click')
    await flushPromises()
    expect(image().src).toBe('blob:drawing-2')
    expect(wrapper.text()).not.toContain('Erneut versuchen')
    // The button is gone; the focus went to the select.
    expect(document.activeElement?.getAttribute('data-testid')).toBe('card-printing')
    // Its own URL, or it would wait for a hung request of the select's icon.
    expect(drawn().artwork).toMatch(/^\/api\/catalog\/artwork\/46986414\?retry=\d+$/)
  })

  it('tries again where no printing can be chosen, too', async () => {
    renderPrintingCard.mockRejectedValueOnce(new Error('artwork 502'))
    const { wrapper, select, image, status } = await mountImage({ variant: 'deck' })
    expect(select().exists()).toBe(false)
    expect(image().src).toBe(STANDARD)
    expect(status()).toBe('Diese Karte lässt sich gerade nicht zeichnen. Du siehst ein Ersatzbild.')

    await wrapper.findAll('button').find(button => button.text() === 'Erneut versuchen')!.trigger('click')
    await flushPromises()
    expect(image().src).toBe('blob:drawing-1')
    // Not lost with the button.
    expect(document.activeElement?.getAttribute('role')).toBe('status')
  })

  it('counts a broken picture from the cache as a failure, and draws anew on request', async () => {
    inEnglish()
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
    inEnglish()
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
      const { items, selected, image } = await mountImage(owning({ setCode: 'LOB-005', rarity: 'ur' }, { setCode: 'SDY-006', rarity: 'ur' }))

      expect(selected()).toBe('LOB-005 (UR)')
      expect(image()).toEqual({ src: 'blob:drawing-1', alt: 'Dunkler Magier, Printing LOB-005' })
      expect(items()).toHaveLength(4)
      // Not the standard image first.
      expect(renderPrintingCard).toHaveBeenCalledOnce()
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
      const { wrapper, selected } = await mountImage({ variant: 'inventory', ownedPrintings: null })
      expect(renderPrintingCard).not.toHaveBeenCalled()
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

  // ADR 0045
  describe('the look of the rarity', () => {
    const printings = [
      { setCode: 'SDY-006', setName: 'Starter Deck: Yugi', rarity: 'Ultra Rare', rarityKey: 'ur' },
      { setCode: 'LC01-EN004', setName: 'Legendary Collection', rarity: 'Super Rare', rarityKey: 'sr' },
      { setCode: 'LC01-EN004', setName: 'Legendary Collection', rarity: 'Secret Rare', rarityKey: 'scr' },
      { setCode: 'LEDD-ENA01', setName: 'Legendary Dragon Decks', rarity: 'Common', rarityKey: 'c' },
      { setCode: 'LC01-EN005', setName: 'Legendary Collection', rarity: 'New', rarityKey: null },
    ]
    const detail = cardDetail({}, { printings })

    it('comes after the plain card, and only for a printing whose rarity has one', async () => {
      const { choose, image, effect, wrapper } = await mountImage({ detail })
      expect(effect()).toBeNull()
      expect(prepareCardEffect).not.toHaveBeenCalled()

      let finish!: () => void
      prepareCardEffect.mockImplementationOnce(request => new Promise((resolve) => {
        finish = () => resolve(makeEffect(request))
      }))
      await choose('SDY-006 (UR)')
      expect(image().alt).toBe('Dunkler Magier, Printing SDY-006')
      expect(effect()).toBeNull()
      expect(wrapper.find('.foil').exists()).toBe(true)
      expect(wrapper.find('[aria-busy="true"]').exists()).toBe(false)

      finish()
      await flushPromises()
      expect(effect()).toEqual(['smooth', 'gold', 'SDY-006'])
      // Not the generic sheen as well.
      expect(wrapper.find('.foil').exists()).toBe(false)
      expect(image().alt).toBe('Dunkler Magier, Printing SDY-006')
      expect(wrapper.findAll('.card-effect > span').map(layer => layer.attributes('aria-hidden'))).toEqual(['true', 'true', 'true', 'true'])

      for (const plain of ['LEDD-ENA01 (C)', 'LC01-EN005', 'Standardbild']) {
        await choose(plain)
        expect(effect()).toBeNull()
        expect(effects).toEqual([])
      }
      expect(prepareCardEffect).toHaveBeenCalledOnce()
    })

    it('belongs to the drawing on show, also while the next one is drawn', async () => {
      const { choose, image, effect } = await mountImage({ detail })
      await choose('SDY-006 (UR)')

      let finish!: (blob: Blob) => void
      renderPrintingCard.mockReturnValueOnce(new Promise((resolve) => {
        finish = resolve
      }))
      await choose('LC01-EN004 (ScR)')
      expect(image().alt).toBe('Dunkler Magier, Printing SDY-006')
      expect(effect()).toEqual(['smooth', 'gold', 'SDY-006'])
      expect(effects).toEqual(['SDY-006'])

      finish(new Blob(['card']))
      await flushPromises()
      expect(image().alt).toBe('Dunkler Magier, Printing LC01-EN004')
      expect(effect()).toEqual(['secret', 'rainbow', 'LC01-EN004'])
      expect(effects).toEqual(['LC01-EN004'])
    })

    it('drops an effect that is no longer wanted', async () => {
      const { choose, effect, wrapper } = await mountImage({ detail })
      const pending: Array<() => void> = []
      prepareCardEffect.mockImplementation(request => new Promise((resolve) => {
        pending.push(() => resolve(makeEffect(request)))
      }))
      await choose('SDY-006 (UR)')
      await choose('LC01-EN004 (ScR)')
      expect((prepareCardEffect.mock.calls[0]![1] as AbortSignal).aborted).toBe(true)

      pending[1]!()
      pending[0]!()
      await flushPromises()
      expect(effect()).toEqual(['secret', 'rainbow', 'LC01-EN004'])
      expect(effects).toEqual(['LC01-EN004'])

      wrapper.unmount()
      expect(effects).toEqual([])
      expect(urls).toEqual([])
    })

    it('changes with the rarity of the same set code, without drawing the card again', async () => {
      const { choose, image, effect } = await mountImage({ detail })
      await choose('LC01-EN004 (SR)')
      expect(effect()).toEqual(['smooth', undefined, 'LC01-EN004'])
      const { src } = image()
      const drawings = renderPrintingCard.mock.calls.length

      await choose('LC01-EN004 (ScR)')
      expect(effect()).toEqual(['secret', 'rainbow', 'LC01-EN004'])
      expect(image().src).toBe(src)
      expect(renderPrintingCard).toHaveBeenCalledTimes(drawings)
      expect(effects).toEqual(['LC01-EN004'])
    })

    it('leaves the card plain when it can\'t be made or the browser lacks something', async () => {
      const { choose, image, effect, status } = await mountImage({ detail })
      prepareCardEffect.mockRejectedValueOnce(new Error('no canvas'))
      await choose('SDY-006 (UR)')
      expect(image().alt).toBe('Dunkler Magier, Printing SDY-006')
      expect(effect()).toBeNull()
      expect(status()).toBe('')

      cardEffectsSupported.mockReturnValue(false)
      await choose('LC01-EN004 (ScR)')
      expect(image().alt).toBe('Dunkler Magier, Printing LC01-EN004')
      expect(effect()).toBeNull()
    })

    it('has none on the image that stands in for a failed drawing', async () => {
      const { choose, image, effect } = await mountImage({ detail })
      await choose('SDY-006 (UR)')
      renderPrintingCard.mockRejectedValueOnce(new Error('artwork 502'))
      await choose('LC01-EN004 (ScR)')
      expect(image().src).toBe(STANDARD)
      expect(effect()).toBeNull()
      expect(effects).toEqual([])
    })

    it('shows the owned rarity, also one the catalog doesn\'t list', async () => {
      const { effect } = await mountImage({ detail, variant: 'inventory', ownedPrintings: [{ setCode: 'LOB-005', rarity: 'utr', focused: true }] })
      expect(effect()).toEqual(['ultimate', 'gold', 'LOB-005'])
    })
  })

  // ADR 0046
  describe('extended art', () => {
    const EXTENDED = cardDetail({}, {
      printings: [
        { setCode: 'RA05-EN141', setName: 'Rarity Collection 5', rarity: 'Ultra Rare', rarityKey: 'ur' },
        { setCode: 'MAMS-EN001', setName: 'Magnificent Maestros', rarity: 'Ultra Rare', rarityKey: 'ur' },
        { setCode: 'MAMS-EN001', setName: 'Magnificent Maestros', rarity: 'Grand Master Rare', rarityKey: 'gmr' },
        { setCode: 'SDY-006', setName: 'Starter Deck: Yugi', rarity: 'Ultra Rare', rarityKey: 'ur' },
      ],
    })
    const HINT = 'nachgebildet aus dem normalen Artwork'

    it('is drawn where the printing always has it, with a note', async () => {
      const { wrapper, choose } = await mountImage({ detail: EXTENDED })
      expect(drawn()).not.toHaveProperty('extended')

      for (const [label, border] of [['RA05-EN141 (UR)', 'plain'], ['MAMS-EN001 (GMR)', 'hieroglyphs']] as const) {
        await choose(label)
        expect(drawn().extended, label).toBe(border)
        expect(wrapper.find('.card-effect').attributes()).toHaveProperty('data-extended')
        expect(wrapper.text()).toContain(HINT)
        expect(wrapper.find('[role="switch"]').exists()).toBe(false)
      }

      await choose('SDY-006 (UR)')
      expect(drawn()).not.toHaveProperty('extended')
      expect(wrapper.find('.card-effect').attributes()).not.toHaveProperty('data-extended')
      expect(wrapper.text()).not.toContain(HINT)
    })

    it('is a choice where both exist: the normal artwork first, also when the printing is chosen again', async () => {
      const { wrapper, choose } = await mountImage({ detail: EXTENDED })
      const toggle = () => wrapper.find('[role="switch"]')
      await choose('MAMS-EN001 (UR)')
      expect(drawn()).not.toHaveProperty('extended')
      expect(wrapper.text()).toContain('Extended Art')
      expect(wrapper.text()).not.toContain(HINT)

      await toggle().trigger('click')
      await flushPromises()
      expect(drawn()).toMatchObject({ cardNumber: 'MAMS-EN001', extended: 'plain' })
      expect(wrapper.text()).toContain(HINT)

      await toggle().trigger('click')
      await flushPromises()
      expect(drawn()).not.toHaveProperty('extended')

      // Another printing in between.
      await toggle().trigger('click')
      await flushPromises()
      await choose('SDY-006 (UR)')
      expect(toggle().exists()).toBe(false)
      await choose('MAMS-EN001 (UR)')
      expect(toggle().attributes('aria-checked')).toBe('false')
      expect(drawn()).toMatchObject({ cardNumber: 'MAMS-EN001' })
      expect(drawn()).not.toHaveProperty('extended')
    })

    it('inventory: the owned copies have it too', async () => {
      const { wrapper } = await mountImage({ variant: 'inventory', ownedPrintings: [{ setCode: 'RA05-EN141', rarity: 'str', focused: true }] })
      expect(drawn()).toMatchObject({ cardNumber: 'RA05-EN141', extended: 'plain' })
      expect(wrapper.text()).toContain(HINT)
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

    it('catalog, German: stays German with every artwork, and back on the standard image', async () => {
      const { wrapper, choose, image } = await mountImage(several([{ setCode: 'LOB-005', rarity: 'ur', artworkId: null }]))
      expect(drawn()).toMatchObject({ cardNumber: 'LOB-005', artwork: '/api/catalog/artwork/46986414' })

      await thumbs(wrapper)[1]!.trigger('click')
      await flushPromises()
      expect(drawn()).toMatchObject({ name: 'Dunkler Magier', cardNumber: 'LOB-005', artwork: `/api/catalog/artwork/${ALT}` })
      await choose('Standardbild')
      expect(drawn()).toMatchObject({ name: 'Dunkler Magier', cardNumber: '', artwork: `/api/catalog/artwork/${ALT}` })
      await thumbs(wrapper)[2]!.trigger('click')
      await flushPromises()
      expect(drawn()).toMatchObject({ name: 'Dunkler Magier', cardNumber: '', artwork: `/api/catalog/artwork/${ALT_2}` })
      expect(image()).toEqual({ src: 'blob:drawing-4', alt: 'Dunkler Magier' })
      // Each its own entry in the browser cache.
      const { detail } = several()
      const key = (artworkId: number, setCode: string) =>
        renderCacheKey(46986414, toPrintingCardData(detail, { setCode, artworkId, locale: 'de', label: () => null })!)
      expect(new Set([key(ALT, ''), key(ALT_2, ''), key(ALT, 'LOB-005')]).size).toBe(3)
    })

    it('catalog, English: the picker changes the scan and the drawn printing', async () => {
      inEnglish()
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
        const { wrapper } = await mountImage(props)
        expect(thumbs(wrapper)).toEqual([])
        expect(drawn().artwork).toBe('/api/catalog/artwork/46986414')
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
      expect(image()).toEqual({ src: 'blob:drawing-2', alt: 'Dunkler Magier' })
      expect(drawn()).toMatchObject({ cardNumber: '', artwork: `/api/catalog/artwork/${ALT_2}` })
    })

    // Fabian's report: only the artwork changed, and "Standardbild" was chosen.
    // Each entry is [set code, artwork]; one on show is edited.
    describe('inventory: keeps showing the entry that is edited', () => {
      type Entry = [setCode: string | null, artworkId: number | null]
      const standard = 46986414
      it.each<[string, Entry[], Entry, index?: number]>([
        ['its artwork, next to copies of which nothing is known', [['SDY-006', ALT], [null, null]], ['SDY-006', null]],
        ['its artwork, next to copies known only by theirs', [['SDY-006', null], [null, ALT]], ['SDY-006', ALT_2]],
        ['its artwork, to one another entry has', [['SDY-006', ALT], ['SDY-006', null], ['SDY-006', ALT_2]], ['SDY-006', ALT_2]],
        ['its printing, to one another entry has', [['SDY-006', null], ['LC01-EN005', null], ['LOB-005', null]], ['LOB-005', null]],
        ['its artwork, back to the standard one', [[null, ALT], ['SDY-006', null]], [null, null]],
        ['its artwork, without a printing', [[null, ALT], ['SDY-006', null], [null, ALT_2]], [null, ALT_2]],
        ['its printing, to none', [['LOB-005', null], ['SDY-006', null]], [null, null]],
        ['its first printing, next to another one of which nothing is known', [[null, null], [null, null]], ['SDY-006', null], 1],
        ['its first artwork, next to another one of which nothing is known', [[null, null], [null, null]], [null, ALT], 1],
        ['its printing, to none, next to another one with that printing', [['LOB-005', null], ['LOB-005', null]], [null, null], 1],
      ])('%s', async (_name, entries, edited, index = 0) => {
        const owned = (list: Entry[], opened: boolean) => list.map(([setCode, artworkId], row) =>
          ({ setCode, rarity: setCode && 'ur', artworkId, rowIds: [`row-${row}`], focused: opened && row === index }))
        // Opened from the entry's row, and from the gallery, where the server
        // lists it first.
        for (const opened of [true, false]) {
          const ownedPrintings = owned(entries, opened)
          const { wrapper } = await mountImage({
            ...several(ownedPrintings.map(({ setCode, rarity, artworkId }) => ({ setCode, rarity, artworkId }))),
            variant: 'inventory',
            ownedPrintings,
          })
          const shows = ([setCode, artworkId]: Entry) => expect(drawn())
            .toMatchObject({ cardNumber: setCode ?? '', artwork: `/api/catalog/artwork/${artworkId ?? standard}` })
          shows(entries[index]!)

          await wrapper.setProps({ ownedPrintings: owned(entries.map((entry, row) => row === index ? edited : entry), opened) })
          await flushPromises()
          shows(edited)
          wrapper.unmount()
        }
      })

      it('also after the user chose the standard image', async () => {
        const plain = { ...PLAIN, rowIds: ['plain'] }
        const sdy = { ...SDY, rowIds: ['sdy'], focused: true }
        const { wrapper, choose } = await mountImage(inventory(sdy, plain))
        await choose('Standardbild')
        await wrapper.setProps({ ownedPrintings: [sdy, { ...plain, artworkId: ALT }] })
        await flushPromises()
        expect(drawn()).toMatchObject({ cardNumber: '', artwork: `/api/catalog/artwork/${ALT}` })
      })
    })

    it('inventory: an entry without a printing shows its own artwork, also the standard one next to a picked one', async () => {
      inEnglish()
      const standard = await mountImage(inventory({ ...PLAIN, focused: true }, { ...SDY, artworkId: ALT }))
      expect(standard.image().src).toBe(STANDARD)
      expect(renderPrintingCard).not.toHaveBeenCalled()

      const picked = await mountImage(inventory(PLAIN, { ...PLAIN, artworkId: ALT, focused: true }))
      expect(picked.image().src).toBe(scan(ALT))
    })

    it('inventory: follows the opened entry when its artwork changes, not another one', async () => {
      inEnglish()
      const opened = { ...PLAIN, rowIds: ['opened'], focused: true }
      const other = { ...PLAIN, rowIds: ['other'], artworkId: ALT_2 }
      const { wrapper, image } = await mountImage(inventory(opened))
      expect(image().src).toBe(STANDARD)

      await wrapper.setProps({ ownedPrintings: [{ ...opened, artworkId: ALT }] })
      expect(image().src).toBe(scan(ALT))
      await wrapper.setProps({ ownedPrintings: [opened, other] })
      expect(image().src).toBe(STANDARD)
      await wrapper.setProps({ ownedPrintings: [{ ...opened, artworkId: ALT }, other] })
      expect(image().src).toBe(scan(ALT))
    })

    it('inventory: keeps the image it was opened with until the entries are there', async () => {
      const { image, wrapper } = await mountImage({ ...inventory(), ownedPrintings: null, src: scan(ALT), artworkId: ALT })
      expect(image().src).toBe(scan(ALT))
      expect(renderPrintingCard).not.toHaveBeenCalled()

      // The last copy is gone.
      await wrapper.setProps({ ownedPrintings: [] })
      await flushPromises()
      expect(drawn()).toMatchObject({ cardNumber: '', artwork: `/api/catalog/artwork/${ALT}` })
    })

    it('shows the standard image for an artwork the catalog no longer lists', async () => {
      const { image, select } = await mountImage(inventory({ ...PLAIN, artworkId: 1, focused: true }))
      expect(image().src).toBe('blob:drawing-1')
      expect(drawn().artwork).toBe('/api/catalog/artwork/46986414')
      expect(select().exists()).toBe(false)
    })
  })

  it.each([
    ['in the deck editor', { variant: 'deck' }],
    ['in the inventory without a known set code', { variant: 'inventory' }],
    ['for a card without printings', { detail: cardDetail({}, { printings: [] }) }],
  ])('has no choice %s, and draws the card without a set code', async (_name, props) => {
    const { select, image } = await mountImage(props)

    expect(select().exists()).toBe(false)
    expect(image()).toEqual({ src: 'blob:drawing-1', alt: 'Dunkler Magier' })
    expect(drawn()).toMatchObject({ name: 'Dunkler Magier', cardNumber: '' })

    inEnglish()
    await flushPromises()
    expect(image().src).toBe(STANDARD)
    expect(renderPrintingCard).toHaveBeenCalledOnce()
  })

  it.each([
    ['for a monster without a type line', { detail: cardDetail({ typeLine: null }) }],
    ['for a Skill Card', { detail: cardDetail({ type: 'Skill Card', frameType: 'skill' }) }],
    ['while the card loads', { detail: null }],
  ])('has no choice %s', async (_name, props) => {
    const { select, image } = await mountImage(props)

    expect(select().exists()).toBe(false)
    expect(image().src).toBe(STANDARD)
    expect(renderPrintingCard).not.toHaveBeenCalled()
  })
})
