import type { AssistantUsage } from '~~/shared/assistant-chat'

const REQUEST_TIMEOUT_MS = 10_000
/** The server frees a window at its reset time exactly; ask just after it. */
const RESET_GRACE_MS = 1000
/** Shortest pause while nothing is blocked, or when the reset time has passed but the user is still blocked (clock skew, no connection). */
const RECHECK_MIN_MS = 30_000
/** Longest wait before asking again, so a budget that changed meanwhile is noticed. */
const RECHECK_MAX_MS = 60 * 60 * 1000

// Client only: the order of the requests, so an older answer never replaces
// a newer one.
let lastRequest = 0
let lastApplied = 0

/**
 * The user's usage budget (#203), `GET /api/assistant/usage`, shared by the
 * assistant's pages. null until the first `refresh()`, which the caller
 * makes in `onMounted`: reset times are shown in the browser's time zone, so
 * nothing about usage is rendered on the server. Refreshes by itself when
 * the tab becomes visible again and at the next reset time.
 */
export function useAssistantUsage() {
  const usage = useState<AssistantUsage | null>('assistant-usage', () => null)
  const isBlocked = computed(() => usage.value?.blocked === true)

  /** Never throws: without an answer the last known state stays. */
  async function refresh(): Promise<void> {
    const request = ++lastRequest
    try {
      const data = await $fetch<AssistantUsage>('/api/assistant/usage', { timeout: REQUEST_TIMEOUT_MS })
      if (request > lastApplied) {
        lastApplied = request
        usage.value = data
      }
    }
    catch {
      // Shown state stays; the next refresh point asks again.
    }
  }

  /** The server just refused a turn (429 `budget_exhausted`): blocked now, whatever an answer still under way says. */
  function markBlocked(resetsAt: string | null) {
    lastApplied = lastRequest
    usage.value = { limited: true, windows: usage.value?.windows ?? [], blocked: true, blockedUntil: resetsAt }
  }

  let isMounted = false
  let timer: ReturnType<typeof setTimeout> | undefined

  function scheduleRecheck() {
    clearTimeout(timer)
    const blocked = usage.value?.blocked === true
    // Blocked: when the user can go on. Else: when the first share falls.
    const resets = blocked ? [usage.value!.blockedUntil] : (usage.value?.windows ?? []).map(window => window.resetsAt)
    const times = resets.flatMap(reset => reset === null ? [] : [new Date(reset).getTime()])
    if (!isMounted || times.length === 0) {
      return
    }
    const wait = Math.min(...times) + RESET_GRACE_MS - Date.now()
    const shortest = blocked && wait > 0 ? 0 : RECHECK_MIN_MS
    timer = setTimeout(async () => {
      await refresh()
      // Also after a failed request, which changes nothing the watcher sees.
      scheduleRecheck()
    }, Math.min(Math.max(wait, shortest), RECHECK_MAX_MS))
  }

  function onVisibilityChange() {
    if (document.visibilityState === 'visible') {
      void refresh()
    }
  }

  onMounted(() => {
    isMounted = true
    document.addEventListener('visibilitychange', onVisibilityChange)
    scheduleRecheck()
  })
  watch(usage, scheduleRecheck)
  onBeforeUnmount(() => {
    isMounted = false
    document.removeEventListener('visibilitychange', onVisibilityChange)
    clearTimeout(timer)
  })

  return { usage: computed(() => usage.value), isBlocked, refresh, markBlocked }
}

/**
 * Formats a window's reset time in the browser's time zone: weekday and time,
 * or date and time from the day on that has today's weekday again (a week
 * just started to count resets in a little under 7 days).
 */
export function useUsageResetTime() {
  const { d } = useI18n()
  return (iso: string): string => {
    const date = new Date(iso)
    const now = new Date()
    const inAWeek = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7)
    return d(date, date >= inAWeek ? 'dayMonthTime' : 'weekdayTime')
  }
}
