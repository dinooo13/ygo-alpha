// The assistant's thread on the AI SDK's chat client (ChatThread.vue +
// useAssistantChat, docs/adr/0020-assistant-on-the-ai-sdk.md): what a turn
// sends, how streamed parts render (text, chips, proposals), the German
// plurals (#70), the error texts, retry, cancel, regenerate, the work log and
// copying (#203), card names in tool calls and collapsed reasoning (#128), and the title request after
// a turn (#129). The stream endpoint is a stubbed `fetch` answering with the
// UI message stream protocol; `GET …/messages` is a stubbed `$fetch`.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { DOMWrapper } from '@vue/test-utils'
import ChatThread from '~/components/assistant/ChatThread.vue'
import AssistantComposer from '~/components/assistant/Composer.vue'
import type { AssistantUIMessage } from '~~/shared/assistant-ui'
import { assistantChatErrorCode } from '~/utils/assistant-chat-error'
import { mountInApp } from './fixtures/app'
import { setTestLocale } from './fixtures/locale'
import {
  blockedBudget,
  controlledUiStream,
  conversationSummary,
  httpErrorResponse,
  pendingAction,
  postedBody,
  searchConversation,
  textAnswer,
  uiStreamResponse,
  usageBudget,
} from './fixtures/assistant-ui'

// The start page's message is only sent in a thread its own navigation opened,
// so those tests mount at the thread's route, behind the auth middleware.
vi.mock('~/utils/session', () => ({
  getAuthSession: vi.fn(() => Promise.resolve({ session: {}, user: { email: 'a@example.com', name: 'A' } })),
}))

type Component = Awaited<ReturnType<typeof mountInApp>>

function findButton(component: Component, label: string) {
  return component.findAll('button').find((button: DOMWrapper<Element>) => button.text().includes(label) || button.attributes('aria-label') === label)
}

function stubMessages(messages: AssistantUIMessage[] | (() => AssistantUIMessage[]), extra: (url: string, options?: { method?: string }) => unknown = () => null) {
  const fetchMock = vi.fn((url: string, options?: { method?: string }) => {
    if (url === '/api/assistant/chat/conv-1/messages') {
      return Promise.resolve({ conversation: conversationSummary(), messages: typeof messages === 'function' ? messages() : messages })
    }
    return Promise.resolve(extra(url, options))
  })
  vi.stubGlobal('$fetch', fetchMock)
  return fetchMock
}

async function mountThread(props: Record<string, unknown> = {}, options: { route?: string } = {}) {
  const component = await mountInApp(ChatThread, { props: { conversationId: 'conv-1', ...props }, ...options })
  await flushPromises()
  return component
}

function emitted(component: Component, event: string) {
  return component.findComponent(ChatThread).emitted(event)
}

async function sendText(component: Component, text: string) {
  component.findComponent(AssistantComposer).vm.$emit('send', { text, files: [] })
  await flushPromises()
}

function toolPart(name: string, input: Record<string, unknown>, result: unknown): AssistantUIMessage['parts'][number] {
  return { type: `tool-${name}`, toolCallId: `call-${name}`, state: 'output-available', input, output: { result } } as AssistantUIMessage['parts'][number]
}

const PHOTO = { type: 'file' as const, mediaType: 'image/jpeg', url: 'data:image/jpeg;base64,AAA' }

/** The message a turn request carried, as the server stores it: a placeholder per photo, no bytes. */
function storedQuestion(init: { body: string }): AssistantUIMessage {
  const { message } = JSON.parse(init.body) as { message: AssistantUIMessage }
  let index = 0
  return { ...message, parts: message.parts.map(part => part.type === 'file' ? { type: 'data-image', data: { index: ++index } } : part) }
}

/** What the start page hands over, to a thread opened by its own navigation. */
type Draft = { text: string, files: Array<{ mediaType: string, url: string }> }

async function handOver(draft: Draft) {
  const startPage = await mountInApp(defineComponent({
    setup() {
      useAssistantHandoff().give('conv-1', draft)
      return () => null
    },
  }))
  startPage.unmount()
}

const THREAD_ROUTE = '/assistant/conv-1'

// A thread left mounted would go on asking the next test's server.
enableAutoUnmount(afterEach)

afterEach(async () => {
  await setTestLocale('de')
  vi.unstubAllGlobals()
  // Shared state (`useAssistantUsage`).
  clearNuxtState('assistant-usage')
  clearAssistantHandoff()
})

describe('AssistantChatThread: a turn', () => {
  it('sends only the new message and its trigger, and renders the streamed text, chip and proposal in order', async () => {
    stubMessages(searchConversation())
    const stream = controlledUiStream()
    const fetchMock = vi.fn(() => Promise.resolve(stream.response))
    vi.stubGlobal('fetch', fetchMock)

    const component = await mountThread()
    const thread = component.find('[data-testid="assistant-thread"]').element

    await sendText(component, 'füge 2 hinzu')
    expect((fetchMock.mock.calls[0] as unknown[])[0]).toBe('/api/assistant/chat/conv-1/stream')
    const body = postedBody(fetchMock)
    expect(body).toMatchObject({ trigger: 'submit-message', message: { role: 'user', parts: [{ type: 'text', text: 'füge 2 hinzu' }] } })
    // The history comes from the database: no client history in the body.
    expect(body).not.toHaveProperty('messages')
    expect(body).not.toHaveProperty('model')
    expect(component.text()).toContain('füge 2 hinzu')
    // Sending: the button stops the turn now.
    expect(findButton(component, 'Abbrechen')).toBeTruthy()

    stream.push({ type: 'start', messageId: 'a2' })
    stream.push({ type: 'start-step' })
    stream.push({ type: 'tool-input-available', toolCallId: 'c9', toolName: 'add_to_inventory', input: { items: [{ catalogCardId: 46986414, quantity: 2 }] } })
    await flushPromises()
    expect(component.find('[data-outcome="running"]').text()).toContain('Schlägt vor, Karten ins Inventar aufzunehmen')

    stream.push({ type: 'tool-output-available', toolCallId: 'c9', output: { result: { status: 'pending_confirmation' } } })
    stream.push({ type: 'data-action', id: 'action-2', data: pendingAction({ id: 'action-2', messageId: 'a2' }) })
    stream.push({ type: 'finish-step' })
    stream.push({ type: 'start-step' })
    stream.push({ type: 'text-start', id: 't' })
    stream.push({ type: 'text-delta', id: 't', delta: 'Ich habe einen Vorschlag angelegt.' })
    stream.push({ type: 'text-end', id: 't' })
    stream.push({ type: 'finish-step' })
    stream.push({ type: 'finish', finishReason: 'stop' })
    stream.close()
    await flushPromises()
    await vi.waitFor(() => expect(findButton(component, 'Senden')).toBeTruthy())

    const answer = component.findAll('article').at(-1)!
    const text = answer.text()
    expect(text.indexOf('Vorschlag angelegt')).toBeLessThan(text.indexOf('2 Karten zum Inventar'))
    expect(text.indexOf('2 Karten zum Inventar')).toBeLessThan(text.indexOf('Ich habe einen Vorschlag angelegt.'))
    // The thread stayed mounted through the turn.
    expect(component.find('[data-testid="assistant-thread"]').element).toBe(thread)
    expect(emitted(component, 'turnEnd')).toHaveLength(1)
  })

  it('sends photos as file parts and shows them above the message', async () => {
    stubMessages([])
    const fetchMock = vi.fn(() => Promise.resolve(uiStreamResponse(textAnswer('a1', 'Auf dem Bild sehe ich: Dark Magician.'))))
    vi.stubGlobal('fetch', fetchMock)

    const component = await mountThread()
    component.findComponent(AssistantComposer).vm.$emit('send', { text: '', files: [{ mediaType: 'image/jpeg', url: 'data:image/jpeg;base64,AAA' }] })
    await flushPromises()
    await vi.waitFor(() => expect(component.text()).toContain('Auf dem Bild sehe ich'))

    expect(postedBody(fetchMock).message).toMatchObject({ parts: [{ type: 'file', mediaType: 'image/jpeg', url: 'data:image/jpeg;base64,AAA' }] })
    expect(component.find('img[src="data:image/jpeg;base64,AAA"]').attributes('alt')).toBe('Foto 1')
  })

  it('shows a stored photo as its "Foto n" label (the bytes are never stored)', async () => {
    stubMessages([{ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'Was ist das?' }, { type: 'data-image', data: { index: 1 } }, { type: 'data-image', data: { index: 2 } }] }])
    const component = await mountThread()
    expect(component.text()).toContain('Foto 1')
    expect(component.text()).toContain('Foto 2')
    expect(component.text()).toContain('Was ist das?')
  })

  it('shows the model\'s reasoning collapsed, apart from the answer', async () => {
    stubMessages([
      { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'Hallo' }] },
      { id: 'm2', role: 'assistant', parts: [{ type: 'step-start' }, { type: 'reasoning', text: 'Der Nutzer grüßt.', state: 'done' }, { type: 'text', text: 'Hallo!', state: 'done' }] },
    ])
    const component = await mountThread()
    const reasoning = component.find('[data-testid="assistant-reasoning"] button')
    expect(reasoning.exists()).toBe(true)
    expect(reasoning.attributes('aria-expanded')).toBe('false')
    expect(component.text()).toContain('Hallo!')
  })
})

