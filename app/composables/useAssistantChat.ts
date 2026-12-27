import { useChat } from '@ai-sdk/vue'
import { DefaultChatTransport } from 'ai'
import { ASSISTANT_TITLE_MAX_USER_MESSAGES } from '~~/shared/assistant-chat'
import type { AssistantActionView, AssistantConversationSummary, AssistantConversationTitleResult } from '~~/shared/assistant-chat'
import type { AssistantUIConversation, AssistantUIMessage, AssistantUIMessagePart } from '~~/shared/assistant-ui'
import { assistantChatErrorCode, assistantChatErrorParams, isAssistantConnectionError, isAssistantHttpError } from '~/utils/assistant-chat-error'

/** A message as the composer sends it: its text and photos (`file` parts with data URLs). */
export interface AssistantDraft {
  text: string
  files: Array<{ mediaType: string, url: string }>
}

export interface UseAssistantChatOptions {
  /** After every turn, however it ended: the conversation's title and position in the list may have changed. */
  onTurnEnd?: () => void | Promise<void>
  /** The model named the conversation after a turn (#129): its title changed. */
  onTitleChange?: () => void | Promise<void>
  /** Something that counts toward the usage budget is over: a turn (however it ended) or the title request. */
  onUsage?: () => void
  /** The budget refused a turn (429) before anything was stored: the thread is back as it was, and `draft` is the message to give back. */
  onBudgetExhausted?: (refused: { draft: AssistantDraft | null, resetsAt: string | null }) => void
  /** A message the server never got, while another turn of this conversation runs: it can't be sent now, so it goes back to the composer. */
  onUnsent?: (draft: AssistantDraft) => void
}

/** A message id the server accepts as its own (a UUID); `crypto.randomUUID` only exists in secure contexts. */
function newMessageId(): string {
  if (typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6]! & 0x0F) | 0x40
  bytes[8] = (bytes[8]! & 0x3F) | 0x80
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function messageText(message: AssistantUIMessage | undefined): string {
  return (message?.parts ?? []).flatMap(part => part.type === 'text' ? [part.text] : []).join('\n\n')
}

/** An unsent user message back as the draft it was. */
function draftOf(message: AssistantUIMessage): AssistantDraft {
  return {
    text: messageText(message),
    files: message.parts.flatMap(part => part.type === 'file' ? [{ mediaType: part.mediaType, url: part.url }] : []),
  }
}

/** Whether an answer still has a tool call without its result — a turn that ended midway (cancelled, timed out, failed). */
export function hasUnfinishedToolCall(message: AssistantUIMessage | undefined): boolean {
  return message?.role === 'assistant' && message.parts.some(part =>
    part.type.startsWith('tool-') && 'state' in part && (part.state === 'input-streaming' || part.state === 'input-available'))
}

function lastQuestion(messages: AssistantUIMessage[]): AssistantUIMessage | undefined {
  return messages.findLast(message => message.role === 'user')
}

/** How soon, and how often at most, the thread asks for the answer of a turn that just ended midway. */
const REFETCH_DELAY_MS = 200
const REFETCH_ATTEMPTS = 12
/** How often it asks for a turn this page doesn't stream. */
const FOLLOW_DELAY_MS = 2000

