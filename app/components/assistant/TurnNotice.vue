<script setup lang="ts">
import { isFocusLost } from '~/utils/focus'

// How a turn ended when it didn't end in an answer (#203): failed, cancelled
// or never answered. Also for a conversation that couldn't be loaded. One quiet
// line in the thread, where the answer would stand, with the way to go on.
const props = defineProps<{
  kind: 'error' | 'cancelled' | 'unanswered'
  text: string
  canRetry: boolean
  /** The retry is under way and may fail again: the notice stays. */
  retrying?: boolean
}>()

const emit = defineEmits<{ retry: [] }>()

const { t } = useI18n()

// Disabled while it works; after another failure the button gets the focus back.
const button = useTemplateRef<{ $el: HTMLElement }>('button')
watch(() => props.retrying, async (retrying) => {
  await nextTick()
  if (!retrying && isFocusLost()) {
    button.value?.$el.focus({ preventScroll: true })
  }
})
</script>

<template>
  <div
    class="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm leading-6"
    data-testid="assistant-notice"
    :data-kind="kind"
  >
    <p
      class="flex min-w-0 items-start gap-2.5"
      :class="kind === 'error' ? 'text-default' : 'text-muted'"
      :role="kind === 'error' ? 'alert' : undefined"
    >
      <span class="flex h-6 shrink-0 items-center">
        <UIcon
          :name="kind === 'error' ? 'i-lucide-circle-alert' : kind === 'cancelled' ? 'i-lucide-circle-slash' : 'i-lucide-message-circle-dashed'"
          class="size-4"
          :class="{ 'text-error': kind === 'error' }"
        />
      </span>
      <span class="min-w-0 wrap-break-word">{{ text }}</span>
    </p>
    <UButton
      v-if="canRetry"
      ref="button"
      icon="i-lucide-refresh-cw"
      :label="t('assistant.thread.retry')"
      color="neutral"
      variant="outline"
      size="xs"
      :loading="retrying"
      class="tap-target"
      @click="emit('retry')"
    />
  </div>
</template>