describe('AssistantChatThread: tool calls and German plurals (#70)', () => {
  it.each([
    [[{ id: 1 }], 'Sucht im Katalog: Dark · 1 Karte'],
    [[{ id: 1 }, { id: 2 }], 'Sucht im Katalog: Dark · 2 Karten'],
    [{ items: [{ id: 1 }, { id: 2 }], truncated: true }, 'Sucht im Katalog: Dark · mindestens 2 Karten'],
  ])('counts %j as "%s"', async (result, expected) => {
    stubMessages([
      { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'suche Dark' }] },
      { id: 'm2', role: 'assistant', parts: [toolPart('search_catalog', { query: 'Dark' }, result)] },
    ])
    const component = await mountThread()
    expect(component.find('[data-testid="assistant-tool"]').text()).toBe(expected)
  })

  it('writes proposal summaries with real plurals', async () => {
    const add = (count: number) => pendingAction({
      id: `add-${count}`,
      payload: { items: Array.from({ length: count }, (_, index) => ({ catalogCardId: index, name: `Karte${index + 1}`, quantity: 1 })) },
    })
    stubMessages([
      { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'x' }] },
      {
        id: 'm2',
        role: 'assistant',
        parts: [
          { type: 'data-action', id: 'add-1', data: add(1) },
          { type: 'data-action', id: 'add-2', data: add(2) },
          {
            type: 'data-action',
            id: 'upd',
            data: pendingAction({
              id: 'upd',
              kind: 'update_deck_cards',
              payload: { deckId: 'd', deckName: 'Magier', changes: [1, 2, 3].map(id => ({ catalogCardId: id, section: 'main', quantity: 1, name: `K${id}` })) },
            }),
          },
        ],
      },
    ])
    const component = await mountThread()
    expect(component.findAll('[data-testid="action-title"]').map(title => title.text())).toEqual([
      '1 Karte zum Inventar',
      '2 Karten zum Inventar',
      '3 Änderungen an „Magier“',
    ])
  })
})

describe('AssistantChatThread: errors, retry and cancel', () => {
  it.each([
    ['an HTTP error before the turn (JSON body with data.code)', () => Promise.resolve(httpErrorResponse(409, 'turn_in_progress')), 'Es läuft bereits eine Anfrage.'],
    ['the stream\'s error chunk (the code as its text)', () => Promise.resolve(uiStreamResponse([{ type: 'start', messageId: 'a1' }, { type: 'error', errorText: 'assistant_busy' }])), 'Der KI-Assistent ist ausgelastet, bitte später erneut versuchen.'],
    ['a lost connection', () => Promise.reject(new TypeError('Failed to fetch')), 'Die Verbindung wurde unterbrochen. Bitte versuche es erneut.'],
    ['an unknown error', () => Promise.resolve(uiStreamResponse([{ type: 'start', messageId: 'a1' }, { type: 'error', errorText: 'Something odd' }])), 'Es ist ein unerwarteter Fehler aufgetreten.'],
  ])('shows %s in the interface language', async (_label, answer, expected) => {
    stubMessages([])
    vi.stubGlobal('fetch', vi.fn(answer))

    const component = await mountThread()
    await sendText(component, 'Hallo')
    await vi.waitFor(() => expect(component.find('[role="alert"]').exists()).toBe(true))
    expect(component.find('[role="alert"]').text()).toBe(expected)
    expect(findButton(component, 'Erneut versuchen')).toBeTruthy()
  })

  it('retry sends a message the server never got again, as often as needed, and regenerates once it is stored', async () => {
    let stored: AssistantUIMessage[] = []
    stubMessages(() => stored)
    const refused = () => httpErrorResponse(503, 'assistant_not_configured')
    const fetchMock = vi.fn((_url: string, _init: { body: string }) => Promise.resolve(refused()))
      .mockImplementationOnce(() => Promise.resolve(refused()))
      .mockImplementationOnce(() => Promise.reject(new TypeError('Failed to fetch')))
      .mockImplementationOnce(() => Promise.resolve(refused()))
      .mockImplementationOnce((_url, init) => {
        stored = [storedQuestion(init)]
        return Promise.resolve(uiStreamResponse([{ type: 'start', messageId: 'a1' }, { type: 'error', errorText: 'assistant_unreachable' }]))
      })
      .mockImplementationOnce(() => Promise.resolve(uiStreamResponse(textAnswer('a2', 'Jetzt klappt es.'))))
    vi.stubGlobal('fetch', fetchMock)

    const component = await mountThread()
    component.findComponent(AssistantComposer).vm.$emit('send', { text: 'Was ist das?', files: [PHOTO] })
    for (let attempt = 1; attempt <= 4; attempt++) {
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(attempt))
      await vi.waitFor(() => expect(findButton(component, 'Erneut versuchen')).toBeTruthy())
      // Sent once more, not twice in the thread.
      expect(component.findAll('article').filter(article => article.text().includes('Was ist das?'))).toHaveLength(1)
      await findButton(component, 'Erneut versuchen')!.trigger('click')
    }
    await vi.waitFor(() => expect(component.text()).toContain('Jetzt klappt es.'))

    const bodies = [0, 1, 2, 3, 4].map(index => postedBody(fetchMock, index))
    expect(bodies.map(body => body.trigger)).toEqual([...Array(4).fill('submit-message'), 'regenerate-message'])
    const { message } = bodies[0] as { message: { id: string } }
    expect(message).toMatchObject({ parts: [{ type: 'text', text: 'Was ist das?' }, PHOTO] })
    // Always the same message under the same id, with its photo.
    for (const body of bodies.slice(1, 4)) {
      expect(body.message).toMatchObject({ id: message.id, parts: [{ type: 'text', text: 'Was ist das?' }, PHOTO] })
    }
    expect(bodies[4]).toMatchObject({ lastMessageId: message.id, files: [PHOTO] })
    expect(bodies[4]).not.toHaveProperty('message')
    expect(component.find('[role="alert"]').exists()).toBe(false)
  })

  it('a message typed after an error is sent, not retried', async () => {
    stubMessages([])
    const fetchMock = vi.fn(() => Promise.resolve(httpErrorResponse(503, 'assistant_not_configured')))
    vi.stubGlobal('fetch', fetchMock)
    const component = await mountThread()
    await sendText(component, 'Hallo')
    await vi.waitFor(() => expect(findButton(component, 'Erneut versuchen')).toBeTruthy())

    await component.find('textarea').setValue('Etwas anderes')
    await findButton(component, 'Senden')!.trigger('click')
    await flushPromises()
    expect(postedBody(fetchMock)).toMatchObject({ trigger: 'submit-message', message: { parts: [{ type: 'text', text: 'Etwas anderes' }] } })
  })

  it('"Abbrechen" stops the stream and shows the stored partial answer as "Abgebrochen", with a retry', async () => {
    const partial: AssistantUIMessage[] = [
      { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'Erzähl' }] },
      { id: 'a1', role: 'assistant', metadata: { cancelled: true }, parts: [{ type: 'text', text: 'Es war einmal', state: 'done' }] },
    ]
    let stored: AssistantUIMessage[] = []
    const fetchMock = stubMessages(() => stored)
    const stream = controlledUiStream()
    vi.stubGlobal('fetch', vi.fn((_url: string, init: { signal: AbortSignal }) => {
      init.signal.addEventListener('abort', () => {
        stored = partial
      })
      return Promise.resolve(stream.response)
    }))

    const component = await mountThread()
    await sendText(component, 'Erzähl')
    stream.push({ type: 'start', messageId: 'a1' })
    stream.push({ type: 'start-step' })
    stream.push({ type: 'text-start', id: 't' })
    stream.push({ type: 'text-delta', id: 't', delta: 'Es war einmal' })
    await flushPromises()
    await vi.waitFor(() => expect(component.text()).toContain('Es war einmal'))

    await findButton(component, 'Abbrechen')!.trigger('click')
    await flushPromises()
    await vi.waitFor(() => expect(component.find('[data-kind="cancelled"]').text()).toContain('Abgebrochen'), { timeout: 3000 })
    expect(component.find('p[role="status"]').text()).toBe('Abgebrochen')
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/assistant/chat/conv-1/messages').length).toBeGreaterThanOrEqual(2)
    await vi.waitFor(() => expect(findButton(component, 'Senden')).toBeTruthy())
    // One way to go on, not two.
    expect(findButton(component, 'Antwort neu erzeugen')).toBeFalsy()
    expect(findButton(component, 'Erneut versuchen')).toBeTruthy()
  })

  it('shows a turn cancelled before anything came as "Abgebrochen", also in the middle of a thread', async () => {
    stubMessages([
      { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'Eins' }] },
      { id: 'a1', role: 'assistant', metadata: { cancelled: true }, parts: [{ type: 'step-start' }] },
      { id: 'u2', role: 'user', parts: [{ type: 'text', text: 'Zwei' }] },
      { id: 'a2', role: 'assistant', metadata: { cancelled: true }, parts: [] },
    ])
    const component = await mountThread()
    const notices = component.findAll('[data-testid="assistant-notice"]')
    expect(notices.map(notice => notice.attributes('data-kind'))).toEqual(['cancelled', 'cancelled'])
    expect(notices.map(notice => notice.find('button').exists())).toEqual([false, true])
  })

  it('offers a stored question without an answer for a retry, also after the budget refused one, and never sends it twice', async () => {
    let usage = usageBudget()
    stubMessages([{ id: 'u1', role: 'user', parts: [{ type: 'text', text: 'Hallo' }] }], url => url === '/api/assistant/usage' ? usage : null)
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => {
        usage = blockedBudget()
        return Promise.resolve(httpErrorResponse(429, 'budget_exhausted', { resetsAt: null }))
      })
      .mockResolvedValueOnce(httpErrorResponse(409, 'turn_in_progress'))
      .mockResolvedValueOnce(uiStreamResponse(textAnswer('a1', 'Jetzt klappt es.')))
    vi.stubGlobal('fetch', fetchMock)
    const component = await mountThread()
    const notice = () => component.find('[data-testid="assistant-notice"]')
    expect(notice().text()).toContain('Diese Nachricht hat noch keine Antwort.')

    // Refused by the budget: the offer stays, without its button while that lasts.
    await findButton(component, 'Erneut versuchen')!.trigger('click')
    await vi.waitFor(() => expect(component.find('[data-testid="assistant-usage-blocked"]').exists()).toBe(true))
    expect(notice().attributes('data-kind')).toBe('unanswered')
    expect(notice().find('button').exists()).toBe(false)
    expect(component.find('textarea').element.value).toBe('')

    usage = usageBudget()
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.waitFor(() => expect(notice().find('button').exists()).toBe(true))

    // Refused before it began: the question is stored, so it isn't sent again.
    await findButton(component, 'Erneut versuchen')!.trigger('click')
    await vi.waitFor(() => expect(notice().attributes('data-kind')).toBe('error'))
    await findButton(component, 'Erneut versuchen')!.trigger('click')
    await vi.waitFor(() => expect(component.text()).toContain('Jetzt klappt es.'))
    expect([0, 1, 2].map(index => postedBody(fetchMock, index).trigger)).toEqual(Array(3).fill('regenerate-message'))
    expect(notice().exists()).toBe(false)
    expect(component.findAll('article')).toHaveLength(2)
  })

  it('keeps that offer when the answer broke off before its first part and the budget then refuses the retry', async () => {
    let usage = usageBudget()
    let stored: AssistantUIMessage[] = []
    stubMessages(() => stored, url => url === '/api/assistant/usage' ? usage : null)
    vi.stubGlobal('fetch', vi.fn()
      // The client keeps the empty answer this leaves; the server stores none.
      .mockImplementationOnce((_url: string, init: { body: string }) => {
        stored = [storedQuestion(init)]
        return Promise.resolve(uiStreamResponse([{ type: 'start', messageId: 'a1', messageMetadata: { model: 'fake' } }, { type: 'error', errorText: 'assistant_unreachable' }]))
      })
      .mockImplementationOnce(() => {
        usage = blockedBudget()
        return Promise.resolve(httpErrorResponse(429, 'budget_exhausted', { resetsAt: null }))
      }))
    const component = await mountThread()
    await sendText(component, 'Hallo')
    const notice = () => component.find('[data-testid="assistant-notice"]')
    await vi.waitFor(() => expect(notice().attributes('data-kind')).toBe('error'))

    await findButton(component, 'Erneut versuchen')!.trigger('click')
    await vi.waitFor(() => expect(component.find('[data-testid="assistant-usage-blocked"]').exists()).toBe(true))
    expect(notice().attributes('data-kind')).toBe('unanswered')
    expect(notice().find('button').exists()).toBe(false)
    expect(component.find('[role="status"]').text()).toBe('')

    usage = usageBudget()
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.waitFor(() => expect(notice().find('button').exists()).toBe(true))
    expect(component.findAll('article')).toHaveLength(2)
  })

  it('fetches a turn that ended with a tool call still running again, so its chip stops loading', async () => {
    const closed: AssistantUIMessage[] = [
      { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'Baue ein Deck' }] },
      {
        id: 'a1',
        role: 'assistant',
        parts: [
          { type: 'tool-validate_deck', toolCallId: 'c1', state: 'output-error', input: {}, errorText: 'The turn ended before this tool call finished.' },
          { type: 'text', text: 'Die Anfrage hat zu lange gedauert.', state: 'done' },
        ],
      },
    ]
    let stored: AssistantUIMessage[] = []
    stubMessages(() => stored)
    vi.stubGlobal('fetch', vi.fn(() => {
      stored = closed
      return Promise.resolve(uiStreamResponse([
        { type: 'start', messageId: 'a1' },
        { type: 'start-step' },
        { type: 'tool-input-available', toolCallId: 'c1', toolName: 'validate_deck', input: {} },
        { type: 'text-start', id: 'n' },
        { type: 'text-delta', id: 'n', delta: 'Die Anfrage hat zu lange gedauert.' },
        { type: 'text-end', id: 'n' },
        { type: 'finish', finishReason: 'other' },
      ]))
    }))

    const component = await mountThread()
    await sendText(component, 'Baue ein Deck')
    await vi.waitFor(() => expect(component.find('[data-outcome="error"]').exists()).toBe(true), { timeout: 3000 })
    expect(component.find('[data-outcome="running"]').exists()).toBe(false)
  })

  it('reads the error code from an HTTP body or a stream error', () => {
    expect(assistantChatErrorCode(new Error(JSON.stringify({ statusCode: 413, data: { code: 'request_too_large' } })))).toBe('request_too_large')
    expect(assistantChatErrorCode(new Error('assistant_misconfigured'))).toBe('assistant_misconfigured')
    expect(assistantChatErrorCode(new Error('Failed to fetch the chat response.'))).toBeUndefined()
    expect(assistantChatErrorCode('nope')).toBeUndefined()
  })
})

