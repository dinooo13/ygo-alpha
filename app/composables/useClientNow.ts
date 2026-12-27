const TICK_MS = 60_000

/**
 * The current time for texts like "vor 2 Std.", ticking once a minute and when
 * the tab becomes visible again. null on the server and while the page
 * hydrates: the server knows neither the visitor's clock nor their time zone,
 * so nothing that depends on them may be in its HTML. On a page opened later
 * the time is there from the start.
 */
export function useClientNow() {
  const now = ref<number | null>(import.meta.server || useNuxtApp().isHydrating ? null : Date.now())
  let timer: ReturnType<typeof setInterval> | undefined

  function tick() {
    now.value = Date.now()
  }

  function onVisibilityChange() {
    if (document.visibilityState === 'visible') {
      tick()
    }
  }

  onMounted(() => {
    tick()
    timer = setInterval(tick, TICK_MS)
    document.addEventListener('visibilitychange', onVisibilityChange)
  })
  onBeforeUnmount(() => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', onVisibilityChange)
  })

  return readonly(now)
}
