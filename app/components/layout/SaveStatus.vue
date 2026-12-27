<script setup lang="ts">
/**
 * A quiet "Speichert…" / "Gespeichert ✓" next to a heading or a count, for
 * pages that save every change at once (`useQueuedWrites`): the inventory
 * editor (#197), the deck editor's header and card overlay, and the wishlist
 * header, which sums up its rows with `useSaveActivity` (#199). Not a toast.
 *
 * - `pending` truthy: "Speichert…".
 * - `pending` back to 0: "Gespeichert" for 2 s, then nothing. A failed write
 *   (`error`) shows nothing here; the page's own error text says what went
 *   wrong, and an error arriving while the status shows hides it.
 * - Nothing on mount unless writes are already queued and none has failed:
 *   it reports writes, not that the page loaded.
 * - `aria-hidden`: screen readers would hear it after every step. What a
 *   change did is announced by the control itself or the page's own
 *   `aria-live` text.
 */
const props = withDefaults(defineProps<{
  /** The number of queued writes (or whether any are). */
  pending: number | boolean
  /** The last write failed. */
  error?: boolean
}>(), {
  error: false,
})

const SAVED_FOR_MS = 2000

const { t } = useI18n()
type State = 'idle' | 'saving' | 'saved'
let timer: ReturnType<typeof setTimeout> | undefined

function clearTimer() {
  if (timer !== undefined) {
    clearTimeout(timer)
    timer = undefined
  }
}

// A failure wins: it hides the status at once, even while its write is still
// queued (the inventory editor reloads its rows inside the failed task).
// Otherwise queued writes say "Speichert…", also when they were queued before
// it mounted or when a retry clears the error while the queue is busy; and
// only a queue that drains from "Speichert…" without an error says
// "Gespeichert".
function next(busy: boolean, failed: boolean, current: State): State {
  if (failed) return 'idle'
  if (busy) return 'saving'
  return current === 'saving' ? 'saved' : current
}

const state = ref<State>(next(Boolean(props.pending), props.error, 'idle'))

watch([() => Boolean(props.pending), () => props.error], ([busy, failed]) => {
  const to = next(busy, failed, state.value)
  if (to === state.value) return
  clearTimer()
  state.value = to
  if (to === 'saved') {
    timer = setTimeout(() => {
      timer = undefined
      state.value = 'idle'
    }, SAVED_FOR_MS)
  }
})

onBeforeUnmount(clearTimer)
</script>

<template>
  <span
    v-if="state !== 'idle'"
    data-testid="save-status"
    :data-state="state"
    aria-hidden="true"
    class="inline-flex items-center gap-1 text-xs text-muted"
  >
    <template v-if="state === 'saving'">
      <UIcon
        name="i-lucide-loader-circle"
        class="size-3.5 shrink-0 motion-safe:animate-spin"
      />
      {{ t('common.saving') }}
    </template>
    <template v-else>
      <UIcon
        name="i-lucide-check"
        class="size-3.5 shrink-0 text-success"
      />
      {{ t('common.saved') }}
    </template>
  </span>
</template>