describe('AssistantChatThread: the work log (#203)', () => {
  const search = toolPart('search_catalog', { query: 'Dark' }, [{ id: 1 }, { id: 2 }])
  const failed = { type: 'tool-get_card', toolCallId: 'f', state: 'output-error', input: { id: 5 }, errorText: 'Card not found.' } as AssistantUIMessage['parts'][number]
  const answer = { type: 'text' as const, text: 'Fertig.', state: 'done' as const }

  function stubAnswer(parts: AssistantUIMessage['parts']) {
    stubMessages([{ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'x' }] }, { id: 'm2', role: 'assistant', parts }])
  }

  it('folds several steps into "N Schritte" with the failed ones, and opens on click', async () => {
    stubAnswer([search, failed, toolPart('list_decks', {}, []), answer])
    const component = await mountThread()
    const summary = component.find('[data-testid="assistant-work-summary"]')
    expect(summary.text().replace(/\s+/g, ' ')).toBe('3 Schritte · 1 fehlgeschlagen')
    expect(summary.attributes('aria-expanded')).toBe('false')
    await summary.trigger('click')
    expect(summary.attributes('aria-expanded')).toBe('true')

    const rows = component.findAll('[data-testid="assistant-tool"]')
    expect(rows.map(row => row.attributes('data-outcome'))).toEqual(['ok', 'error', 'ok'])
    expect(rows[2]!.text()).toBe('Listet deine Decks · 0 Decks')
    // The model's own error text, on click.
    const detail = rows[1]!.find('button')
    expect(detail.text()).toContain('Fehlgeschlagen')
    await detail.trigger('click')
    expect(detail.attributes('aria-expanded')).toBe('true')
    expect(rows[1]!.text()).toContain('Card not found.')
  })

  it('leaves a single step as its line', async () => {
    stubAnswer([search, answer])
    const component = await mountThread()
    expect(component.find('[data-testid="assistant-work-summary"]').exists()).toBe(false)
    expect(component.find('[data-testid="assistant-tool"]').text()).toBe('Sucht im Katalog: Dark · 2 Karten')
  })

  it.each([[4200, 'Nachgedacht · 4 s'], [65_000, 'Nachgedacht · 1 min 5 s'], [300, 'Nachgedacht']])('says after %i ms of reasoning "%s"', async (durationMs, expected) => {
    stubAnswer([{ type: 'reasoning', text: 'Hm.', state: 'done', providerMetadata: { ygo: { durationMs } } }, answer])
    const component = await mountThread()
    expect(component.find('[data-testid="assistant-reasoning"] button').text()).toBe(expected)
  })

  it('is open while the turn runs and folds once the answer starts; opened by hand it stays open', async () => {
    stubMessages([])
    const streams = [controlledUiStream(), controlledUiStream()]
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(streams[0]!.response).mockResolvedValueOnce(streams[1]!.response))
    const component = await mountThread()
    const summary = () => component.findAll('[data-testid="assistant-work-summary"]').at(-1)!

    for (const [index, stream] of streams.entries()) {
      await sendText(component, 'recherche')
      stream.push({ type: 'start', messageId: `a${index}` })
      stream.push({ type: 'tool-input-available', toolCallId: `${index}-1`, toolName: 'list_decks', input: {} })
      stream.push({ type: 'tool-output-available', toolCallId: `${index}-1`, output: { result: [] } })
      stream.push({ type: 'tool-input-available', toolCallId: `${index}-2`, toolName: 'list_formats', input: {} })
      await vi.waitFor(() => expect(component.findAll('[data-testid="assistant-work-summary"]')).toHaveLength(index + 1))
      expect(summary().text()).toBe('Arbeitet…')
      expect(summary().attributes('aria-expanded')).toBe('true')
      if (index === 1) {
        await summary().trigger('click')
        await summary().trigger('click')
      }
      stream.push({ type: 'tool-output-available', toolCallId: `${index}-2`, output: { result: [] } })
      stream.push({ type: 'text-start', id: 't' })
      stream.push({ type: 'text-delta', id: 't', delta: 'Fertig.' })
      stream.push({ type: 'text-end', id: 't' })
      stream.push({ type: 'finish', finishReason: 'stop' })
      stream.close()
      await vi.waitFor(() => expect(findButton(component, 'Senden')).toBeTruthy())
      expect(summary().text()).toBe('2 Schritte')
      expect(summary().attributes('aria-expanded')).toBe(index === 1 ? 'true' : 'false')
    }
  })
})

describe('AssistantChatThread: copy (#203)', () => {
  it('copies a message as it was written and says so for a moment', async () => {
    stubMessages([
      { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'Frage' }] },
      { id: 'm2', role: 'assistant', parts: [{ type: 'text', text: '**Fett**' }, toolPart('list_decks', {}, []), { type: 'text', text: 'Ende.' }] },
    ])
    const writeText = vi.fn(() => Promise.resolve())
    vi.spyOn(navigator.clipboard, 'writeText').mockImplementation(writeText)
    const component = await mountThread()
    const buttons = component.findAll('button[aria-label="Nachricht kopieren"]')
    expect(buttons).toHaveLength(2)
    await buttons[1]!.trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenCalledWith('**Fett**\n\nEnde.')
    expect(buttons[1]!.attributes('aria-label')).toBe('Kopiert')
  })
})

