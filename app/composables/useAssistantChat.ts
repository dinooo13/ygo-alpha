import { useChat } from '@ai-sdk/vue'
import { DefaultChatTransport } from 'ai'
import { ASSISTANT_TITLE_MAX_USER_MESSAGES } from '~~/shared/assistant-chat'
import type { AssistantActionView, AssistantConversationSummary, AssistantConversationTitleResult } from '~~/shared/assistant-chat'
import type { AssistantUIConversation, AssistantUIMessage, AssistantUIMessagePart } from '~~/shared/assistant-ui'
import { assistantChatErrorCode, assistantChatErrorParams, isAssistantConnectionError, isAssistantHttpError } from '~/utils/assistant-chat-error'
import { apiErrorCode } from '~/utils/card-entry'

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
  /** A message that can't go out now, since another turn of this conversation runs: it goes (back) to the composer. */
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

/** Why the last question has no good answer: the last attempt at it (a turn, or asking the server before a retry) failed. */
interface AttemptFailure {
  /** A function, so the text follows a language switch. */
  text: () => string
  /** It broke off without a word from the server, which may have stored more of the answer than this thread got. */
  isCutOff: boolean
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
 * messages and status.
 *
 * What the server has stored wins (`applyConversation`). The thread's tail,
 * its last question and what follows it, is in one of these states (ADR 0039):
 *
 * | Tail                    | The thread says                        | A retry                                  |
 * |-------------------------|----------------------------------------|------------------------------------------|
 * | question not stored     | the attempt's error                    | sends it again, under its own id         |
 * | stored, not answered    | the attempt's error, else "no answer"  | has it answered                          |
 * | answered                | nothing                                | none ("Antwort neu erzeugen" is offered) |
 * | cancelled               | "Abgebrochen"                          | has it answered again                    |
 * | failed midway           | the attempt's error                    | has it answered again; after a lost connection it first shows what was stored |
 * | runs without this page  | "Arbeitet…" (`isWaiting`), polled      | none                                     |
 * | conversation gone       | `loadError` instead of the thread      | loads it again                           |
 *
 * - The error (`failure`) belongs to the last attempt at the last question: a
 *   new attempt drops it, and so does a stored thread that ends differently.
 * - A retry asks the server first and only acts on the question it was offered
 *   for; when another one is last meanwhile, that one's own state shows.
 * - Photos are never stored (ADR 0010), but stay with their question as long as
 *   this thread is open. Without them the question isn't answered again.
 * - A message is never dropped silently: while another turn runs, it goes to
 *   the composer (`onUnsent`), and so does one the budget refuses (#203).
 *
 * On top of that: proposals applied or rejected in the thread
 * (`updateAction`) win over the streamed or loaded state of their
 * `data-action` part, and after a completed turn the server is asked to name
 * the conversation (`POST …/title`, #129), outside the turn, so the composer
 * is free meanwhile.
 *
 * Call it once per conversation (the thread component is keyed by the id).
 */
export function useAssistantChat(conversationId: string, options: UseAssistantChatOptions = {}) {
  const { t } = useI18n()
  const apiError = useApiError()
  const translateErrorCode = useApiErrorCode()

  const conversation = shallowRef<AssistantConversationSummary | null>(null)
  const loadError = ref('')
  const isCancelling = ref(false)
  /** A turn of this conversation runs on the server that this page doesn't stream. */
  const isFollowing = ref(false)
  /** The thread asks what the server has, before or after a retry. */
  const isChecking = ref(false)
  /** The thread waits for the server without a stream of its own. */
  const isWaiting = computed(() => isFollowing.value || isChecking.value)
  const failure = shallowRef<AttemptFailure | null>(null)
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

  /**
   * The stored thread; null while the server gives no answer. A conversation
   * that is gone (deleted in another tab) shows as one that can't be loaded.
   */
  async function fetchStored(): Promise<AssistantUIConversation | null> {
    try {
      return await fetchConversation()
    }
    catch (error) {
      if (apiErrorCode(error) === 'conversation_not_found' && !isDisposed) {
        loadError.value = apiError(error, 'assistant.thread.errors.load')
      }
      return null
    }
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
   * another turn runs. The error stays only while the thread still ends with
   * the turn that failed (an answer that broke off before its first part isn't
   * stored, so then it ends with the question). After a lost connection a
   * stored answer is the outcome, complete or flagged as cancelled: no error.
   */
  function applyConversation(data: AssistantUIConversation) {
    const known = new Map(chat.messages.value.map(message => [message.id, message]))
    const question = lastQuestion(chat.messages.value)
    const failedTail = [question?.id, chat.messages.value.at(-1)?.id]
    const unsent = question && !data.messages.some(message => message.id === question.id) ? question : undefined
    const stored = data.messages.map((message) => {
      const parts = known.get(message.id)?.parts
      return parts?.some(part => part.type === 'file') ? { ...message, parts } : message
    })
    conversation.value = data.conversation
    chat.messages.value = unsent && !data.running ? [...stored, unsent] : stored
    const last = chat.messages.value.at(-1)
    const isOutcomeStored = failure.value?.isCutOff === true && last?.role === 'assistant'
    if (!failedTail.includes(last?.id) || isOutcomeStored) {
      failure.value = null
    }
    actionUpdates.value = new Map()
    if (data.running) {
      void follow()
      if (unsent) {
        options.onUnsent?.(draftOf(unsent))
      }
    }
  }

  /** Until the turn is over, or the conversation is gone. Any other failed request only waits for the next one; after a restart of the server the turn is gone. */
  async function follow() {
    if (isFollowing.value || isDisposed) {
      return
    }
    isFollowing.value = true
    while (isFollowing.value) {
      await wait(FOLLOW_DELAY_MS)
      const data = isDisposed ? null : await fetchStored()
      if (isDisposed) {
        return
      }
      if (data) {
        applyConversation(data)
      }
      isFollowing.value = loadError.value === '' && data?.running !== false
    }
    options.onUsage?.()
    await options.onTurnEnd?.()
  }

  async function load() {
    try {
      const data = await fetchConversation()
      loadError.value = ''
      applyConversation(data)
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
      const data = isDisposed ? null : await fetchStored()
      // Left, or a new turn started meanwhile: that one owns the thread now.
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
  function takeBackRefusedTurn(error: Error | undefined) {
    const resetsAt = assistantChatErrorParams(error)?.resetsAt
    chat.messages.value = beforeTurn.messages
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
      const data = await fetchStored()
      isChecking.value = false
      if (data && !isDisposed) {
        failure.value = null
        applyConversation(data)
      }
    }
  }

  async function afterTurn(isAbort: boolean, message: AssistantUIMessage, failed: boolean) {
    // From the SDK's state into the thread's own, which knows when it is over.
    const error = failed ? chat.error.value : undefined
    chat.clearError()
    const code = assistantChatErrorCode(error)
    if (failed && code !== 'budget_exhausted') {
      failure.value = { text: () => turnErrorText(error), isCutOff: code === undefined && !isAssistantHttpError(error) }
    }
    try {
      if (code === 'budget_exhausted') {
        takeBackRefusedTurn(error)
      }
      else if (isAssistantHttpError(error)) {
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

  /** The last question's photos are gone (only their number is stored), so answering it again would do without them. */
  const arePhotosGone = computed(() => lastQuestion(chat.messages.value)?.parts.some(part => part.type === 'data-image') === true)

  /** Every turn starts here: it is a new attempt, so the last one's error is over. */
  async function startTurn(before: typeof beforeTurn, request: () => Promise<void>) {
    beforeTurn = before
    failure.value = null
    await request()
  }

  async function send(input: AssistantDraft) {
    if (input.text === '' && input.files.length === 0) {
      return
    }
    if (isBusy.value) {
      options.onUnsent?.(input)
      return
    }
    const parts: AssistantUIMessagePart[] = [
      ...(input.text !== '' ? [{ type: 'text' as const, text: input.text }] : []),
      ...input.files.map(file => ({ type: 'file' as const, mediaType: file.mediaType, url: file.url })),
    ]
    await startTurn({ messages: [...chat.messages.value], draft: input }, () => chat.sendMessage({ parts }))
  }

  /** Sends a question of the thread that the server never got again, under its own id: whatever happened to the first request, it is stored once. */
  async function sendAgain(question: AssistantUIMessage) {
    const messages = chat.messages.value.filter(message => message.id !== question.id)
    await startTurn({ messages, draft: draftOf(question) }, () => chat.sendMessage({ parts: question.parts, messageId: question.id }))
  }

  async function regenerateLast() {
    await startTurn({ messages: [...chat.messages.value], draft: null }, () => chat.regenerate())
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
   * Then acts only on the question the retry was offered for.
   */
  async function retry() {
    if (isBusy.value) {
      return
    }
    const offeredFor = lastQuestion(chat.messages.value)
    const shown = chat.messages.value.at(-1)
    const isCutOff = failure.value?.isCutOff ?? false
    isChecking.value = true
    let data: AssistantUIConversation
    try {
      data = await fetchConversation()
    }
    catch (error) {
      // Shown here also when the conversation is gone: the question may exist nowhere else.
      failure.value = { text: () => apiError(error, 'assistant.thread.errors.connectionLost'), isCutOff }
      return
    }
    finally {
      isChecking.value = false
    }
    if (isDisposed) {
      return
    }
    failure.value = null
    applyConversation(data)
    const question = lastQuestion(chat.messages.value)
    if (data.running || !question || question.id !== offeredFor?.id) {
      return
    }
    if (!data.messages.some(message => message.id === question.id)) {
      await sendAgain(question)
      return
    }
    // An answer this thread hasn't shown yet (or not all of it) is only shown.
    const last = chat.messages.value.at(-1)
    const isOutcomeKnown = last?.id === question.id || (last?.id === shown?.id && !isCutOff)
    if (isOutcomeKnown && !arePhotosGone.value) {
      await regenerateLast()
    }
  }

  /** Regenerates the last answer (the server allows it while all of its proposals are still pending). */
  async function regenerate() {
    if (isBusy.value || arePhotosGone.value) {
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

  /** A failed turn's error in the interface language (ADR 0014). */
  function turnErrorText(error: Error | undefined): string {
    if (isAssistantConnectionError(error)) {
      return t('assistant.thread.errors.connectionLost')
    }
    const text = translateErrorCode(assistantChatErrorCode(error), undefined, 'assistant.thread.errors.unexpected')
    // A provider setup problem carries the provider's own message (#124),
    // passed as a named param: vue-i18n doesn't parse it as a message.
    const hint = assistantChatErrorParams(error)?.hint
    return typeof hint === 'string' && hint.trim() !== ''
      ? `${text} ${t('assistant.thread.errors.providerHint', { hint })}`
      : text
  }

  const errorText = computed(() => failure.value?.text() ?? '')

  return {
    conversation,
    messages: chat.messages,
    status: chat.status,
    errorText,
    arePhotosGone,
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
