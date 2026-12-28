import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount } from '@vue/test-utils'
import { mountSuspended, mockNuxtImport } from '@nuxt/test-utils/runtime'
import { DecksDeckFormModal, UDropdownMenu, USelect } from '#components'
import DecksPage from '~/pages/decks/index.vue'
import { optionLabels, selectWithOption } from './fixtures/select-wrapper'
import type { DeckBreakdownGroup } from '~~/shared/deck-breakdown'
import type { DeckCover } from '~~/shared/deck-cover'
import { setTestLocale } from './fixtures/locale'
import { mountAtRoute } from './fixtures/route'

afterEach(() => setTestLocale('de'))

// mountSuspended never unmounts; a later locale switch would re-render every earlier mount (#104).
enableAutoUnmount(afterEach)

interface DeckListItem {
  id: string
  name: string
  description: string | null
  mainCount: number
  extraCount: number
  sideCount: number
  cardCount: number
  complete: boolean
  missingCount: number
  physical?: boolean
  inOtherDecksCount?: number
  formatId: string | null
  formatName: string | null
  legal: boolean | null
  cover: DeckCover | null
  breakdown?: DeckBreakdownGroup[]
  createdAt: string
  updatedAt: string
}

// The global auth middleware would bounce `route: '/decks?new=1'` to /login
// without a session — stub it so the page sees its own query.
vi.mock('~/utils/session', () => ({
  getAuthSession: vi.fn(() => Promise.resolve({ session: {}, user: { email: 'fabian@example.com', name: 'Fabian Meyer' } })),
}))

const state = vi.hoisted(() => ({
  decks: { items: [] as DeckListItem[], total: 0, page: 1, pageSize: 20 },
  formats: { items: [{ id: 'tcg-advanced', name: 'TCG Advanced', isBuiltin: true }] },
}))

const toastAdd = vi.hoisted(() => vi.fn())
mockNuxtImport('useToast', () => () => ({ add: toastAdd }))

mockNuxtImport('useFetch', () => {
  return (url: string | (() => string)) => {
    const resolvedUrl = typeof url === 'function' ? url() : url
    if (resolvedUrl === '/api/decks') {
      return { data: ref(state.decks), pending: ref(false), error: ref(null), refresh: vi.fn() }
    }
    if (resolvedUrl === '/api/formats') {
      return { data: ref(state.formats), pending: ref(false), error: ref(null), refresh: vi.fn() }
    }
    return { data: ref(null), pending: ref(false), error: ref(null), refresh: vi.fn() }
  }
})

function deck(overrides: Partial<DeckListItem> = {}): DeckListItem {
  return {
    id: 'deck-1',
    name: 'Test Deck',
    description: null,
    mainCount: 40,
    extraCount: 1,
    sideCount: 0,
    cardCount: 41,
    complete: true,
    missingCount: 0,
    formatId: null,
    formatName: null,
    legal: null,
    cover: {
      catalogCardId: 46986414,
      name: 'Dark Magician',
      nameDe: null,
      imageSmall: 'https://images.example/cards_small/46986414.jpg',
      imageDe: null,
      imageLarge: 'https://images.example/cards/46986414.jpg',
    },
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-02T00:00:00.000Z',
    ...overrides,
  }
}

