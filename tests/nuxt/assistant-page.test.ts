import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { DOMWrapper } from '@vue/test-utils'
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import AssistantConversationPage from '~/pages/assistant/[id].vue'
import AssistantIndexPage from '~/pages/assistant/index.vue'
import AssistantComposer from '~/components/assistant/Composer.vue'
import type {
  AssistantConversationListItem,
  AssistantConversationSummary,
  AssistantStatus,
} from '~~/shared/assistant-chat'
import type { AssistantUIMessage } from '~~/shared/assistant-ui'
import { mountInApp } from './fixtures/app'
import { setTestLocale } from './fixtures/locale'
import { blockedBudget, conversationSummary, pendingAction, postedBody, searchConversation, textAnswer, uiStreamResponse, usageBudget } from './fixtures/assistant-ui'

function fakeStatus(overrides: Partial<AssistantStatus> = {}): AssistantStatus {
  return { enabled: true, provider: 'fake', model: 'fake', chat: true, vision: true, visionModel: null, ...overrides }
}

const DISABLED_STATUS: AssistantStatus = { enabled: false, provider: null, model: null, chat: false, vision: false, visionModel: null }

const state = vi.hoisted(() => ({
  status: null as AssistantStatus | null,
  conversations: { items: [] as AssistantConversationListItem[] },
  query: {} as Record<string, string>,
}))

const navigateToMock = vi.hoisted(() => vi.fn())

mockNuxtImport('navigateTo', () => navigateToMock)
// There is no router view around a page mounted on its own: `goTo` calls its leave guards.
const leaveGuards = vi.hoisted(() => [] as Array<(to: unknown) => void>)
mockNuxtImport('onBeforeRouteLeave', () => (guard: (to: unknown) => void) => {
  leaveGuards.push(guard)
})
vi.mock('~/utils/session', () => ({
  getAuthSession: vi.fn(() => Promise.resolve({ session: {}, user: { email: 'a@example.com', name: 'A' } })),
}))

mockNuxtImport('useFetch', () => {
  return (url: string | (() => string)) => {
    const resolvedUrl = typeof url === 'function' ? url() : url

    if (resolvedUrl === '/api/assistant/status') {
      return { data: ref(state.status), pending: ref(false), error: ref(null), refresh: vi.fn() }
    }
    if (resolvedUrl === '/api/assistant/chat') {
      return { data: ref(state.conversations), pending: ref(false), error: ref(null), refresh: vi.fn() }
    }
    return { data: ref(null), pending: ref(false), error: ref(null), refresh: vi.fn() }
  }
})

mockNuxtImport('useRoute', () => {
  return () => ({ path: '/assistant/conv-1', params: { id: 'conv-1' }, query: state.query })
})

function findButton(component: Awaited<ReturnType<typeof mountInApp>>, label: string) {
  return component.findAll('button').find((button: DOMWrapper<Element>) => button.text().includes(label) || button.attributes('aria-label') === label)
}

/** `$fetch` answering `GET …/messages` with this conversation, and `extra` for anything else. */
function stubConversation(conversation: AssistantConversationSummary, messages: AssistantUIMessage[], extra: (url: string, options?: { method?: string }) => unknown = () => null) {
  const fetchMock = vi.fn((url: string, options?: { method?: string }) => {
    if (url === '/api/assistant/chat/conv-1/messages') {
      return Promise.resolve({ conversation, messages })
    }
    return Promise.resolve(extra(url, options))
  })
  vi.stubGlobal('$fetch', fetchMock)
  return fetchMock
}

afterEach(async () => {
  await setTestLocale('de')
  vi.unstubAllGlobals()
  // Shared state (`useAssistantUsage`).
  clearNuxtState('assistant-usage')
  clearAssistantHandoff()
  leaveGuards.length = 0
  state.status = fakeStatus()
  state.conversations = { items: [] }
  state.query = {}
  navigateToMock.mockReset()
  vi.restoreAllMocks()
})

// mountSuspended never unmounts; a later locale switch would re-render every earlier mount (#104).
enableAutoUnmount(afterEach)

