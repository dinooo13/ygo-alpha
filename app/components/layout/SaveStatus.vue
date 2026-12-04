<script setup lang="ts">
/**
 * A quiet "Speichert…" / "Gespeichert ✓" next to a heading, for editors that
 * save every change at once (`useQueuedWrites`): the inventory editor (#197),
 * later the deck editor and the wishlist (#199). Not a toast.
 *
 * - `pending` truthy: "Speichert…".
 * - `pending` back to 0: "Gespeichert" for 2 s, then nothing. A failed write
 *   (`error`) shows nothing here; the editor's own `role="alert"` text says
 *   what went wrong, and an error arriving while "Gespeichert" shows hides it.
 * - Nothing on mount and nothing on the server: it only reports writes made
 *   while it is on screen.
 * - `aria-hidden`: the editors already announce each change through their own
 *   `aria-live` text, so screen readers don't hear "Gespeichert" twice.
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
const state = ref<'idle' | 'saving' | 'saved'>('idle')
let timer: ReturnType<typeof setTimeout> | undefined

function clearTimer() {
  if (timer !== undefined) {
    clearTimeout(timer)
    timer = undefined
  }
}

watch(() => Boolean(props.pending), (busy) => {
  clearTimer()
  if (busy) {
    state.value = 'saving'
    return
  }
  if (props.error) {
    state.value = 'idle'
    return
  }
  state.value = 'saved'
  timer = setTimeout(() => {
    timer = undefined
    state.value = 'idle'
  }, SAVED_FOR_MS)
})

watch(() => props.error, (failed) => {
  if (failed && state.value === 'saved') {
    clearTimer()
    state.value = 'idle'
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