describe('decks page', () => {
  it('renders the search field, sort select, and a create button', async () => {
    state.decks = { items: [deck()], total: 1, page: 1, pageSize: 20 }

    const component = await mountSuspended(DecksPage)

    expect(component.find('input[aria-label="Decks durchsuchen"]').exists()).toBe(true)
    expect(component.find('[aria-label="Sortierung"]').exists()).toBe(true)
    expect(component.text()).toContain('Neues Deck')
    expect(component.text()).toContain('1 Deck')
  })

  it('has no entry point into the assistant (ADR 0021)', async () => {
    state.decks = { items: [], total: 0, page: 1, pageSize: 20 }

    const component = await mountSuspended(DecksPage)

    expect(component.find('a[href^="/assistant"]').exists()).toBe(false)
    expect(component.text()).not.toContain('Mit KI')
  })

  it('shows per-section counts and a completeness badge per deck', async () => {
    state.decks = {
      items: [
        deck({ id: 'deck-1', name: 'Vollständiges Deck', mainCount: 40, extraCount: 15, sideCount: 15, cardCount: 70 }),
        deck({
          id: 'deck-2',
          name: 'Unvollständiges Deck',
          mainCount: 3,
          extraCount: 1,
          sideCount: 0,
          cardCount: 4,
          complete: false,
          missingCount: 1,
        }),
        deck({
          id: 'deck-3',
          name: 'Sehr unvollständig',
          complete: false,
          missingCount: 4,
        }),
        deck({
          id: 'deck-4',
          name: 'Leeres Deck',
          mainCount: 0,
          extraCount: 0,
          sideCount: 0,
          cardCount: 0,
          complete: false,
          missingCount: 0,
        }),
      ],
      total: 4,
      page: 1,
      pageSize: 20,
    }

    const component = await mountSuspended(DecksPage)
    const text = component.text()

    expect(text).toContain('Vollständiges Deck')
    expect(text).toContain('Main')
    expect(text).toContain('Extra')
    expect(text).toContain('Side')
    expect(text).toContain('70 Karten')

    expect(text).toContain('Alle Karten im Besitz')
    expect(text).toContain('1 fehlt im Besitz')
    expect(text).toContain('4 fehlen im Besitz')
    // An empty deck is neither "complete" nor missing anything.
    expect(text).toContain('Leer')

    // Each deck links into its editor.
    const links = component.findAll('a').map(link => link.attributes('href'))
    expect(links).toContain('/decks/deck-2')
  })

  it('shows not owned in red and in other decks in amber for a physical deck, and a Virtual badge (#184)', async () => {
    state.decks = {
      items: [
        deck({ id: 'deck-1', name: 'Beides', complete: false, missingCount: 1, inOtherDecksCount: 5 }),
        deck({ id: 'deck-2', name: 'Nur Amber', complete: false, missingCount: 0, inOtherDecksCount: 3 }),
        deck({ id: 'deck-3', name: 'Komplett', physical: true, inOtherDecksCount: 0 }),
        deck({ id: 'deck-4', name: 'Virtuell', physical: false, complete: false, missingCount: 0, inOtherDecksCount: 0 }),
      ],
      total: 4,
      page: 1,
      pageSize: 20,
    }

    const component = await mountSuspended(DecksPage)
    const tile = (name: string) => component.findAll('li').find(item => item.text().includes(name))!
    const pills = (name: string) => tile(name).findAll('[data-status]').map(pill => [pill.attributes('data-status'), pill.text()])

    expect(pills('Beides')).toEqual([['missing', '1 fehlt im Besitz'], ['inOtherDecks', '5 in anderen Decks']])
    expect(tile('Beides').find('[data-status="missing"]').classes().join(' ')).toContain('text-error')
    expect(tile('Beides').find('[data-status="inOtherDecks"]').classes().join(' ')).toContain('text-warning')
    expect(pills('Nur Amber')).toEqual([['inOtherDecks', '3 in anderen Decks']])
    expect(pills('Komplett')).toEqual([['complete', 'Alle Karten im Besitz']])
    expect(tile('Komplett').find('[data-status="complete"]').classes().join(' ')).toContain('text-success')
    expect(pills('Virtuell')).toEqual([['virtual', 'Virtuell']])
    expect(tile('Virtuell').text()).not.toContain('Besitz')
  })

  it('says in the menu and a toast that a duplicate starts virtual (#184)', async () => {
    state.decks = { items: [deck()], total: 1, page: 1, pageSize: 20 }
    toastAdd.mockClear()
    const fetchMock = vi.fn((url: string) => Promise.resolve(url.endsWith('/duplicate') ? { id: 'deck-copy' } : {}))
    vi.stubGlobal('$fetch', fetchMock)

    try {
      const component = await mountSuspended(DecksPage)
      const menu = component.findComponent(UDropdownMenu) as unknown as { props: (key: string) => unknown }
      const items = (menu.props('items') as Array<Array<{ label: string, description?: string, onSelect: () => Promise<void> }>>).flat()
      const duplicate = items.find(item => item.label === 'Duplizieren')!
      expect(duplicate.description).toBe('Die Kopie startet virtuell')

      await duplicate.onSelect()

      expect(fetchMock).toHaveBeenCalledWith('/api/decks/deck-1/duplicate', { method: 'POST', body: { name: 'Test Deck (Kopie)' } })
      expect(toastAdd).toHaveBeenCalledWith(expect.objectContaining({
        title: 'Deck dupliziert',
        description: 'Die Kopie ist virtuell: Sie hält keine Karten, bis du sie im Deckbuilder auf Physisch stellst.',
        icon: 'i-lucide-cloud',
        actions: [expect.objectContaining({ label: 'Kopie öffnen' })],
      }))
    }
    finally {
      vi.unstubAllGlobals()
    }
  })

  it('shows the availability pills and the Virtual badge in English (#184)', async () => {
    state.decks = {
      items: [
        deck({ id: 'deck-1', name: 'Both', complete: false, missingCount: 2, inOtherDecksCount: 1 }),
        deck({ id: 'deck-2', name: 'Virtual one', physical: false, complete: false }),
      ],
      total: 2,
      page: 1,
      pageSize: 20,
    }
    await setTestLocale('en')

    const text = (await mountSuspended(DecksPage)).text()

    expect(text).toContain('2 cards not owned')
    expect(text).toContain('1 card in other decks')
    expect(text).toContain('Virtual')
  })

  it('shows the cover card on each deck tile, and an "Leer" placeholder for a deck without one (#29)', async () => {
    state.decks = {
      items: [
        deck(),
        deck({ id: 'deck-2', name: 'Leeres Deck', mainCount: 0, extraCount: 0, cardCount: 0, cover: null }),
      ],
      total: 2,
      page: 1,
      pageSize: 20,
    }

    const component = await mountSuspended(DecksPage)

    const cover = component.find('img[src="https://images.example/cards_small/46986414.jpg"]')
    expect(cover.exists()).toBe(true)
    expect(cover.attributes('alt')).toBe('Dark Magician')
    // The cover is decorative and no longer a link: the stretched deck name
    // link covers the whole tile (#134).
    expect(cover.element.closest('a')).toBeNull()
    expect(cover.element.closest('[aria-hidden="true"]')).not.toBeNull()

    expect(component.find('[role="img"][aria-label="Leeres Deck: Leer"]').exists()).toBe(true)
  })

  it('makes the whole deck tile one link; the options menu sits outside it (#134)', async () => {
    state.decks = {
      items: [
        deck(),
        deck({ id: 'deck-2', name: 'Leeres Deck', mainCount: 0, extraCount: 0, cardCount: 0, cover: null }),
      ],
      total: 2,
      page: 1,
      pageSize: 20,
    }

    const component = await mountSuspended(DecksPage)
    const tiles = component.findAll('li')
    expect(tiles).toHaveLength(2)

    for (const [index, tile] of tiles.entries()) {
      const { id, name } = state.decks.items[index]!
      const links = tile.findAll('a')
      expect(links).toHaveLength(1)
      expect(links[0]!.attributes('href')).toBe(`/decks/${id}`)
      expect(links[0]!.classes()).toContain('stretched-link')

      const options = tile.find(`button[aria-label="Optionen für ${name}"]`)
      expect(options.exists()).toBe(true)
      expect(options.classes()).toContain('z-10')
      expect(links[0]!.element.contains(options.element)).toBe(false)
    }
  })

  it('shows the compact card-kind chips on a tile that has them (#148)', async () => {
    state.decks = {
      items: [
        deck({
          breakdown: [
            { section: 'main', kinds: [{ kind: 'normal', count: 3 }, { kind: 'effect', count: 12 }] },
            { section: 'extra', kinds: [{ kind: 'synchro', count: 1 }] },
          ],
        }),
        deck({ id: 'deck-2', name: 'Ohne Aufschlüsselung' }),
      ],
      total: 2,
      page: 1,
      pageSize: 20,
    }

    const component = await mountSuspended(DecksPage)
    const [withKinds, withoutKinds] = component.findAll('ul > li').filter(li => li.find('a.stretched-link').exists())

    const chips = withKinds!.find('ul[aria-label="Kartenarten im Main und Extra Deck"]')
    expect(chips.exists()).toBe(true)
    // Seen: "3 Normal"; read aloud: "3 Normale Monster". Main kinds first, then Extra.
    expect(chips.findAll('li').map(li => li.find('span.tabular-nums').text())).toEqual(['3 Normal', '12 Effekt', '1 Synchro'])
    expect(chips.findAll('li .sr-only').map(span => span.text())).toEqual(['3 Normale Monster', '12 Effektmonster', '1 Synchro'])
    expect(chips.find('li[data-kind="synchro"]').attributes('data-frame')).toBe('synchro')

    expect(withoutKinds!.find('[data-testid="deck-breakdown"]').exists()).toBe(false)
  })

  it('shows the empty state when the user has no decks', async () => {
    state.decks = { items: [], total: 0, page: 1, pageSize: 20 }

    const component = await mountSuspended(DecksPage)

    expect(component.text()).toContain('Noch keine Decks')
    expect(component.text()).not.toContain('Keine Decks gefunden')
  })
})

