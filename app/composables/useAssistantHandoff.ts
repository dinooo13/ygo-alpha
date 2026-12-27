import type { AssistantDraft } from '~/composables/useAssistantChat'

interface WaitingMessage {
  draft: AssistantDraft
  /** False once the user went elsewhere before it was sent: then it is only a draft. */
  send: boolean
}

function threadPath(conversationId: string): string {
  return `/assistant/${conversationId}`
}

/**
 * The first message of a conversation the start page just created (#203), on
 * its way to the conversation's thread, which sends it. It lives in memory
 * only and `take` gives it out once, so a reload, "back" or a second visit
 * never sends it again; photos fit too, unlike in a URL. Leaving before the
 * thread took it keeps it as a draft for the next visit.
 */
export function useAssistantHandoff() {
  const waiting = useState<Record<string, WaitingMessage>>('assistant-handoff', () => ({}))
  const router = useRouter()

  function give(conversationId: string, draft: AssistantDraft) {
    waiting.value = { ...waiting.value, [conversationId]: { draft, send: true } }
    const stop = router.afterEach((to) => {
      if (to.path === threadPath(conversationId)) {
        return
      }
      stop()
      const message = waiting.value[conversationId]
      if (message) {
        waiting.value = { ...waiting.value, [conversationId]: { ...message, send: false } }
      }
    })
  }

  /** Nothing for a thread that is still there only because the page the user went to is loading. */
  function take(conversationId: string): WaitingMessage | null {
    if (router.currentRoute.value.path !== threadPath(conversationId)) {
      return null
    }
    const { [conversationId]: message, ...others } = waiting.value
    waiting.value = others
    return message ?? null
  }

  return { give, take }
}