describe('AssistantChatThread: screen readers and the keyboard (#203)', () => {
  it.each([['de', ['Du:', 'Assistent:']], ['en', ['You:', 'Assistant:']]] as const)('says who wrote a message (%s)', async (locale, speakers) => {
    await setTestLocale(locale)
    stubMessages(searchConversation())
    const component = await mountThread()
    const first = component.findAll('article').slice(0, 2)
    expect(first.map(article => article.find('.sr-only').text())).toEqual(speakers)
    expect(first.map(article => article.text().startsWith(article.find('.sr-only').text()))).toEqual([true, true])
  })

  it.each([
    { pointer: 'a mouse', fine: true, target: 'textarea' },
    { pointer: 'touch', fine: false, target: '[data-testid="assistant-thread"]' },
  ])('with $pointer, the focus of a clicked "Antwort neu erzeugen" and "Erneut versuchen" goes to $target', async ({ fine, target }) => {
    vi.stubGlobal('matchMedia', () => ({ matches: fine }))
    stubMessages(searchConversation())
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(httpErrorResponse(500, 'internal'))))
    const component = await mountThread()
    document.body.append(component.element.parentElement ?? component.element)

    for (const label of ['Antwort neu erzeugen', 'Erneut versuchen']) {
      await vi.waitFor(() => expect(findButton(component, label)).toBeTruthy())
      const button = findButton(component, label)!
      ;(button.element as HTMLElement).focus()
      await button.trigger('click')
      await flushPromises()
      expect(document.activeElement).toBe(component.find(target).element)
    }
  })

  it('keeps the focus after "Senden" and "Abbrechen", whose button is disabled in between', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    stubMessages([])
    const stream = controlledUiStream()
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(stream.response)))
    const component = await mountThread()
    document.body.append(component.element.parentElement ?? component.element)
    await component.find('textarea').setValue('langsame antwort')

    for (const label of ['Senden', 'Abbrechen']) {
      const button = findButton(component, label)!
      ;(button.element as HTMLElement).focus()
      await button.trigger('click')
      await flushPromises()
      expect(document.activeElement).toBe(component.find('textarea').element)
    }
  })
})

