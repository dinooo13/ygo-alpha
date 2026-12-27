<script setup lang="ts">
// How a turn ended when it didn't end in an answer (#203): failed, cancelled
// or never answered. One quiet line in the thread, where the answer would
// stand, with the way to go on.
defineProps<{
  kind: 'error' | 'cancelled' | 'unanswered'
  text: string
  canRetry: boolean
}>()

const emit = defineEmits<{ retry: [] }>()

const { t } = useI18n()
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
      icon="i-lucide-refresh-cw"
      :label="t('assistant.thread.retry')"
      color="neutral"
      variant="outline"
      size="xs"
      class="tap-target"
      @click="emit('retry')"
    />
  </div>
</template>
