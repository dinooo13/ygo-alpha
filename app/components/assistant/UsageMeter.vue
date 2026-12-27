<script setup lang="ts">
import type { AssistantUsage, AssistantUsageWindow } from '~~/shared/assistant-chat'

/**
 * The usage budget (#203) as a ring with the share of the fullest window; a
 * click lists every window with its share and when it resets. Shares only,
 * never amounts. Nothing without a budget.
 */
const props = defineProps<{ usage: AssistantUsage | null }>()
const emit = defineEmits<{ open: [] }>()

const { t, n } = useI18n()
const resetTime = useUsageResetTime()

const WINDOW_LABEL_KEYS = { '5h': 'fiveHours', 'week': 'week', 'month': 'month' } as const

function windowLabel(window: AssistantUsageWindow): string {
  return t(`assistant.usage.window.${WINDOW_LABEL_KEYS[window.key]}`)
}

function share(window: AssistantUsageWindow): string {
  return n(window.percent / 100, 'percent')
}

function tone(window: AssistantUsageWindow): 'text-primary' | 'text-warning' | 'text-error' {
  if (window.exhausted) {
    return 'text-error'
  }
  return window.percent >= 75 ? 'text-warning' : 'text-primary'
}

function resetText(window: AssistantUsageWindow): string {
  if (window.resetsAt === null) {
    return window.exhausted ? t('assistant.usage.exhausted') : t('assistant.usage.unused')
  }
  return t(window.exhausted ? 'assistant.usage.availableAgain' : 'assistant.usage.refills', { time: resetTime(window.resetsAt) })
}

/** The fullest window; the shorter one on a tie (they come shortest first). */
const fullest = computed(() => (props.usage?.windows ?? []).reduce<AssistantUsageWindow | null>(
  (max, window) => max === null || window.percent > max.percent ? window : max,
  null,
))

function onOpenChange(open: boolean) {
  // The reset times shown may be old by now.
  if (open) {
    emit('open')
  }
}
</script>

<template>
  <UPopover
    v-if="usage?.limited && fullest"
    :content="{ side: 'top', align: 'end' }"
    @update:open="onOpenChange"
  >
    <UButton
      color="neutral"
      variant="ghost"
      class="tap-target shrink-0 gap-1.5 px-2"
      :aria-label="t('assistant.usage.meter', { window: windowLabel(fullest), share: share(fullest) })"
      data-testid="assistant-usage-meter"
    >
      <svg
        viewBox="0 0 20 20"
        class="size-4.5 shrink-0 -rotate-90"
        fill="none"
        stroke-width="3"
        aria-hidden="true"
      >
        <circle
          cx="10"
          cy="10"
          r="8"
          class="stroke-(--ui-border-accented)"
        />
        <circle
          v-if="fullest.percent > 0"
          cx="10"
          cy="10"
          r="8"
          stroke="currentColor"
          pathLength="100"
          :stroke-dasharray="`${fullest.percent} 100`"
          :class="tone(fullest)"
        />
      </svg>
      <span class="font-numeric text-xs text-muted tabular-nums">{{ share(fullest) }}</span>
    </UButton>

    <template #content>
      <div
        class="w-72 p-4 text-sm"
        data-testid="assistant-usage-windows"
      >
        <p class="font-medium text-highlighted">
          {{ t('assistant.usage.title') }}
        </p>
        <ul class="mt-3 space-y-3.5">
          <li
            v-for="window in usage.windows"
            :key="window.key"
          >
            <p class="flex justify-between gap-3 text-default">
              <span>{{ windowLabel(window) }}</span>
              <span
                class="font-numeric tabular-nums"
                :class="window.exhausted ? 'text-error' : ''"
              >{{ share(window) }}</span>
            </p>
            <!-- The share as a bar; the number above says it. -->
            <div
              class="my-1.5 h-1 overflow-hidden rounded-full bg-accented"
              aria-hidden="true"
            >
              <div
                class="h-full rounded-full bg-current"
                :class="tone(window)"
                :style="{ width: `${window.percent}%` }"
              />
            </div>
            <p class="text-xs text-muted">
              {{ resetText(window) }}
            </p>
          </li>
        </ul>
      </div>
    </template>
  </UPopover>
</template>
