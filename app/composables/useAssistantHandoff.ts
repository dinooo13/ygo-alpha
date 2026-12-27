import type { AssistantDraft } from '~/composables/useAssistantChat'
import type { AssistantUIMessage } from '~~/shared/assistant-ui'

interface WaitingMessage {
  draft: AssistantDraft
  /** False once the user went elsewhere, or loaded the page anew, before it was sent: then it is only a draft. */
  send: boolean
}

const STORAGE_KEY = 'assistant-handoff'

// Client only, and not in `useState`: Nuxt writes that to sessionStorage, for
// good, when it turns a navigation into a page load (`nuxt:reload:state`).
// null: given out, and its thread is sending it.
const waiting = new Map<string, WaitingMessage | null>()

function threadPath(conversationId: string): string {
  return `/assistant/${conversationId}`
}

/** The copy survives a page load; only the newest waiting message has one. Without its photos when they don't fit. */
function storeCopy(conversationId: string, draft: AssistantDraft) {
  for (const files of [draft.files, []]) {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ conversationId, draft: { ...draft, files } }))
      return
    }
    catch {
      // Over the quota, or storage is blocked.
    }
  }
}

function storedCopy(conversationId: string): AssistantDraft | null {
  try {
    const copy = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null') as { conversationId: string, draft: AssistantDraft } | null
    return copy?.conversationId === conversationId ? copy.draft : null
  }
  catch {
    return null
  }
}

function clearCopy() {
  try {
    sessionStorage.removeItem(STORAGE_KEY)
  }
  catch {
    // Storage is blocked, so there is no copy either.
  }
}

/** Signing out leaves nothing of the user's in this tab. */
export function clearAssistantHandoff() {
  waiting.clear()
  clearCopy()
}

/** Whether the thread already has this message: the page before a page load may have sent it. */
function isInThread(draft: AssistantDraft, messages: AssistantUIMessage[]): boolean {
  return messages.some(message => message.role === 'user'
    && message.parts.flatMap(part => part.type === 'text' ? [part.text] : []).join('\n\n') === draft.text)
}

/**
 * The first message of a conversation the start page just created (#203), on
 * its way to the conversation's thread, which sends it. `take` gives it out
 * once, so "back" or a second visit never sends it again. Leaving before the
 * thread took it keeps it as a draft for the next visit.
 *
 * It lives in memory, photos included. A copy in sessionStorage brings it back
 * as a draft, never sent by itself, when the way to the thread becomes a page
 * load: Nuxt does that after a deploy (its chunk-reload plugin). The copy goes
 * when the message was sent (`discard`), became a draft, or on sign-out; a
 * failed attempt keeps it (`keep`), and `take` drops it once the thread has the
 * message.
 */
export function useAssistantHandoff() {
  const router = useRouter()

  function give(conversationId: string, draft: AssistantDraft) {
    waiting.set(conversationId, { draft, send: true })
    storeCopy(conversationId, draft)
    const stop = router.afterEach((to, _from, failure) => {
      if (failure || to.path === threadPath(conversationId)) {
        return
      }
      stop()
      const message = waiting.get(conversationId)
      if (message) {
        waiting.set(conversationId, { ...message, send: false })
      }
    })
  }

  function discard(conversationId: string) {
    waiting.delete(conversationId)
    if (storedCopy(conversationId)) {
      clearCopy()
    }
  }

  /** The thread couldn't get it to the server: the copy stays, for a reload or a later visit. */
  function keep(conversationId: string) {
    waiting.delete(conversationId)
  }

  /**
   * The message that waits for a thread with these stored messages. Nothing for
   * a thread that is still there only because the page the user went to is
   * loading. One to send keeps its copy, for a page load meanwhile, until the
   * caller discards it.
   */
  function take(conversationId: string, messages: AssistantUIMessage[]): WaitingMessage | null {
    if (router.currentRoute.value.path !== threadPath(conversationId)) {
      return null
    }
    const message = waiting.get(conversationId)
    if (message === null) {
      return null
    }
    if (message?.send) {
      waiting.set(conversationId, null)
      return message
    }
    const copy = storedCopy(conversationId)
    discard(conversationId)
    return message ?? (copy && !isInThread(copy, messages) ? { draft: copy, send: false } : null)
  }

  return { give, take, keep, discard }
}
