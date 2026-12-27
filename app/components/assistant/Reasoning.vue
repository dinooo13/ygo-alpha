<script setup lang="ts">
import { reasoningDurationMs } from '~~/shared/assistant-ui'

// The model's reasoning (ADR 0020) as a line of the work log: "Denkt nach…"
// while it streams, then "Nachgedacht · 4 s" (the server measures it; without
// the time for older and cut-off reasoning). Closed until the user opens it,
// also while it streams (#128).
const props = defineProps<{
  part: { text: string, providerMetadata?: Record<string, Record<string, unknown> | undefined> }
  busy: boolean
}>()

const { t } = useI18n()

/** "4 s", "1 min 5 s"; nothing under a second. */
const duration = computed(() => {
  const total = Math.round((reasoningDurationMs(props.part) ?? 0) / 1000)
  if (total < 1) {
    return ''
  }
  return total < 60
    ? t('assistant.work.seconds', { seconds: total })
    : t('assistant.work.minutes', { minutes: Math.floor(total / 60), seconds: total % 60 })
})
</script>

<template>
  <AssistantWorkRow
    icon="i-lucide-brain"
    :label="busy ? t('assistant.work.thinking') : t('assistant.work.thought')"
    :outcome="duration"
    :busy="busy"
    expandable
    data-testid="assistant-reasoning"
  >
    <p class="whitespace-pre-wrap">
      {{ part.text }}
    </p>
  </AssistantWorkRow>
</template>