function wait(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/**
 * One conversation on the AI SDK's chat client (docs/adr/0020-assistant-on-the-ai-sdk.md):
 * loads its messages (`GET …/messages`), sends a turn to
 * `POST /api/assistant/chat/:id/stream` — only the newest message; the
 * server reads the history from the database — and exposes the SDK's
 * messages, status and error. On top of the SDK:
 * - the error as a text in the interface language (ADR 0014);
 * - what the server has stored wins (`applyConversation`): it is fetched again
 *   after "Abbrechen" (the partial answer with its `cancelled` flag), after a
 *   turn that ended with a tool call still running, before a retry, and when
 *   the server refuses to regenerate from a stale view;
 * - a turn of this conversation that runs without this page (it was left and
 *   opened again, or another tab started it) is followed until it is done;
 * - retry: a message the server never got is sent again, an answer that came
 *   meanwhile is shown, else the question is answered anew;
 * - photos are never stored (ADR 0010), but stay with their question as long
 *   as this thread is open, and go along when it is answered anew;
 * - proposals applied or rejected in the thread (`updateAction`), which
 *   win over the streamed or loaded state of their `data-action` part;
 * - a turn the usage budget refuses (#203) is taken back: nothing was stored,
 *   so the message returns to the composer instead of vanishing on a reload;
 * - after a completed turn, asks the server to name the conversation
 *   (`POST …/title`, #129) — outside the turn, so the composer is free
 *   meanwhile; never shows an error.
 *
 * Call it once per conversation (the thread component is keyed by the id).
 */
export function useAssistantChat(conversationId: string, options: UseAssistantChatOptions = {}) {
  const { t } = useI18n()
  const apiError = useApiError()
  const apiErrorCode = useApiErrorCode()

  const conversation = shallowRef<AssistantConversationSummary | null>(null)
  const loadError = ref('')
  const isCancelling = ref(false)
  /** A turn of this conversation runs on the server that this page doesn't stream. */
  const isFollowing = ref(false)
  /** The thread asks what the server has, before or after a retry. */
  const isChecking = ref(false)
  /** The thread waits for the server without a stream of its own. */
  const isWaiting = computed(() => isFollowing.value || isChecking.value)
  const checkError = ref('')
  const actionUpdates = shallowRef(new Map<string, AssistantActionView>())
  let isDisposed = false
  /** The thread before the turn that runs (a copy: the SDK adds to its own array), and its new message (none when an answer is regenerated). */
  let beforeTurn: { messages: AssistantUIMessage[], draft: AssistantDraft | null } = { messages: [], draft: null }

  const chat = useChat<AssistantUIMessage>({
    id: conversationId,
    generateId: newMessageId,
    transport: new DefaultChatTransport<AssistantUIMessage>({
      api: `/api/assistant/chat/${conversationId}/stream`,
      prepareSendMessagesRequest: ({ messages, trigger, messageId }) => ({
        body: {
          trigger,
          ...(messageId ? { messageId } : {}),
          ...(trigger === 'submit-message' ? { message: messages.at(-1) } : regenerateFields(messages)),
        },
      }),
    }),
    onFinish: ({ isAbort, isError, isDisconnect, message }) => {
      void afterTurn(isAbort, message, isError || isDisconnect)
    },
  })

  onScopeDispose(() => {
    isDisposed = true
  })

  function fetchConversation() {
    return $fetch<AssistantUIConversation>(`/api/assistant/chat/${conversationId}/messages`)
  }

  /** What the server checks before it replaces an answer: the last message of the thread as it is here, and the question's photos. */
  function regenerateFields(messages: AssistantUIMessage[]) {
    const files = lastQuestion(messages)?.parts.filter(part => part.type === 'file') ?? []
    return {
      lastMessageId: beforeTurn.messages.at(-1)?.id,
      ...(files.length > 0 ? { files } : {}),
    }
  }

  /**
   * Shows what the server has stored. A question it never got isn't dropped:
   * it stays at the end, to be sent again, or goes back to the composer while
   * another turn runs.
   */
  function applyConversation(data: AssistantUIConversation) {
    const known = new Map(chat.messages.value.map(message => [message.id, message]))
    const question = lastQuestion(chat.messages.value)
    const unsent = question && !data.messages.some(message => message.id === question.id) ? question : undefined
    const stored = data.messages.map((message) => {
      const parts = known.get(message.id)?.parts
      return parts?.some(part => part.type === 'file') ? { ...message, parts } : message
    })
    conversation.value = data.conversation
    chat.messages.value = unsent && !data.running ? [...stored, unsent] : stored
    chat.clearError()
    checkError.value = ''
    actionUpdates.value = new Map()
    if (data.running) {
      void follow()
      if (unsent) {
        options.onUnsent?.(draftOf(unsent))
      }
    }
  }

  /** Until the turn is over. A failed request only waits for the next one; after a restart of the server the turn is gone. */
  async function follow() {
    if (isFollowing.value || isDisposed) {
      return
    }
    isFollowing.value = true
    while (isFollowing.value) {
      await wait(FOLLOW_DELAY_MS)
      const data = isDisposed ? null : await fetchConversation().catch(() => null)
      if (isDisposed) {
        return
      }
      if (data) {
        applyConversation(data)
        isFollowing.value = data.running
      }
    }
    options.onUsage?.()
    await options.onTurnEnd?.()
  }

  async function load() {
    try {
      applyConversation(await fetchConversation())
      loadError.value = ''
    }
    catch (error) {
      loadError.value = apiError(error, 'assistant.thread.errors.load')
    }
  }

  /**
   * After a turn that ended midway: the server stores the answer as it got
   * it right after the stream closes (flagged as cancelled, open tool calls
   * closed) — fetched again once it's there.
   */
  async function refetchEndedTurn() {
    for (let attempt = 1; attempt <= REFETCH_ATTEMPTS; attempt++) {
      await wait(REFETCH_DELAY_MS)
      // Without an answer the thread keeps what it shows; the next load brings the stored state.
      const data = isDisposed ? null : await fetchConversation().catch(() => null)
      // Gone, or a new turn started meanwhile: that one owns the thread now.
      if (!data || isDisposed || chat.status.value === 'submitted' || chat.status.value === 'streaming') {
        return
      }
      if (!data.running || attempt === REFETCH_ATTEMPTS) {
        applyConversation(data)
        return
      }
    }
  }

  /**
   * After a completed turn: lets the title model name the conversation
   * (#129). The server decides whether it still may (only an automatic
   * title is replaced, in the first few messages); this only skips the
   * request once there are too many messages. Any failure keeps the title.
   */
  async function requestTitle() {
    if (isDisposed || !conversation.value) {
      return
    }
    const userMessages = chat.messages.value.filter(message => message.role === 'user').length
    if (userMessages > ASSISTANT_TITLE_MAX_USER_MESSAGES) {
      return
    }
    let result: AssistantConversationTitleResult | null
    try {
      result = await $fetch<AssistantConversationTitleResult | null>(`/api/assistant/chat/${conversationId}/title`, { method: 'POST' })
    }
    catch {
      return
    }
    if (isDisposed || !result?.generated) {
      return
    }
    conversation.value = result.conversation
    await options.onTitleChange?.()
  }

  /** Undoes a turn the budget refused; the composer says why and until when. */
  function takeBackRefusedTurn() {
    const resetsAt = assistantChatErrorParams(chat.error.value)?.resetsAt
    chat.messages.value = beforeTurn.messages
    chat.clearError()
    options.onBudgetExhausted?.({ draft: beforeTurn.draft, resetsAt: typeof resetsAt === 'string' ? resetsAt : null })
  }

  /**
   * The server refused a turn before it began, so nothing was stored or
   * deleted: the answer to regenerate is still there. If the thread here isn't
   * the stored one any more, it is loaded again instead of offering the same
   * retry; without a connection the error stays, and the retry checks again.
   */
  async function afterRefusedTurn(code: string | undefined) {
    if (beforeTurn.draft === null) {
      chat.messages.value = beforeTurn.messages
    }
    if (code === 'conversation_changed' || code === 'regenerate_not_allowed') {
      isChecking.value = true
      const data = await fetchConversation().catch(() => null)
      isChecking.value = false
      if (data && !isDisposed) {
        applyConversation(data)
      }
    }
  }

  async function afterTurn(isAbort: boolean, message: AssistantUIMessage, failed: boolean) {
    const code = failed ? assistantChatErrorCode(chat.error.value) : undefined
    try {
      if (code === 'budget_exhausted') {
        takeBackRefusedTurn()
      }
      else if (failed && isAssistantHttpError(chat.error.value)) {
        await afterRefusedTurn(code)
      }
      else if (isAbort || hasUnfinishedToolCall(message)) {
        await refetchEndedTurn()
      }
    }
    finally {
      isCancelling.value = false
    }
    options.onUsage?.()
    await options.onTurnEnd?.()
    if (!isAbort && !failed) {
      await requestTitle()
      options.onUsage?.()
    }
  }

  const isBusy = computed(() => chat.status.value === 'submitted' || chat.status.value === 'streaming' || isCancelling.value || isWaiting.value)

  async function send(input: AssistantDraft) {
    if (isBusy.value || (input.text === '' && input.files.length === 0)) {
      return
    }
    const parts: AssistantUIMessagePart[] = [
      ...(input.text !== '' ? [{ type: 'text' as const, text: input.text }] : []),
      ...input.files.map(file => ({ type: 'file' as const, mediaType: file.mediaType, url: file.url })),
    ]
    beforeTurn = { messages: [...chat.messages.value], draft: input }
    await chat.sendMessage({ parts })
  }

  /** Sends a question of the thread that the server never got again, under its own id: whatever happened to the first request, it is stored once. */
  async function sendAgain(question: AssistantUIMessage) {
    beforeTurn = { messages: chat.messages.value.filter(message => message.id !== question.id), draft: draftOf(question) }
    await chat.sendMessage({ parts: question.parts, messageId: question.id })
  }

  async function regenerateLast() {
    beforeTurn = { messages: [...chat.messages.value], draft: null }
    await chat.regenerate()
  }

  function stop() {
    if (isCancelling.value || !(chat.status.value === 'submitted' || chat.status.value === 'streaming')) {
      return
    }
    isCancelling.value = true
    void chat.stop()
  }

  /**
   * After a turn without an answer: asks the server first what became of it,
   * since a lost connection or another tab may have left this thread behind.
   */
  async function retry() {
    if (isBusy.value) {
      return
    }
    const known = chat.messages.value
    const question = lastQuestion(known)
    // The stream broke off, so an answer known here may be longer by now.
    const isCutOff = isAssistantConnectionError(chat.error.value)
    checkError.value = ''
    isChecking.value = true
    const data = await fetchConversation().catch((error: unknown) => {
      checkError.value = apiError(error, 'assistant.thread.errors.connectionLost')
      return null
    })
    isChecking.value = false
    if (!data || isDisposed) {
      return
    }
    applyConversation(data)
    if (data.running) {
      return
    }
    if (question && !data.messages.some(message => message.id === question.id)) {
      await sendAgain(question)
      return
    }
    const last = data.messages.at(-1)
    const isAnswerKnown = !isCutOff && known.some(message => message.id === last?.id)
    if (last && (last.role === 'user' || isAnswerKnown)) {
      await regenerateLast()
    }
  }

  /** Regenerates the last answer (the server allows it while all of its proposals are still pending). */
  async function regenerate() {
    if (isBusy.value) {
      return
    }
    await regenerateLast()
  }

  function updateAction(view: AssistantActionView) {
    const next = new Map(actionUpdates.value)
    next.set(view.id, view)
    actionUpdates.value = next
  }

  /** A proposal's current state: as applied/rejected in this thread, else as streamed or loaded. */
  function actionView(view: AssistantActionView): AssistantActionView {
    return actionUpdates.value.get(view.id) ?? view
  }

  const errorText = computed(() => {
    const error = chat.error.value
    if (!error) {
      return checkError.value
    }
    if (isAssistantConnectionError(error)) {
      return t('assistant.thread.errors.connectionLost')
    }
    const text = apiErrorCode(assistantChatErrorCode(error), undefined, 'assistant.thread.errors.unexpected')
    // A provider setup problem carries the provider's own message (#124),
    // passed as a named param: vue-i18n doesn't parse it as a message.
    const hint = assistantChatErrorParams(error)?.hint
    return typeof hint === 'string' && hint.trim() !== ''
      ? `${text} ${t('assistant.thread.errors.providerHint', { hint })}`
      : text
  })

  return {
    conversation,
    messages: chat.messages,
    status: chat.status,
    error: chat.error,
    errorText,
    loadError,
    isBusy,
    isCancelling,
    isWaiting,
    load,
    send,
    stop,
    retry,
    regenerate,
    updateAction,
    actionView,
  }
}