describe('AssistantChatThread: the server\'s state wins (#203)', () => {
  const MESSAGES_URL = '/api/assistant/chat/conv-1/messages'
  const QUESTION: AssistantUIMessage = { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'Hallo' }] }
  const ANSWER: AssistantUIMessage = { id: 'a1', role: 'assistant', parts: [{ type: 'text', text: 'Hallo zurück.', state: 'done' }] }

  type Server = { messages: AssistantUIMessage[], running?: boolean, online?: boolean, gone?: boolean }

  /** `GET …/messages` answers with `server` as it is then. */
  function stubServer(server: Server, extra: (url: string) => unknown = () => null) {
    const fetchMock = vi.fn((url: string): Promise<unknown> => {
      if (url !== MESSAGES_URL) {
        return Promise.resolve(extra(url))
      }
      if (server.gone) {
        return Promise.reject(Object.assign(new Error('404'), { data: { statusCode: 404, data: { code: 'conversation_not_found' } } }))
      }
      return server.online === false
        ? Promise.reject(new Error('offline'))
        : Promise.resolve({ conversation: conversationSummary(), messages: server.messages, running: server.running ?? false })
    })
    vi.stubGlobal('$fetch', fetchMock)
    return { calls: (url: string) => fetchMock.mock.calls.filter(([called]) => called === url).length }
  }

  function stubTurns(...answers: Array<(init: { body: string }) => Promise<Response>>) {
    const fetchMock = vi.fn((_url: string, init: { body: string }) => answers[Math.min(fetchMock.mock.calls.length, answers.length) - 1]!(init))
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  const notice = (component: Component) => component.find('[data-testid="assistant-notice"]')
  const retry = (component: Component) => findButton(component, 'Erneut versuchen')!.trigger('click')
  const connectionLost = () => Promise.reject(new TypeError('Failed to fetch'))
  const answered = () => Promise.resolve(uiStreamResponse(textAnswer('a9', 'Neue Antwort.')))

  it('waits for a turn that still runs on the server, then shows its answer', async () => {
    const server: Server = { messages: [QUESTION], running: true }
    const requests = stubServer(server)
    const component = await mountThread()
    expect(component.find('[data-testid="assistant-thread"]').text()).toContain('Arbeitet…')
    expect(notice(component).exists()).toBe(false)
    // The next message can be written, but not sent; there is no stream to stop.
    await component.find('textarea').setValue('Und dann?')
    expect(component.find('textarea').element.disabled).toBe(false)
    expect(findButton(component, 'Senden')!.attributes('disabled')).toBeDefined()
    expect(findButton(component, 'Abbrechen')).toBeFalsy()

    // Steps the turn has finished show; it is still at work, and a lost request changes nothing.
    server.messages = [QUESTION, { ...ANSWER, parts: [toolPart('list_decks', {}, [])] }]
    await vi.waitFor(() => expect(component.text()).toContain('Listet deine Decks'), { timeout: 4000 })
    expect(component.text().match(/Arbeitet…/g)).toHaveLength(1)
    expect(findButton(component, 'Antwort neu erzeugen')).toBeFalsy()
    server.online = false
    const usageBefore = requests.calls('/api/assistant/usage')
    const loads = requests.calls(MESSAGES_URL)
    await vi.waitFor(() => expect(requests.calls(MESSAGES_URL)).toBeGreaterThan(loads), { timeout: 4000 })
    expect(component.text()).toContain('Arbeitet…')

    Object.assign(server, { messages: [QUESTION, ANSWER], running: false, online: true })
    await vi.waitFor(() => expect(component.text()).toContain('Hallo zurück.'), { timeout: 4000 })
    expect(component.text()).not.toContain('Arbeitet…')
    expect(component.find('p[role="status"]').text()).toBe('Die Antwort ist fertig.')
    expect(findButton(component, 'Senden')!.attributes('disabled')).toBeUndefined()
    expect(findButton(component, 'Antwort neu erzeugen')).toBeTruthy()
    expect(emitted(component, 'turnEnd')).toHaveLength(1)
    expect(requests.calls('/api/assistant/usage')).toBe(usageBefore + 1)
  }, 15_000)

  it('stops asking once the thread is gone', async () => {
    const requests = stubServer({ messages: [QUESTION], running: true })
    const component = await mountThread()
    component.unmount()
    await new Promise(resolve => setTimeout(resolve, 2300))
    expect(requests.calls(MESSAGES_URL)).toBe(1)
  })

  it('a retry shows the answer that came meanwhile instead of replacing it', async () => {
    const server: Server = { messages: [QUESTION] }
    stubServer(server)
    const turns = stubTurns(answered)
    const component = await mountThread()
    expect(notice(component).attributes('data-kind')).toBe('unanswered')

    server.messages = [QUESTION, ANSWER]
    await retry(component)
    await vi.waitFor(() => expect(component.text()).toContain('Hallo zurück.'))
    expect(turns).not.toHaveBeenCalled()
    expect(notice(component).exists()).toBe(false)
  })

  it('a retry waits for a turn that runs; a message the server never got goes back to the composer', async () => {
    const server: Server = { messages: [QUESTION] }
    stubServer(server)
    const turns = stubTurns(() => Promise.resolve(httpErrorResponse(409, 'turn_in_progress')))
    const component = await mountThread()
    // Another tab asks at the same moment.
    server.running = true
    component.findComponent(AssistantComposer).vm.$emit('send', { text: 'Was ist das?', files: [PHOTO] })
    await vi.waitFor(() => expect(notice(component).attributes('data-kind')).toBe('error'))

    await retry(component)
    await vi.waitFor(() => expect(component.find('[data-testid="assistant-thread"]').text()).toContain('Arbeitet…'))
    await flushPromises()
    expect(component.find('textarea').element.value).toBe('Was ist das?')
    expect(component.findAll('form img')).toHaveLength(1)
    expect(component.find('[data-testid="assistant-thread"]').text()).not.toContain('Was ist das?')
    expect(turns).toHaveBeenCalledTimes(1)
  })

  it('a message lost on a dropped connection is sent again; the answer before it stays', async () => {
    const server: Server = { messages: [QUESTION, ANSWER] }
    stubServer(server)
    const turns = stubTurns(connectionLost, answered)
    const component = await mountThread()
    await sendText(component, 'Und dann?')
    await vi.waitFor(() => expect(notice(component).attributes('data-kind')).toBe('error'))

    await retry(component)
    await vi.waitFor(() => expect(component.text()).toContain('Neue Antwort.'))
    expect(postedBody(turns)).toMatchObject({ trigger: 'submit-message', message: { id: (postedBody(turns, 0).message as { id: string }).id, parts: [{ type: 'text', text: 'Und dann?' }] } })
    expect(component.text()).toContain('Hallo zurück.')
    expect(component.findAll('article')).toHaveLength(4)
  })

  it('a message whose response got lost after the server stored it is answered, not sent twice', async () => {
    const server: Server = { messages: [] }
    stubServer(server)
    const turns = stubTurns((init) => {
      server.messages = [storedQuestion(init)]
      return connectionLost()
    }, answered)
    const component = await mountThread()
    await sendText(component, 'Hallo')
    await vi.waitFor(() => expect(notice(component).exists()).toBe(true))
    await retry(component)
    await vi.waitFor(() => expect(component.text()).toContain('Neue Antwort.'))
    expect(postedBody(turns)).toMatchObject({ trigger: 'regenerate-message', lastMessageId: server.messages[0]!.id })
  })

  it('keeps the error and the message while the server can\'t be asked, and says so for a stored question', async () => {
    const server: Server = { messages: [QUESTION] }
    stubServer(server)
    const turns = stubTurns(connectionLost)
    const component = await mountThread()
    server.online = false
    await retry(component)
    await vi.waitFor(() => expect(notice(component).attributes('data-kind')).toBe('error'))
    expect(notice(component).text()).toContain('Die Verbindung wurde unterbrochen.')
    expect(turns).not.toHaveBeenCalled()

    await sendText(component, 'Und dann?')
    for (let attempt = 0; attempt < 2; attempt++) {
      await vi.waitFor(() => expect(findButton(component, 'Erneut versuchen')).toBeTruthy())
      await retry(component)
    }
    await vi.waitFor(() => expect(notice(component).attributes('data-kind')).toBe('error'))
    expect(turns).toHaveBeenCalledTimes(1)
    expect(component.find('[data-testid="assistant-thread"]').text()).toContain('Und dann?')
  })

  it('an error is over with the next message, also one from a retry without a connection', async () => {
    const server: Server = { messages: [] }
    stubServer(server)
    const turns = stubTurns(connectionLost, answered)
    const component = await mountThread()
    await sendText(component, 'Hallo')
    await vi.waitFor(() => expect(notice(component).exists()).toBe(true))
    server.online = false
    await retry(component)
    await vi.waitFor(() => expect(notice(component).attributes('data-kind')).toBe('error'))

    await sendText(component, 'Und jetzt?')
    await vi.waitFor(() => expect(component.text()).toContain('Neue Antwort.'))
    await flushPromises()
    expect(turns).toHaveBeenCalledTimes(2)
    expect(notice(component).exists()).toBe(false)
    expect(findButton(component, 'Antwort neu erzeugen')).toBeTruthy()
  })

  it('keeps the error of a turn that failed during a tool call once its stored steps are there; a retry answers it', async () => {
    const server: Server = { messages: [] }
    const requests = stubServer(server)
    const turns = stubTurns((init) => {
      server.messages = [storedQuestion(init), {
        id: 'a1',
        role: 'assistant',
        parts: [{ type: 'tool-search_catalog', toolCallId: 'c1', state: 'output-error', input: {}, errorText: 'The turn ended before this tool call finished.' }],
      }]
      return Promise.resolve(uiStreamResponse([
        { type: 'start', messageId: 'a1' },
        { type: 'start-step' },
        { type: 'tool-input-start', toolCallId: 'c1', toolName: 'search_catalog' },
        { type: 'error', errorText: 'assistant_busy' },
      ]))
    }, answered)
    const component = await mountThread()
    await sendText(component, 'Suche')
    await vi.waitFor(() => expect(component.find('[data-outcome="error"]').exists()).toBe(true), { timeout: 3000 })
    expect(requests.calls(MESSAGES_URL)).toBe(2)
    expect(notice(component).attributes('data-kind')).toBe('error')
    expect(notice(component).text()).toContain('ausgelastet')

    await retry(component)
    await vi.waitFor(() => expect(component.text()).toContain('Neue Antwort.'))
    expect(postedBody(turns)).toMatchObject({ trigger: 'regenerate-message', lastMessageId: 'a1' })
    expect(notice(component).exists()).toBe(false)
  })

  // Chrome's and Firefox's error when an answer breaks off midway.
  it.each(['network error', 'Error in input stream'])('a connection lost during a tool call ("%s"): the answer the server finished is the outcome, without an error', async (message) => {
    const server: Server = { messages: [] }
    stubServer(server)
    const stream = controlledUiStream()
    const turns = stubTurns((init) => {
      server.messages = [storedQuestion(init), ANSWER]
      return Promise.resolve(stream.response)
    })
    const component = await mountThread()
    await sendText(component, 'Hallo')
    stream.push({ type: 'start', messageId: 'a1' })
    stream.push({ type: 'start-step' })
    stream.push({ type: 'tool-input-start', toolCallId: 'c1', toolName: 'search_catalog' })
    await flushPromises()
    stream.fail(new TypeError(message))
    await vi.waitFor(() => expect(component.text()).toContain('Hallo zurück.'), { timeout: 3000 })
    expect(notice(component).exists()).toBe(false)
    expect(turns).toHaveBeenCalledTimes(1)
  })

  it.each(['network error', 'Error in input stream'])('a connection lost in the middle of a text ("%s"): the retry first shows what the server finished', async (message) => {
    const server: Server = { messages: [] }
    stubServer(server)
    const stream = controlledUiStream()
    const turns = stubTurns((init) => {
      server.messages = [storedQuestion(init), ANSWER]
      return Promise.resolve(stream.response)
    })
    const component = await mountThread()
    await sendText(component, 'Hallo')
    textAnswer('a1', 'Hal').slice(0, 4).forEach(stream.push)
    await flushPromises()
    stream.fail(new TypeError(message))
    await vi.waitFor(() => expect(notice(component).exists()).toBe(true))
    expect(notice(component).text()).toContain('Die Verbindung wurde unterbrochen')

    await retry(component)
    await vi.waitFor(() => expect(component.text()).toContain('Hallo zurück.'))
    await flushPromises()
    expect(notice(component).exists()).toBe(false)
    expect(turns).toHaveBeenCalledTimes(1)
  })

  it('a retry never answers another tab\'s question; that one\'s own state shows', async () => {
    const server: Server = { messages: [QUESTION] }
    stubServer(server)
    const turns = stubTurns(answered)
    const component = await mountThread()
    server.messages = [QUESTION, { id: 'u2', role: 'user', parts: [{ type: 'text', text: 'Und das?' }, { type: 'data-image', data: { index: 1 } }] }]
    await retry(component)
    await vi.waitFor(() => expect(component.text()).toContain('Und das?'))
    await flushPromises()
    expect(turns).not.toHaveBeenCalled()
    expect(notice(component).text()).toContain('Fotos werden nicht gespeichert')

    server.messages = [QUESTION, { id: 'u2', role: 'user', parts: [{ type: 'text', text: 'Und das?' }] }]
    component.unmount()
    const other = await mountThread()
    server.messages = [...server.messages, { id: 'u3', role: 'user', parts: [{ type: 'text', text: 'Noch eine' }] }]
    await retry(other)
    await vi.waitFor(() => expect(other.text()).toContain('Noch eine'))
    await flushPromises()
    expect(turns).not.toHaveBeenCalled()
    // Offered for the new one now.
    await retry(other)
    await vi.waitFor(() => expect(other.text()).toContain('Neue Antwort.'))
    expect(postedBody(turns)).toMatchObject({ trigger: 'regenerate-message', lastMessageId: 'u3' })
  })

  it('stops waiting for a turn whose conversation was deleted, and says that it is gone', async () => {
    const server: Server = { messages: [QUESTION], running: true }
    const requests = stubServer(server)
    const component = await mountThread()
    expect(component.text()).toContain('Arbeitet…')
    server.gone = true
    await vi.waitFor(() => expect(component.find('[data-testid="assistant-thread"]').exists()).toBe(false), { timeout: 4000 })
    expect(notice(component).text()).toContain('Unterhaltung nicht gefunden.')
    expect(component.find('textarea').exists()).toBe(false)
    expect(emitted(component, 'turnEnd')).toHaveLength(1)
    const loads = requests.calls(MESSAGES_URL)
    await new Promise(resolve => setTimeout(resolve, 2300))
    expect(requests.calls(MESSAGES_URL)).toBe(loads)
  }, 10_000)

  it.each([
    ['the start page\'s message', { route: THREAD_ROUTE }, {}, { text: 'Was ist das?', files: [PHOTO] }],
    ['an old link\'s prompt', {}, { initialPrompt: 'Was ist das?' }, null],
  ] as const)('puts %s into the composer when the thread it opens has a turn running', async (_label, options, props, draft) => {
    stubServer({ messages: [QUESTION], running: true })
    const turns = stubTurns(answered)
    if (draft) {
      await handOver({ text: draft.text, files: [...draft.files] })
    }
    const component = await mountThread(props, options)
    await flushPromises()
    expect(component.text()).toContain('Arbeitet…')
    expect(component.find('textarea').element.value).toBe('Was ist das?')
    expect(component.findAll('form img')).toHaveLength(draft ? 1 : 0)
    expect(turns).not.toHaveBeenCalled()
  })

  it.each(['conversation_changed', 'regenerate_not_allowed'])('loads the thread again when the server refuses to regenerate with %s', async (code) => {
    const server: Server = { messages: [QUESTION, ANSWER] }
    stubServer(server)
    const turns = stubTurns(() => {
      server.messages = [QUESTION, ANSWER, { id: 'u2', role: 'user', parts: [{ type: 'text', text: 'Aus dem anderen Tab' }] }, { ...ANSWER, id: 'a2', parts: [{ type: 'text', text: 'Dort geantwortet.' }] }]
      return Promise.resolve(httpErrorResponse(409, code))
    })
    const component = await mountThread()
    await findButton(component, 'Antwort neu erzeugen')!.trigger('click')
    await vi.waitFor(() => expect(component.text()).toContain('Dort geantwortet.'))
    expect(postedBody(turns)).toMatchObject({ trigger: 'regenerate-message', lastMessageId: 'a1' })
    expect(component.text()).toContain('Hallo zurück.')
    expect(component.find('[role="alert"]').exists()).toBe(false)
  })

  it('keeps the answer a refused regenerate didn\'t delete', async () => {
    stubServer({ messages: [QUESTION, ANSWER] })
    const turns = stubTurns(() => Promise.resolve(httpErrorResponse(409, 'turn_in_progress')), answered)
    const component = await mountThread()
    await findButton(component, 'Antwort neu erzeugen')!.trigger('click')
    await vi.waitFor(() => expect(notice(component).text()).toContain('Es läuft bereits eine Anfrage.'))
    expect(component.text()).toContain('Hallo zurück.')
    await retry(component)
    await vi.waitFor(() => expect(component.text()).toContain('Neue Antwort.'))
    expect(postedBody(turns)).toMatchObject({ trigger: 'regenerate-message', lastMessageId: 'a1' })
  })

  it('keeps a question\'s photos after a cancel and sends them along with the retry', async () => {
    const server: Server = { messages: [] }
    stubServer(server)
    const stream = controlledUiStream()
    const turns = stubTurns((init) => {
      server.messages = [storedQuestion(init), { id: 'a1', role: 'assistant', metadata: { cancelled: true }, parts: [] }]
      return Promise.resolve(stream.response)
    }, answered)
    const component = await mountThread()
    component.findComponent(AssistantComposer).vm.$emit('send', { text: 'Was ist das?', files: [PHOTO] })
    await vi.waitFor(() => expect(turns).toHaveBeenCalledTimes(1))
    await findButton(component, 'Abbrechen')!.trigger('click')
    await vi.waitFor(() => expect(notice(component).attributes('data-kind')).toBe('cancelled'), { timeout: 3000 })
    expect(component.find('[data-testid="assistant-thread"] img').attributes('src')).toBe(PHOTO.url)

    await retry(component)
    await vi.waitFor(() => expect(component.text()).toContain('Neue Antwort.'))
    expect(postedBody(turns)).toMatchObject({ trigger: 'regenerate-message', lastMessageId: 'a1', files: [PHOTO] })
  })

  it.each([
    ['de', 'Fotos werden nicht gespeichert', 'Erneut versuchen', 'Antwort neu erzeugen'],
    ['en', 'Photos aren\'t stored', 'Try again', 'Regenerate the answer'],
  ] as const)('doesn\'t answer a question again whose photos are gone (%s)', async (locale, hint, retryLabel, regenerateLabel) => {
    await setTestLocale(locale)
    const question: AssistantUIMessage = { ...QUESTION, parts: [...QUESTION.parts, { type: 'data-image', data: { index: 1 } }] }
    stubServer({ messages: [question] })
    const unanswered = await mountThread()
    expect(notice(unanswered).text()).toContain(hint)
    expect(findButton(unanswered, retryLabel)).toBeFalsy()
    unanswered.unmount()

    // Cancelled: said once, for the question that can still be asked again.
    const cancelledAnswer: AssistantUIMessage = { id: 'a1', role: 'assistant', metadata: { cancelled: true }, parts: [] }
    stubServer({ messages: [question, cancelledAnswer, { ...question, id: 'u2' }, { ...cancelledAnswer, id: 'a2' }] })
    const cancelled = await mountThread()
    const notices = cancelled.findAll('[data-testid="assistant-notice"]')
    expect(notices.map(item => item.attributes('data-kind'))).toEqual(['cancelled', 'cancelled'])
    expect(notices.map(item => item.text().includes(hint))).toEqual([false, true])
    expect(findButton(cancelled, retryLabel)).toBeFalsy()
    cancelled.unmount()

    stubServer({ messages: [question, ANSWER] })
    const component = await mountThread()
    expect(component.text()).toContain('Hallo zurück.')
    expect(findButton(component, regenerateLabel)).toBeFalsy()
  })

  it('a conversation that can\'t be loaded says so with a retry, then goes on with the message that waits', async () => {
    const server: Server = { messages: [], online: false }
    stubServer(server)
    const turns = stubTurns(answered)
    await handOver({ text: 'Hallo', files: [] })
    const component = await mountThread({}, { route: THREAD_ROUTE })
    expect(notice(component).attributes('data-kind')).toBe('error')
    expect(notice(component).text()).toContain('Die Unterhaltung konnte nicht geladen werden.')

    await retry(component)
    await flushPromises()
    expect(notice(component).exists()).toBe(true)
    expect(turns).not.toHaveBeenCalled()

    server.online = true
    await retry(component)
    await vi.waitFor(() => expect(component.text()).toContain('Neue Antwort.'))
    expect(postedBody(turns).message).toMatchObject({ parts: [{ type: 'text', text: 'Hallo' }] })
    expect(turns).toHaveBeenCalledTimes(1)
  })
})

