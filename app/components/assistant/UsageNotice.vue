<script setup lang="ts">
import type { AssistantUsage } from '~~/shared/assistant-chat'

/**
 * "Limit erreicht – wieder verfügbar am Fr., 18:40" while the usage budget is
 * used up (#203). The live region is always there, so screen readers announce
 * the text when it appears; `class` goes to the text, so nothing takes up
 * space without it.
 */
defineOptions({ inheritAttrs: false })
defineProps<{ usage: AssistantUsage | null }>()

const { t } = useI18n()
const resetTime = useUsageResetTime()
</script>

<template>
  <div role="status">
    <p
      v-if="usage?.blocked"
      v-bind="$attrs"
      class="flex items-start gap-2 text-sm text-default"
      data-testid="assistant-usage-blocked"
    >
      <UIcon
        name="i-lucide-hourglass"
        class="mt-0.5 size-4 shrink-0 text-error"
      />
      {{ usage.blockedUntil ? t('assistant.usage.blocked', { time: resetTime(usage.blockedUntil) }) : t('assistant.usage.blockedNoTime') }}
    </p>
  </div>
</template>
