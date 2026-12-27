import type { AssistantDraft } from '~/composables/useAssistantChat'

/**
 * The first message of a conversation the start page just created (#203), on
 * its way to the conversation's thread, which sends it. It lives in memory
 * only and `take` gives it out once, so a reload, "back" or a second visit
 * never sends it again; photos fit too, unlike in a URL.
 */
export function useAssistantHandoff() {
  const pending = useState<{ conversationId: string, draft: AssistantDraft } | null>('assistant-handoff', () => null)

  function give(conversationId: string, draft: AssistantDraft) {
    pending.value = { conversationId, draft }
  }

  function take(conversationId: string): AssistantDraft | null {
    if (pending.value?.conversationId !== conversationId) {
      return null
    }
    const { draft } = pending.value
    pending.value = null
    return draft
  }

  return { give, take }
}