describe('AssistantChatThread: regenerate', () => {
  it('offers "Antwort neu erzeugen" on the last answer while its proposals are pending, not after one was applied', async () => {
    stubMessages(searchConversation(), (url, options) =>
      url === '/api/assistant/chat/actions/action-1/apply' && options?.method === 'POST'
        ? { action: pendingAction({ status: 'applied' }) }
        : null)
    const fetchMock = vi.fn(() => Promise.resolve(uiStreamResponse(textAnswer('a3', 'Neue Antwort.'))))
    vi.stubGlobal('fetch', fetchMock)

    const component = await mountThread()
    expect(findButton(component, 'Antwort neu erzeugen')).toBeTruthy()

    await findButton(component, 'Übernehmen')!.trigger('click')
    await flushPromises()
    expect(findButton(component, 'Antwort neu erzeugen')).toBeFalsy()
  })

  it('regenerates the last answer', async () => {
    stubMessages(searchConversation())
    const fetchMock = vi.fn(() => Promise.resolve(uiStreamResponse(textAnswer('a3', 'Neue Antwort.'))))
    vi.stubGlobal('fetch', fetchMock)

    const component = await mountThread()
    await findButton(component, 'Antwort neu erzeugen')!.trigger('click')
    await flushPromises()
    await vi.waitFor(() => expect(component.text()).toContain('Neue Antwort.'))
    expect(postedBody(fetchMock)).toMatchObject({ trigger: 'regenerate-message' })
    expect(component.text()).not.toContain('Ich habe 1 Karte gefunden')
  })
})

describe('AssistantChatThread: card names in chips and collapsed reasoning (#128)', () => {
  const DARK_MAGICIAN = { id: 46986414, name: 'Dark Magician', nameDe: 'Dunkler Magier', type: 'Normal Monster' }

  function getCardConversation(): AssistantUIMessage[] {
    return [
      { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'zeige karte 46986414' }] },
      { id: 'm2', role: 'assistant', parts: [toolPart('get_card', { id: 46986414 }, DARK_MAGICIAN), { type: 'text', text: 'Kartendetails gelesen.', state: 'done' }] },
    ]
  }

  it('names a stored get_card call by the card\'s name in the card language', async () => {
    stubMessages(getCardConversation())
    const german = await mountThread()
    expect(german.find('[data-testid="assistant-tool"]').text()).toContain('Liest Kartendetails: Dunkler Magier')
    german.unmount()

    await setTestLocale('en')
    const english = await mountThread()
    expect(english.find('[data-testid="assistant-tool"]').text()).toContain('Reading card details: Dark Magician')
  })

  it('shows the id while get_card runs, and the name once its result is there', async () => {
    stubMessages([])
    const stream = controlledUiStream()
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(stream.response)))
    const component = await mountThread()
    await sendText(component, 'zeige karte 46986414')

    stream.push({ type: 'start', messageId: 'a1' })
    stream.push({ type: 'start-step' })
    stream.push({ type: 'tool-input-available', toolCallId: 'c1', toolName: 'get_card', input: { id: 46986414 } })
    await flushPromises()
    await vi.waitFor(() => expect(component.find('[data-outcome="running"]').exists()).toBe(true))
    expect(component.find('[data-testid="assistant-tool"]').text()).toContain('Liest Kartendetails: 46986414')

    stream.push({ type: 'tool-output-available', toolCallId: 'c1', output: { result: DARK_MAGICIAN } })
    await flushPromises()
    await vi.waitFor(() => expect(component.find('[data-outcome="ok"]').exists()).toBe(true))
    expect(component.find('[data-testid="assistant-tool"]').text()).toContain('Liest Kartendetails: Dunkler Magier')
    stream.push({ type: 'finish-step' })
    stream.push({ type: 'finish', finishReason: 'stop' })
    stream.close()
    await flushPromises()
  })

  it('keeps streaming reasoning collapsed with the shimmer; the user opens it and it stays open', async () => {
    stubMessages([])
    const first = controlledUiStream()
    const second = controlledUiStream()
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(first.response)
      .mockResolvedValueOnce(second.response))
    const component = await mountThread()
    const trigger = () => component.findAll('[data-testid="assistant-reasoning"] button').at(-1)!
    const THINKING = 'Denkt nach…'

    await sendText(component, 'denk nach')
    first.push({ type: 'start', messageId: 'a1' })
    first.push({ type: 'start-step' })
    first.push({ type: 'reasoning-start', id: 'r1' })
    first.push({ type: 'reasoning-delta', id: 'r1', delta: 'Ich überlege kurz.' })
    await flushPromises()
    await vi.waitFor(() => expect(component.find('[data-testid="assistant-reasoning"]').exists()).toBe(true))
    await flushPromises()
    expect(trigger().attributes('aria-expanded')).toBe('false')
    expect(trigger().text()).toContain(THINKING)

    await trigger().trigger('click')
    await flushPromises()
    expect(trigger().attributes('aria-expanded')).toBe('true')

    first.push({ type: 'reasoning-delta', id: 'r1', delta: ' Noch etwas.' })
    first.push({ type: 'reasoning-end', id: 'r1' })
    first.push({ type: 'text-start', id: 't1' })
    first.push({ type: 'text-delta', id: 't1', delta: 'Fertig überlegt.' })
    first.push({ type: 'text-end', id: 't1' })
    first.push({ type: 'finish-step' })
    first.push({ type: 'finish', finishReason: 'stop' })
    first.close()
    await flushPromises()
    await vi.waitFor(() => expect(findButton(component, 'Senden')).toBeTruthy())
    expect(trigger().attributes('aria-expanded')).toBe('true')
    expect(trigger().text()).toBe('Nachgedacht')

    // The next turn's reasoning starts collapsed again.
    await sendText(component, 'denk nach')
    second.push({ type: 'start', messageId: 'a2' })
    second.push({ type: 'start-step' })
    second.push({ type: 'reasoning-start', id: 'r2' })
    second.push({ type: 'reasoning-delta', id: 'r2', delta: 'Ich überlege noch mal.' })
    await flushPromises()
    await vi.waitFor(() => expect(component.findAll('[data-testid="assistant-reasoning"]')).toHaveLength(2))
    await flushPromises()
    expect(trigger().attributes('aria-expanded')).toBe('false')
    expect(trigger().text()).toContain(THINKING)
    second.push({ type: 'reasoning-end', id: 'r2' })
    second.push({ type: 'finish', finishReason: 'stop' })
    second.close()
    await flushPromises()
  })

  it('doesn\'t shimmer for reasoning a turn that ended left "streaming"', async () => {
    stubMessages([
      { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'Hallo' }] },
      { id: 'm2', role: 'assistant', parts: [{ type: 'reasoning', text: 'Der Nutzer grüßt.', state: 'streaming' }] },
    ])
    const component = await mountThread()
    const trigger = component.find('[data-testid="assistant-reasoning"] button')
    expect(trigger.attributes('aria-expanded')).toBe('false')
    expect(trigger.text()).toBe('Nachgedacht')
  })
})