describe('decks page rule formats', () => {
  it('shows the format name and its legality badge', async () => {
    state.decks = {
      items: [
        deck({ id: 'deck-1', name: 'Legales Deck', formatId: 'tcg-advanced', formatName: 'TCG Advanced', legal: true }),
        deck({ id: 'deck-2', name: 'Illegales Deck', formatId: 'own-1', formatName: 'Nur alte Karten', legal: false }),
        deck({ id: 'deck-3', name: 'Formatloses Deck' }),
      ],
      total: 3,
      page: 1,
      pageSize: 20,
    }

    const component = await mountSuspended(DecksPage)
    const text = component.text()

    expect(text).toContain('TCG Advanced')
    expect(text).toContain('Nur alte Karten')
    expect(text).toContain('Legal')
    expect(text).toContain('Nicht legal')

    const cards = component.findAll('li').filter(item => item.text().includes('Formatloses Deck'))
    expect(cards).toHaveLength(1)
    expect(cards[0]!.text()).not.toContain('Legal')
  })

  it('offers a format filter built from the available formats', async () => {
    state.decks = { items: [deck()], total: 1, page: 1, pageSize: 20 }

    const component = await mountSuspended(DecksPage)

    const formatSelect = selectWithOption(component.findAllComponents(USelect), '__all_formats__')

    expect(formatSelect).toBeTruthy()
    expect(optionLabels(formatSelect!)).toEqual([
      'Alle Formate',
      'Ohne Format',
      'TCG Advanced',
    ])
  })

  it('opens the create modal straight away for /decks?new=1', async () => {
    state.decks = { items: [deck()], total: 1, page: 1, pageSize: 20 }

    const component = await mountAtRoute(DecksPage, '/decks?new=1')
    await nextTick()

    const modal = component.findComponent(DecksDeckFormModal)
    expect(modal.props('open')).toBe(true)
    expect(modal.props('initialValues')).toBeNull()
  })

  it('keeps the create modal closed without the query flag', async () => {
    state.decks = { items: [deck()], total: 1, page: 1, pageSize: 20 }

    const component = await mountSuspended(DecksPage, { route: '/decks' })
    await nextTick()

    expect(component.findComponent(DecksDeckFormModal).props('open')).toBe(false)
  })
})

