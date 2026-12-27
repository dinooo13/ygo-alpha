// Fixtures for the assistant's client tests (AI SDK chat client,
// docs/adr/0020-assistant-on-the-ai-sdk.md): conversations as
// `GET /api/assistant/chat/:id/messages` returns them, and turns as
// `POST …/stream` streams them (the UI message stream protocol: one SSE
// `data:` line per chunk).

import type { AssistantActionView, AssistantConversationSummary, AssistantUsage } from '~~/shared/assistant-chat'
import type { AssistantUIMessage } from '~~/shared/assistant-ui'

export function conversationSummary(overrides: Partial<AssistantConversationSummary> = {}): AssistantConversationSummary {
  return {
    id: 'conv-1',
    title: 'Testkonversation',
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-01T00:05:00.000Z',
    ...overrides,
  }
}

export function pendingAction(overrides: Partial<AssistantActionView> = {}): AssistantActionView {
  return {
    id: 'action-1',
    messageId: 'm2',
    kind: 'add_to_inventory',
    summary: '1 Karte(n) zum Inventar hinzufügen: Dark Magician x2',
    payload: { items: [{ catalogCardId: 46986414, name: 'Dark Magician', quantity: 2 }] },
    status: 'pending',
    ...overrides,
  }
}

/** A usage budget as `GET /api/assistant/usage` returns it: 23 / 8 / 4 %, not blocked. */
export function usageBudget(overrides: Partial<AssistantUsage> = {}): AssistantUsage {
  return {
    limited: true,
    windows: [
      { key: '5h', percent: 23, exhausted: false, resetsAt: '2027-01-01T18:40:00' },
      { key: 'week', percent: 8, exhausted: false, resetsAt: '2027-01-06T09:05:00' },
      { key: 'month', percent: 4, exhausted: false, resetsAt: '2027-01-29T00:10:00' },
    ],
    blocked: false,
    blockedUntil: null,
    ...overrides,
  }
}

/** The same budget with its 5-hour window used up. */
export function blockedBudget(blockedUntil: string | null = '2027-01-01T18:40:00'): AssistantUsage {
  const usage = usageBudget()
  return {
    ...usage,
    windows: usage.windows.map(window => window.key === '5h' ? { ...window, percent: 100, exhausted: true, resetsAt: blockedUntil } : window),
    blocked: true,
    blockedUntil,
  }
}

/** A search, its chip, a proposal and the answer — the shape a stored turn has. */
export function searchConversation(): AssistantUIMessage[] {
  return [
    { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'suche Dark Magician' }] },
    {
      id: 'm2',
      role: 'assistant',
      metadata: { model: 'mimo-v2.6-pro' },
      parts: [
        { type: 'step-start' },
        {
          type: 'tool-search_catalog',
          toolCallId: 'call-1',
          state: 'output-available',
          input: { query: 'Dark Magician' },
          output: { result: [{ id: 46986414, name: 'Dark Magician' }] },
        },
        { type: 'tool-add_to_inventory', toolCallId: 'call-2', state: 'output-available', input: { items: [] }, output: { result: { status: 'pending_confirmation' } } },
        { type: 'data-action', id: 'action-1', data: pendingAction() },
        { type: 'step-start' },
        { type: 'text', text: 'Ich habe 1 Karte gefunden: Dark Magician.', state: 'done' },
      ],
    },
  ]
}

/** A Response streaming the given UI message chunks, all at once. */
export function uiStreamResponse(chunks: unknown[]): Response {
  const body = `${chunks.map(chunk => `data: ${JSON.stringify(chunk)}\n\n`).join('')}data: [DONE]\n\n`
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' } })
}

/** A Response whose chunks are pushed by the test, one at a time. */
export function controlledUiStream() {
  const encoder = new TextEncoder()
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const stream = new ReadableStream<Uint8Array>({
    start(value) {
      controller = value
    },
  })
  return {
    response: new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' } }),
    push: (chunk: unknown) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`)),
    close: () => {
      controller.enqueue(encoder.encode('data: [DONE]\n\n'))
      controller.close()
    },
    /** The connection breaks midway. */
    fail: (error: Error) => controller.error(error),
  }
}

/** The chunks of a plain text answer. */
export function textAnswer(id: string, text: string, metadata: Record<string, unknown> = {}): unknown[] {
  return [
    { type: 'start', messageId: id, messageMetadata: metadata },
    { type: 'start-step' },
    { type: 'text-start', id: 't1' },
    { type: 'text-delta', id: 't1', delta: text },
    { type: 'text-end', id: 't1' },
    { type: 'finish-step' },
    { type: 'finish', finishReason: 'stop' },
  ]
}

/** An HTTP error as Nitro sends it (`createError` with `data.code`). */
export function httpErrorResponse(statusCode: number, code: string, params?: Record<string, unknown>): Response {
  return new Response(JSON.stringify({ statusCode, statusMessage: 'Error', data: { code, ...(params ? { params } : {}) } }), { status: statusCode, headers: { 'content-type': 'application/json' } })
}

/** The JSON body the chat client posted (the last `fetch` call's by default). */
export function postedBody(fetchMock: { mock: { calls: unknown[][] } }, index = -1): Record<string, unknown> {
  const call = fetchMock.mock.calls.at(index)!
  return JSON.parse((call[1] as { body: string }).body) as Record<string, unknown>
}