describe('AssistantChatThread: the title request after a turn (#129)', () => {
  function titleCalls(fetchMock: ReturnType<typeof stubMessages>) {
    return fetchMock.mock.calls.filter(([url]) => url === '/api/assistant/chat/conv-1/title')
  }

  it('asks the server to name the conversation after a completed turn, and reports a new title', async () => {
    const fetchMock = stubMessages([], url => url === '/api/assistant/chat/conv-1/title'
      ? { generated: true, conversation: conversationSummary({ title: 'Thema: Hallo' }) }
      : null)
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(uiStreamResponse(textAnswer('a1', 'Hallo!')))))

    const component = await mountThread()
    await sendText(component, 'Hallo')
    await vi.waitFor(() => expect(emitted(component, 'titleChange')).toHaveLength(1))
    expect(titleCalls(fetchMock)).toEqual([['/api/assistant/chat/conv-1/title', { method: 'POST' }]])
    expect(emitted(component, 'turnEnd')).toHaveLength(1)
    // The thread's summary follows (the page's header reads it).
    expect(emitted(component, 'loaded')!.at(-1)).toEqual([conversationSummary({ title: 'Thema: Hallo' })])
  })

  it('reports nothing when the title stayed', async () => {
    const fetchMock = stubMessages([], url => url === '/api/assistant/chat/conv-1/title'
      ? { generated: false, conversation: conversationSummary() }
      : null)
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(uiStreamResponse(textAnswer('a1', 'Hallo!')))))

    const component = await mountThread()
    await sendText(component, 'Hallo')
    await vi.waitFor(() => expect(titleCalls(fetchMock)).toHaveLength(1))
    await flushPromises()
    expect(emitted(component, 'titleChange')).toBeUndefined()
  })

  it.each([
    ['an HTTP error', () => Promise.resolve(httpErrorResponse(503, 'assistant_not_configured'))],
    ['a stream error', () => Promise.resolve(uiStreamResponse([{ type: 'start', messageId: 'a1' }, { type: 'error', errorText: 'assistant_busy' }]))],
  ])('doesn\'t ask after a turn that ended with %s', async (_label, answer) => {
    const fetchMock = stubMessages([])
    vi.stubGlobal('fetch', vi.fn(answer))
    const component = await mountThread()
    await sendText(component, 'Hallo')
    await vi.waitFor(() => expect(emitted(component, 'turnEnd')).toHaveLength(1))
    await flushPromises()
    expect(titleCalls(fetchMock)).toHaveLength(0)
  })

  it('doesn\'t ask after a cancelled turn', async () => {
    const fetchMock = stubMessages([])
    const stream = controlledUiStream()
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(stream.response)))
    const component = await mountThread()
    await sendText(component, 'Erzähl')
    stream.push({ type: 'start', messageId: 'a1' })
    stream.push({ type: 'start-step' })
    stream.push({ type: 'text-start', id: 't' })
    stream.push({ type: 'text-delta', id: 't', delta: 'Es war einmal' })
    await flushPromises()
    await vi.waitFor(() => expect(component.text()).toContain('Es war einmal'))

    await findButton(component, 'Abbrechen')!.trigger('click')
    await vi.waitFor(() => expect(emitted(component, 'turnEnd')).toHaveLength(1), { timeout: 4000 })
    await flushPromises()
    expect(titleCalls(fetchMock)).toHaveLength(0)
  })

  it('doesn\'t ask once the user has sent more than three messages', async () => {
    const earlier: AssistantUIMessage[] = [1, 2, 3].flatMap(index => [
      { id: `u${index}`, role: 'user' as const, parts: [{ type: 'text' as const, text: `Frage ${index}` }] },
      { id: `a${index}`, role: 'assistant' as const, parts: [{ type: 'text' as const, text: `Antwort ${index}`, state: 'done' as const }] },
    ])
    const fetchMock = stubMessages(earlier)
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(uiStreamResponse(textAnswer('a4', 'Antwort 4')))))
    const component = await mountThread()
    await sendText(component, 'Frage 4')
    await vi.waitFor(() => expect(emitted(component, 'turnEnd')).toHaveLength(1))
    await flushPromises()
    expect(titleCalls(fetchMock)).toHaveLength(0)
  })

  it('shows no error when the title request fails', async () => {
    const fetchMock = stubMessages([], url => url === '/api/assistant/chat/conv-1/title'
      ? Promise.reject(new Error('500'))
      : null)
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(uiStreamResponse(textAnswer('a1', 'Hallo!')))))

    const component = await mountThread()
    await sendText(component, 'Hallo')
    await vi.waitFor(() => expect(titleCalls(fetchMock)).toHaveLength(1))
    await flushPromises()
    expect(component.find('[role="alert"]').exists()).toBe(false)
    expect(emitted(component, 'titleChange')).toBeUndefined()
    expect(findButton(component, 'Senden')).toBeTruthy()
  })
})