/** Spies on the router's `replace` (dropping `?prompt=`) without navigating. */
function spyOnReplace() {
  return vi.spyOn(useRouter(), 'replace').mockResolvedValue(undefined)
}

state.status = fakeStatus()

describe('assistant chat page', () => {
  it('shows a configuration notice and no thread when the assistant is disabled', async () => {
    state.status = DISABLED_STATUS
    vi.stubGlobal('$fetch', vi.fn(() => Promise.resolve(null)))

    const component = await mountInApp(AssistantConversationPage)
    await flushPromises()

    expect(component.text()).toContain('Assistent nicht verfügbar')
    // A user-facing notice — no operator env var names.
    expect(component.html()).not.toContain('NUXT_')
    expect(component.html()).not.toContain('API_KEY')
    expect(component.find('textarea').exists()).toBe(false)
  })

  it('shows the title as a visible heading and no deck link, even for an old \'Deck: …\' title', async () => {
    stubConversation(conversationSummary({ title: 'Deck: Magier' }), [])

    const component = await mountInApp(AssistantConversationPage)
    await flushPromises()

    const header = component.find('header')
    const heading = header.find('h1')
    expect(heading.text()).toBe('Deck: Magier')
    expect(heading.classes()).not.toContain('sr-only')
    expect(header.find('a[href^="/decks/"]').exists()).toBe(false)
  })

  it('shows the empty-thread hint', async () => {
    stubConversation(conversationSummary(), [])

    const component = await mountInApp(AssistantConversationPage)
    await flushPromises()

    expect(component.text()).toContain('Noch keine Nachrichten')
  })

  it('ignores ?intent= — the composer starts empty', async () => {
    state.query = { intent: 'edit-deck' }
    stubConversation(conversationSummary(), [])
    const streamFetch = vi.fn()
    vi.stubGlobal('fetch', streamFetch)

    const component = await mountInApp(AssistantConversationPage)
    await flushPromises()

    expect((component.find('textarea').element as HTMLTextAreaElement).value).toBe('')
    // Nothing was sent: no stream request.
    expect(streamFetch).not.toHaveBeenCalled()
  })

  it('sends a ?prompt= example once the conversation is loaded, and drops it from the URL', async () => {
    state.query = { prompt: 'Welche Karten habe ich von Blue-Eyes?' }
    stubConversation(conversationSummary(), [])
    const streamFetch = vi.fn(() => Promise.resolve(uiStreamResponse(textAnswer('a1', 'Testantwort'))))
    vi.stubGlobal('fetch', streamFetch)
    const replaceMock = spyOnReplace()

    const component = await mountInApp(AssistantConversationPage)
    await flushPromises()
    await vi.waitFor(() => expect(component.text()).toContain('Testantwort'))

    expect(streamFetch).toHaveBeenCalledTimes(1)
    expect((streamFetch.mock.calls[0] as unknown[])[0]).toBe('/api/assistant/chat/conv-1/stream')
    expect(postedBody(streamFetch)).toMatchObject({
      trigger: 'submit-message',
      message: { role: 'user', parts: [{ type: 'text', text: 'Welche Karten habe ich von Blue-Eyes?' }] },
    })
    expect(replaceMock).toHaveBeenCalledWith({ query: {} })
  })

  it('renders user/assistant messages, a tool chip, and an action card; applying it flips the badge', async () => {
    const fetchMock = stubConversation(conversationSummary(), searchConversation(), (url, options) =>
      url === '/api/assistant/chat/actions/action-1/apply' && options?.method === 'POST'
        ? { action: pendingAction({ status: 'applied', result: { created: 2, merged: 0 } }) }
        : null)

    const component = await mountInApp(AssistantConversationPage)
    await flushPromises()

    const text = component.text()
    expect(text).toContain('suche Dark Magician')
    expect(text).toContain('Sucht im Katalog: Dark Magician')
    expect(text).toContain('Sucht im Katalog: Dark Magician · 1 Karte')
    expect(text).not.toContain('Ergebnis(se)')
    expect(text).toContain('Ich habe 1 Karte gefunden: Dark Magician.')
    expect(text).toContain('2 Karten zum Inventar')
    expect(text).toContain('Offen')
    expect(component.find('[data-testid="assistant-thread"]').exists()).toBe(true)

    const applyButton = findButton(component, 'Übernehmen')
    expect(applyButton).toBeTruthy()
    await applyButton!.trigger('click')
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledWith('/api/assistant/chat/actions/action-1/apply', expect.objectContaining({ method: 'POST' }))
    expect(component.text()).toContain('Übernommen')
    expect(component.text()).not.toContain('Offen')
  })

  it('names the deck in tool chips instead of its id, and opens a failed tool to its error', async () => {
    stubConversation(conversationSummary(), deckToolMessages())

    const component = await mountInApp(AssistantConversationPage)
    await flushPromises()

    const text = component.text()
    expect(text).toContain('Prüft ein Deck: Magier')
    expect(text).not.toContain('deck-1')
    // An unresolvable deck (deleted, or not the user's) gets no detail at all.
    expect(text).toContain('Liest ein Deck')
    expect(text).not.toContain('gone-deck')
    expect(text).toContain('Fehlgeschlagen')
    expect(text).toContain('Durchsucht dein Inventar: Blue-Eyes')
    expect(text).toContain('mindestens 2 Karten')

    const failed = component.find('[data-testid="assistant-tool"][data-outcome="error"] button')
    await failed.trigger('click')
    await flushPromises()
    expect(component.find('[data-testid="assistant-tool"][data-outcome="error"]').text()).toContain('Deck not found')
  })

  it('renders the thread, chips and composer in English', async () => {
    await setTestLocale('en')
    stubConversation(conversationSummary({ title: 'Magier prüfen' }), deckToolMessages())

    const component = await mountInApp(AssistantConversationPage)
    await flushPromises()

    const text = component.text()
    expect(text).toContain('Checking a deck: Magier')
    expect(text).toContain('Reading a deck')
    expect(text).toContain('Failed')
    expect(text).toContain('Searching your inventory: Blue-Eyes')
    expect(text).toContain('at least 2 cards')
    expect(component.find('textarea').attributes('placeholder')).toBe('Message the assistant…')
    expect(findButton(component, 'Send')).toBeTruthy()
    expect(component.find('a[href="/assistant?new=1"]').text()).toBe('New chat')
  })

  it('shows the English empty thread', async () => {
    await setTestLocale('en')
    stubConversation(conversationSummary(), [])

    const page = await mountInApp(AssistantConversationPage)
    await flushPromises()
    expect(page.text()).toContain('No messages yet — tell the assistant what it should do for you.')
  })
})