describe('deck form modal', () => {
  it('ties the empty-name error to the name field', async () => {
    document.body.innerHTML = ''
    await mountSuspended(DecksDeckFormModal, {
      props: { open: true, initialValues: null },
    })

    document.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }))
    await nextTick()

    const input = document.querySelector<HTMLInputElement>('input[aria-label="Deckname"]')!
    expect(input.getAttribute('aria-invalid')).toBe('true')
    const describedBy = input.getAttribute('aria-describedby')!.split(' ')
    const messages = describedBy.map(id => document.getElementById(id)?.textContent?.trim())
    expect(messages).toContain('Bitte einen Namen angeben.')
    // Server errors keep their own live region; nothing to announce yet.
    expect(document.querySelector('[role="alert"]')).toBeNull()
  })
})

describe('decks page in English', () => {
  it('renders the list, badges and built-in format names in English', async () => {
    state.decks = {
      items: [
        deck({ id: 'deck-1', name: 'Legal deck', formatId: 'unlimited', formatName: 'No banlist', legal: true }),
        deck({ id: 'deck-2', name: 'Missing cards', complete: false, missingCount: 2, formatId: 'own-1', formatName: 'Nur alte Karten', legal: false }),
        deck({ id: 'deck-3', name: 'Empty deck', mainCount: 0, extraCount: 0, cardCount: 0, cover: null }),
      ],
      total: 3,
      page: 1,
      pageSize: 20,
    }
    state.formats = { items: [{ id: 'tcg-advanced', name: 'TCG Advanced', isBuiltin: true }, { id: 'unlimited', name: 'No banlist', isBuiltin: true }] }
    await setTestLocale('en')

    const component = await mountSuspended(DecksPage)
    const text = component.text()

    expect(component.find('h1').text()).toBe('Decks')
    expect(text).toContain('3 decks')
    expect(text).toContain('New deck')
    expect(text).not.toContain('with AI')
    expect(text).toContain('All cards owned')
    expect(text).toContain('2 cards not owned')
    expect(text).toContain('No banlist')
    expect(text).toContain('Nur alte Karten')
    expect(text).toContain('Not legal')
    expect(text).toContain('41 cards')
    expect(text).toContain('Empty')
    expect(component.find('input[aria-label="Search decks"]').exists()).toBe(true)
    expect(component.find('[aria-label="Options for Legal deck"]').exists()).toBe(true)
    expect(text).not.toMatch(/\d Karten|Besitz|Leer|Ohne Banliste|Neues Deck/)

    const formatSelect = selectWithOption(component.findAllComponents(USelect), '__all_formats__')
    expect(optionLabels(formatSelect!)).toEqual(['All formats', 'No format', 'No banlist', 'TCG Advanced'])
    state.formats = { items: [{ id: 'tcg-advanced', name: 'TCG Advanced', isBuiltin: true }] }
  })

  it('shows a built-in format stored in English with its German name in German mode', async () => {
    state.decks = {
      items: [deck({ id: 'deck-1', name: 'Legal deck', formatId: 'unlimited', formatName: 'No banlist', legal: true })],
      total: 1,
      page: 1,
      pageSize: 20,
    }

    const component = await mountSuspended(DecksPage)

    expect(component.text()).toContain('Ohne Banliste')
    expect(component.text()).not.toContain('No banlist')
  })
})