describe('AssistantChatThread: the usage budget (#203)', () => {
  const USAGE_URL = '/api/assistant/usage'

  function usageCalls(fetchMock: ReturnType<typeof stubMessages>) {
    return fetchMock.mock.calls.filter(([url]) => url === USAGE_URL).length
  }

  function field(component: Component) {
    return component.find('textarea').element as HTMLTextAreaElement
  }

  function disabled(component: Component, label: string) {
    return findButton(component, label)?.attributes('disabled') !== undefined
  }

  it('asks for the usage on load, after a turn and after the title request', async () => {
    let usage = usageBudget()
    let resolveTitle: (value: unknown) => void = () => {}
    const fetchMock = stubMessages([], (url) => {
      if (url === USAGE_URL) {
        return usage
      }
      return url.endsWith('/title') ? new Promise(resolve => (resolveTitle = resolve)) : null
    })
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(uiStreamResponse(textAnswer('a1', 'Hallo!')))))

    const component = await mountThread()
    const meter = () => component.find('[data-testid="assistant-usage-meter"]').text()
    expect(usageCalls(fetchMock)).toBe(1)
    expect(meter()).toBe('23\u00A0%')

    usage = usageBudget({ windows: [{ key: '5h', percent: 40, exhausted: false, resetsAt: null }] })
    await sendText(component, 'Hallo')
    await vi.waitFor(() => expect(meter()).toBe('40\u00A0%'))
    expect(usageCalls(fetchMock)).toBe(2)

    usage = usageBudget({ windows: [{ key: '5h', percent: 41, exhausted: false, resetsAt: null }] })
    resolveTitle({ generated: false, conversation: conversationSummary() })
    await vi.waitFor(() => expect(meter()).toBe('41\u00A0%'))
    expect(usageCalls(fetchMock)).toBe(3)
  })

  it.each([
    ['a failed turn', async (component: Component) => {
      vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(uiStreamResponse([{ type: 'start', messageId: 'a1' }, { type: 'error', errorText: 'assistant_busy' }]))))
      await sendText(component, 'Hallo')
    }],
    ['a cancelled turn', async (component: Component) => {
      const stream = controlledUiStream()
      vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(stream.response)))
      await sendText(component, 'Hallo')
      stream.push({ type: 'start', messageId: 'a1' })
      await flushPromises()
      await findButton(component, 'Abbrechen')!.trigger('click')
    }],
  ])('asks for the usage after %s', async (_label, run) => {
    const fetchMock = stubMessages([], url => url === USAGE_URL ? usageBudget() : null)
    const component = await mountThread()
    await run(component)
    await vi.waitFor(() => expect(usageCalls(fetchMock)).toBe(2), { timeout: 4000 })
  })

  it('takes a refused message back out of the thread into the composer, with its photo', async () => {
    let usage = usageBudget()
    stubMessages(searchConversation(), url => url === USAGE_URL ? usage : null)
    const component = await mountThread()

    // Used up in another tab meanwhile.
    usage = blockedBudget()
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(httpErrorResponse(429, 'budget_exhausted', { resetsAt: '2027-01-01T18:40:00' }))))
    component.findComponent(AssistantComposer).vm.$emit('send', { text: 'Meine lange Frage', files: [{ mediaType: 'image/jpeg', url: 'data:image/jpeg;base64,AAA' }] })
    await vi.waitFor(() => expect(component.find('[data-testid="assistant-usage-blocked"]').exists()).toBe(true))

    expect(field(component).value).toBe('Meine lange Frage')
    expect(field(component).disabled).toBe(true)
    expect(component.findAll('img[src="data:image/jpeg;base64,AAA"]')).toHaveLength(1)
    expect(component.findAll('article')).toHaveLength(2)
    expect(component.find('[data-testid="assistant-thread"]').text()).not.toContain('Meine lange Frage')
    // The composer says what happened; there is no second message and nothing to retry.
    expect(component.find('[role="alert"]').exists()).toBe(false)
    expect(findButton(component, 'Erneut versuchen')).toBeFalsy()
    expect(findButton(component, 'Antwort neu erzeugen')).toBeFalsy()
    expect(disabled(component, 'Senden')).toBe(true)
  })

  it('keeps the answer when the budget refuses to regenerate it, also when the usage request fails', async () => {
    let online = true
    stubMessages(searchConversation(), url => url !== USAGE_URL ? null : online ? usageBudget() : Promise.reject(new Error('offline')))
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(httpErrorResponse(429, 'budget_exhausted', { resetsAt: null }))))
    const component = await mountThread()
    online = false

    await findButton(component, 'Antwort neu erzeugen')!.trigger('click')
    await vi.waitFor(() => expect(component.find('[data-testid="assistant-usage-blocked"]').exists()).toBe(true))
    expect(component.find('[data-testid="assistant-usage-blocked"]').text()).toBe('Limit erreicht.')
    expect(component.text()).toContain('Ich habe 1 Karte gefunden')
    expect(field(component).value).toBe('')
    expect(findButton(component, 'Antwort neu erzeugen')).toBeFalsy()
  })

  it('puts an example prompt into the composer instead of sending it when blocked', async () => {
    stubMessages([], url => url === USAGE_URL ? blockedBudget() : null)
    const streamFetch = vi.fn()
    vi.stubGlobal('fetch', streamFetch)
    const component = await mountThread({ initialPrompt: 'Welche Karten habe ich von Blue-Eyes?' })
    await flushPromises()
    expect(field(component).value).toBe('Welche Karten habe ich von Blue-Eyes?')
    expect(streamFetch).not.toHaveBeenCalled()
  })

  it('sends the start page\'s message once, photos included, and never again on a second visit (#203)', async () => {
    stubMessages([])
    const streamFetch = vi.fn(() => Promise.resolve(uiStreamResponse(textAnswer('a1', 'Testantwort'))))
    vi.stubGlobal('fetch', streamFetch)
    await handOver({ text: 'Was ist das?', files: [PHOTO] })

    const first = await mountThread({}, { route: THREAD_ROUTE })
    await vi.waitFor(() => expect(first.text()).toContain('Testantwort'))
    expect(postedBody(streamFetch).message).toMatchObject({ parts: [{ type: 'text', text: 'Was ist das?' }, { type: 'file', url: PHOTO.url }] })
    first.unmount()

    await mountThread({}, { route: THREAD_ROUTE })
    expect(streamFetch).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['is gone', (thread: { unmount: () => void }) => thread.unmount()],
    // The next page still loads its data: the address has changed, the thread is still mounted.
    ['is still mounted', () => useRouter().push('/decks')],
  ])('never sends the start page\'s message once the user left the thread, which %s; it waits as a draft (#203)', async (_, leave) => {
    let load: (data: unknown) => void = () => {}
    const slowLoad = new Promise(resolve => (load = resolve))
    vi.stubGlobal('$fetch', vi.fn((url: string) => url.endsWith('/messages') ? slowLoad : Promise.resolve(null)))
    const streamFetch = vi.fn()
    vi.stubGlobal('fetch', streamFetch)
    await handOver({ text: 'Was ist das?', files: [PHOTO] })
    const left = await mountThread({}, { route: THREAD_ROUTE })
    await leave(left)
    load({ conversation: conversationSummary(), messages: [], running: false })
    await flushPromises()

    // Another conversation is none of its business.
    stubMessages([])
    vi.mocked($fetch as unknown as () => unknown).mockImplementation(() => Promise.resolve({ conversation: conversationSummary({ id: 'conv-2' }), messages: [] }))
    const elsewhere = await mountThread({ conversationId: 'conv-2' }, { route: '/assistant/conv-2' })
    expect(field(elsewhere).value).toBe('')
    elsewhere.unmount()

    stubMessages([])
    const back = await mountThread({}, { route: THREAD_ROUTE })
    expect(field(back).value).toBe('Was ist das?')
    expect(back.findAll('form img')).toHaveLength(1)
    expect(streamFetch).not.toHaveBeenCalled()
  })

  describe('a page load on the way to the thread (#203)', () => {
    const DRAFT: Draft = { text: 'Was ist das?', files: [PHOTO] }

    /** What is left of the message after a page load: only the copy in sessionStorage. */
    async function handOverWithPageLoad(draft: Draft) {
      await handOver(draft)
      const copy = sessionStorage.getItem('assistant-handoff')
      clearAssistantHandoff()
      if (copy !== null) {
        sessionStorage.setItem('assistant-handoff', copy)
      }
    }

    it('brings the message back as a draft, once, and never sends it', async () => {
      stubMessages([])
      const streamFetch = vi.fn()
      vi.stubGlobal('fetch', streamFetch)
      await handOverWithPageLoad(DRAFT)

      vi.mocked($fetch as unknown as () => unknown).mockImplementation(() => Promise.resolve({ conversation: conversationSummary({ id: 'conv-2' }), messages: [] }))
      const elsewhere = await mountThread({ conversationId: 'conv-2' }, { route: '/assistant/conv-2' })
      expect(field(elsewhere).value).toBe('')
      elsewhere.unmount()

      stubMessages([])
      const component = await mountThread({}, { route: THREAD_ROUTE })
      expect(field(component).value).toBe('Was ist das?')
      expect(component.findAll('form img')).toHaveLength(1)
      expect(streamFetch).not.toHaveBeenCalled()
      expect(sessionStorage.getItem('assistant-handoff')).toBeNull()
      component.unmount()

      expect(field(await mountThread({}, { route: THREAD_ROUTE })).value).toBe('')
    })

    it('doesn\'t bring back a message the page before already sent', async () => {
      stubMessages([{ id: 'u1', role: 'user', parts: [{ type: 'text', text: 'Was ist das?' }, { type: 'data-image', data: { index: 1 } }] }])
      await handOverWithPageLoad(DRAFT)
      const component = await mountThread({}, { route: THREAD_ROUTE })
      expect(field(component).value).toBe('')
      expect(sessionStorage.getItem('assistant-handoff')).toBeNull()
    })

    it('keeps the copy only until the message was sent', async () => {
      stubMessages([])
      const stream = controlledUiStream()
      vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(stream.response)))
      await handOver(DRAFT)
      const component = await mountThread({}, { route: THREAD_ROUTE })
      // Under way: a page load now might be faster than the request.
      expect(sessionStorage.getItem('assistant-handoff')).toContain('Was ist das?')
      component.unmount()
      // Back on the same page, it isn't a draft as well.
      expect(field(await mountThread({}, { route: THREAD_ROUTE })).value).toBe('')
      textAnswer('a1', 'Testantwort').forEach(stream.push)
      stream.close()
      await vi.waitFor(() => expect(sessionStorage.getItem('assistant-handoff')).toBeNull())
    })

    it('brings back a message the server refused, until it is in the thread', async () => {
      stubMessages([])
      vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(httpErrorResponse(409, 'turn_in_progress'))))
      await handOver(DRAFT)
      const component = await mountThread({}, { route: THREAD_ROUTE })
      await vi.waitFor(() => expect(component.text()).toContain('Es läuft bereits eine Anfrage.'))
      expect(sessionStorage.getItem('assistant-handoff')).toContain('Was ist das?')
      component.unmount()

      const back = await mountThread({}, { route: THREAD_ROUTE })
      expect(field(back).value).toBe('Was ist das?')
      expect(back.findAll('form img')).toHaveLength(1)
    })

    it('keeps the text when the photos don\'t fit, and goes on without storage', async () => {
      stubMessages([])
      let copy: string | null = null
      const storage = {
        getItem: () => copy,
        removeItem: () => (copy = null),
        setItem: (_key: string, value: string) => {
          if (value.includes(PHOTO.url)) {
            throw new DOMException('full', 'QuotaExceededError')
          }
          copy = value
        },
      }
      vi.stubGlobal('sessionStorage', storage)
      await handOver(DRAFT)
      expect(JSON.parse(copy!)).toEqual({ conversationId: 'conv-1', draft: { text: 'Was ist das?', files: [] } })
      clearAssistantHandoff()
      expect(copy).toBeNull()

      const blocked = () => {
        throw new DOMException('blocked', 'SecurityError')
      }
      vi.stubGlobal('sessionStorage', { getItem: blocked, setItem: blocked, removeItem: blocked })
      const streamFetch = vi.fn(() => Promise.resolve(uiStreamResponse(textAnswer('a1', 'Testantwort'))))
      vi.stubGlobal('fetch', streamFetch)
      await handOver(DRAFT)
      const component = await mountThread({}, { route: THREAD_ROUTE })
      await vi.waitFor(() => expect(component.text()).toContain('Testantwort'))
      expect(streamFetch).toHaveBeenCalledTimes(1)
    })
  })

  it('gives the start page\'s message back with its photos when the budget refuses it (#203)', async () => {
    let usage = usageBudget()
    stubMessages([], url => url === USAGE_URL ? usage : null)
    vi.stubGlobal('fetch', vi.fn(() => {
      usage = blockedBudget()
      return Promise.resolve(httpErrorResponse(429, 'budget_exhausted', { resetsAt: null }))
    }))
    await handOver({ text: 'Was ist das?', files: [PHOTO] })
    const component = await mountThread({}, { route: THREAD_ROUTE })
    await vi.waitFor(() => expect(component.find('[data-testid="assistant-usage-blocked"]').exists()).toBe(true))
    expect(field(component).value).toBe('Was ist das?')
    expect(component.findAll('form img')).toHaveLength(1)
    expect(component.findAll('article')).toHaveLength(0)
  })

  it('a turn that is running can still be stopped once the budget is used up', async () => {
    let usage = usageBudget()
    stubMessages([], url => url === USAGE_URL ? usage : null)
    const stream = controlledUiStream()
    let aborted = false
    vi.stubGlobal('fetch', vi.fn((_url: string, init: { signal: AbortSignal }) => {
      init.signal.addEventListener('abort', () => (aborted = true))
      return Promise.resolve(stream.response)
    }))
    const component = await mountThread()
    await sendText(component, 'Erzähl')
    stream.push({ type: 'start', messageId: 'a1' })
    await flushPromises()

    usage = blockedBudget()
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.waitFor(() => expect(field(component).disabled).toBe(true))
    expect(disabled(component, 'Abbrechen')).toBe(false)
    await findButton(component, 'Abbrechen')!.trigger('click')
    expect(aborted).toBe(true)
  })
})