function deckToolMessages(): AssistantUIMessage[] {
  return [
    { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'prüfe mein Deck' }] },
    {
      id: 'm2',
      role: 'assistant',
      parts: [
        { type: 'step-start' },
        { type: 'tool-validate_deck', toolCallId: 'call-1', state: 'output-available', input: { deckId: 'deck-1' }, output: { result: { legal: true, issues: [] }, deckName: 'Magier' } },
        { type: 'tool-get_deck', toolCallId: 'call-2', state: 'output-error', input: { id: 'gone-deck' }, errorText: 'Deck not found' },
        { type: 'tool-search_inventory', toolCallId: 'call-3', state: 'output-available', input: { query: 'Blue-Eyes' }, output: { result: { items: [{ name: 'A' }, { name: 'B' }], truncated: true, total: 30 } } },
        { type: 'step-start' },
        { type: 'text', text: 'Dein Deck ist legal.', state: 'done' },
      ],
    },
  ]
}

const EXISTING = { id: 'existing-conv', title: 'Bestehend', updatedAt: '2025-01-01T00:00:00.000Z' }

describe('assistant start page (#203)', () => {
  type Component = Awaited<ReturnType<typeof mountInApp>>

  /** The server as the start page sees it: the budget, and conversations being created and deleted. */
  function stubServer(options: { usage?: () => unknown, create?: () => Promise<unknown> } = {}) {
    const fetchMock = vi.fn((url: string, request?: { method?: string }): Promise<unknown> => {
      if (url === '/api/assistant/usage') {
        return Promise.resolve(options.usage?.() ?? usageBudget())
      }
      if (url === '/api/assistant/chat' && request?.method === 'POST') {
        return options.create?.() ?? Promise.resolve({ id: 'new-conv' })
      }
      return Promise.resolve(null)
    })
    vi.stubGlobal('$fetch', fetchMock)
    const requests = (method: string) => fetchMock.mock.calls.filter(([, request]) => request?.method === method).map(([url]) => url)
    return { created: () => requests('POST').length, deleted: () => requests('DELETE') }
  }

  async function mountStart() {
    const component = await mountInApp(AssistantIndexPage)
    await flushPromises()
    return component
  }

  function field(component: Component) {
    return component.find('textarea')
  }

  /** The message that waits for its conversation's thread, as a page load would find it. */
  function handedOver() {
    return JSON.parse(sessionStorage.getItem('assistant-handoff') ?? 'null') as unknown
  }

  /** Starts to leave the page with the real router; `meanwhile` holds the navigation after the leave guards, and may stop it. */
  function goTo(path: string, meanwhile: () => unknown) {
    const router = useRouter()
    const stop = router.beforeEach(async (to) => {
      stop()
      leaveGuards.forEach(guard => guard(to))
      return await meanwhile() as undefined | false
    })
    return router.push(path)
  }

  async function write(component: Component, text: string, photo?: string) {
    if (photo) {
      const draft = { text: '', files: [{ mediaType: 'image/jpeg', url: photo }] }
      ;(component.findComponent(AssistantComposer).vm as unknown as { restoreDraft: (value: unknown) => void }).restoreDraft(draft)
    }
    await field(component).setValue(text)
  }

  const PHOTO = 'data:image/jpeg;base64,AAA'

  it('puts a question from the dashboard into the composer once, and doesn\'t send it (#240)', async () => {
    const { created } = stubServer()
    await askAssistant('Was fehlt mir für mein Deck?')
    expect(navigateToMock).toHaveBeenCalledWith('/assistant?new=1')
    expect(field(await mountStart()).element.value).toBe('Was fehlt mir für mein Deck?')
    expect(created()).toBe(0)
    expect(field(await mountStart()).element.value).toBe('')
  })

  it('shows the composer and three examples, and no list for a new account', async () => {
    const server = stubServer()
    const component = await mountStart()
    expect(field(component).exists()).toBe(true)
    expect(component.text()).toContain('Womit fangen wir an?')
    expect(findButton(component, 'Welche Karten habe ich von Blue-Eyes?')).toBeTruthy()
    expect(component.find('aside').exists()).toBe(false)
    expect(server.created()).toBe(0)
  })

  it('creates the conversation with the first message and hands it over with its photos, once, however often Enter is pressed', async () => {
    let finish: (conversation: unknown) => void = () => {}
    const server = stubServer({ create: () => new Promise((resolve) => {
      finish = resolve
    }) })
    const component = await mountStart()
    await write(component, 'Was ist das?', PHOTO)
    await field(component).trigger('keydown', { key: 'Enter' })
    await field(component).trigger('keydown', { key: 'Enter' })
    await flushPromises()
    await findButton(component, 'Wird gesendet…')!.trigger('click')
    await field(component).trigger('keydown', { key: 'Enter' })
    expect(navigateToMock).not.toHaveBeenCalled()

    finish({ id: 'new-conv' })
    await flushPromises()
    await field(component).trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(server.created()).toBe(1)
    expect(handedOver()).toEqual({ conversationId: 'new-conv', draft: { text: 'Was ist das?', files: [{ mediaType: 'image/jpeg', url: PHOTO }] } })
    expect(navigateToMock.mock.calls).toEqual([['/assistant/new-conv', { replace: true }]])
  })

  it('keeps the text and photos and says why when the conversation can\'t be created; the next try works', async () => {
    let fails = true
    const server = stubServer({ create: () => fails ? Promise.reject(new Error('offline')) : Promise.resolve({ id: 'new-conv' }) })
    const component = await mountStart()
    await write(component, 'Was ist das?', PHOTO)
    await field(component).trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(component.find('[role="alert"]').text()).toBe('Die Unterhaltung konnte nicht erstellt werden.')
    expect(field(component).element.value).toBe('Was ist das?')
    expect(component.findAll('form img')).toHaveLength(1)
    expect(handedOver()).toBeNull()
    expect(navigateToMock).not.toHaveBeenCalled()

    fails = false
    await findButton(component, 'Senden')!.trigger('click')
    await flushPromises()
    expect(component.find('[role="alert"]').exists()).toBe(false)
    expect(server.created()).toBe(2)
    expect(navigateToMock).toHaveBeenCalledTimes(1)
  })

  it('leaves nothing behind when the user goes elsewhere before the conversation exists', async () => {
    let finish: (conversation: unknown) => void = () => {}
    const server = stubServer({ create: () => new Promise((resolve) => {
      finish = resolve
    }) })
    const component = await mountStart()
    await write(component, 'Hallo')
    await field(component).trigger('keydown', { key: 'Enter' })
    await flushPromises()
    // Still loading the other page when the conversation is there.
    let load: (value?: unknown) => void = () => {}
    const navigation = goTo('/decks', () => new Promise(resolve => (load = resolve)))
    await flushPromises()
    finish({ id: 'new-conv' })
    await flushPromises()
    expect(navigateToMock).not.toHaveBeenCalled()
    load()
    await navigation
    await flushPromises()
    expect(server.deleted()).toEqual(['/api/assistant/chat/new-conv'])
    expect(handedOver()).toBeNull()
    expect(navigateToMock).not.toHaveBeenCalled()
  })

  it.each([
    ['is stopped', () => false],
    ['fails', () => {
      throw new Error('no such page')
    }],
  ])('sends the message all the same when leaving the page %s', async (_label, outcome) => {
    const server = stubServer()
    const component = await mountStart()
    await goTo('/decks', outcome).catch(() => {})
    await write(component, 'Hallo')
    await field(component).trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(server.created()).toBe(1)
    expect(server.deleted()).toEqual([])
    expect(navigateToMock).toHaveBeenCalledWith('/assistant/new-conv', { replace: true })
  })

  it.each([
    ['resolves with a failure', () => navigateToMock.mockResolvedValueOnce(Object.assign(new Error('Navigation cancelled'), { type: 8 }))],
    ['throws', () => navigateToMock.mockRejectedValueOnce(new Error('no such page'))],
  ])('keeps the draft and leaves no conversation when the way to the thread %s; the next try works', async (_label, fail) => {
    const server = stubServer()
    const component = await mountStart()
    await write(component, 'Was ist das?', PHOTO)
    fail()
    await field(component).trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(component.find('[role="alert"]').exists()).toBe(true)
    expect(field(component).element.value).toBe('Was ist das?')
    expect(field(component).element.disabled).toBe(false)
    expect(component.findAll('form img')).toHaveLength(1)
    expect(server.deleted()).toEqual(['/api/assistant/chat/new-conv'])
    expect(handedOver()).toBeNull()

    await field(component).trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(server.created()).toBe(2)
    expect(navigateToMock).toHaveBeenCalledTimes(2)
    expect(handedOver()).toMatchObject({ conversationId: 'new-conv' })
  })

  it('can be used again when the user comes back before the thread was there', async () => {
    const server = stubServer()
    const component = await mountStart()
    const router = useRouter()
    const start = router.currentRoute.value.fullPath
    navigateToMock.mockImplementationOnce((to: string) => router.push(to))
    await write(component, 'Hallo')
    await field(component).trigger('keydown', { key: 'Enter' })
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/assistant/new-conv'))
    await flushPromises()
    expect(field(component).element.disabled).toBe(true)

    await router.push(start)
    await flushPromises()
    expect(field(component).element.disabled).toBe(false)
    await field(component).trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(server.created()).toBe(2)
  })

  it('keeps the conversation and the message when Nuxt loads the thread as a page, since its code is gone after a deploy', async () => {
    const server = stubServer()
    const component = await mountStart()
    const error = new Error('Failed to fetch dynamically imported module')
    navigateToMock.mockImplementationOnce(async () => {
      await useNuxtApp().callHook('app:chunkError', { error })
      throw error
    })
    await write(component, 'Hallo')
    await field(component).trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(server.deleted()).toEqual([])
    expect(handedOver()).toEqual({ conversationId: 'new-conv', draft: { text: 'Hallo', files: [] } })
    expect(component.find('[role="alert"]').exists()).toBe(false)
  })

  it('starts nothing while the usage budget is used up, and says when it can again', async () => {
    stubServer({ usage: () => blockedBudget() })
    const component = await mountStart()
    expect(component.find('[role="status"]').text()).toMatch(/^Limit erreicht – wieder verfügbar am /)
    expect(field(component).element.disabled).toBe(true)
    expect(findButton(component, 'Blue-Eyes')!.attributes('disabled')).toBeDefined()
  })

  it('creates no conversation when the budget was used up since the page loaded, and keeps the draft', async () => {
    let usage = usageBudget()
    const server = stubServer({ usage: () => usage })
    const component = await mountStart()
    await write(component, 'Hallo')
    usage = blockedBudget()
    await field(component).trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(component.find('[data-testid="assistant-usage-blocked"]').exists()).toBe(true)
    expect(field(component).element.value).toBe('Hallo')
    expect(server.created()).toBe(0)
    expect(navigateToMock).not.toHaveBeenCalled()
  })

  it('sends an example with the photos attached; to text already written it is only added', async () => {
    const server = stubServer()
    const component = await mountStart()
    await write(component, 'Halber Satz', PHOTO)
    await findButton(component, 'Foto einer Karte hinzufügen')!.trigger('click')
    await flushPromises()
    expect(field(component).element.value).toBe('Foto einer Karte hinzufügen\n\nHalber Satz')
    expect(server.created()).toBe(0)

    await field(component).setValue('')
    await findButton(component, 'Foto einer Karte hinzufügen')!.trigger('click')
    await flushPromises()
    expect(handedOver()).toEqual({ conversationId: 'new-conv', draft: { text: 'Foto einer Karte hinzufügen', files: [{ mediaType: 'image/jpeg', url: PHOTO }] } })
  })

  it('sends an example that a failed try left in the field, instead of adding it again', async () => {
    let fails = true
    const server = stubServer({ create: () => fails ? Promise.reject(new Error('offline')) : Promise.resolve({ id: 'new-conv' }) })
    const component = await mountStart()
    const example = 'Welche Karten habe ich von Blue-Eyes?'
    await findButton(component, example)!.trigger('click')
    await flushPromises()
    expect(field(component).element.value).toBe(example)

    fails = false
    await findButton(component, example)!.trigger('click')
    await flushPromises()
    expect(server.created()).toBe(2)
    expect(handedOver()).toEqual({ conversationId: 'new-conv', draft: { text: example, files: [] } })
  })

  it('goes on to the newest conversation, also from old ?deckId= / ?intent= links, without creating one', async () => {
    state.conversations = { items: [EXISTING] }
    for (const query of [{}, { deckId: 'deck-1' }, { intent: 'new-deck' }] as Array<Record<string, string>>) {
      state.query = query
      navigateToMock.mockClear()
      const server = stubServer()
      await mountStart()
      expect(navigateToMock.mock.calls, JSON.stringify(query)).toEqual([['/assistant/existing-conv', { replace: true }]])
      expect(server.created()).toBe(0)
    }
  })

  it('stays on ?new=1 ("Neuer Chat") with the list beside it, and creates nothing', async () => {
    state.conversations = { items: [EXISTING] }
    state.query = { new: '1' }
    const server = stubServer()
    const component = await mountStart()
    expect(navigateToMock).not.toHaveBeenCalled()
    expect(server.created()).toBe(0)
    const newChat = component.find('aside a[href="/assistant?new=1"]')
    expect(newChat.text()).toBe('Neuer Chat')
    expect(newChat.attributes('aria-current')).toBe('page')
    expect(component.find('aside a[href="/assistant/existing-conv"]').attributes('aria-current')).toBeUndefined()
  })

  it('shows the "nicht verfügbar" notice without env var names when the assistant is disabled', async () => {
    state.status = DISABLED_STATUS
    stubServer()
    const component = await mountStart()
    expect(component.text()).toContain('Assistent nicht verfügbar')
    expect(component.html()).not.toContain('NUXT_')
    expect(field(component).exists()).toBe(false)
  })
})
