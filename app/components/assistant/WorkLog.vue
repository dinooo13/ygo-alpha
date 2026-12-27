<script setup lang="ts">
import { hasWorkLogSummary, summarizeWorkLog } from '~/utils/assistant-work-log'
import type { WorkLogRow } from '~/utils/assistant-work-log'

// What the model did between two texts of its answer (#203): one line per
// thought and tool call. Open while the turn works on it, then folded into
// "3 Schritte"; opening or closing it by hand wins over that. The rows stay
// mounted, so an opened one is still open the next time.
const props = defineProps<{
  rows: WorkLogRow[]
  running: boolean
}>()

const { t } = useI18n()

const hasSummary = computed(() => hasWorkLogSummary(props.rows))
const summary = computed(() => summarizeWorkLog(props.rows))
/** Between two steps nothing in the rows moves: the summary shows it, or a line of its own. */
const isWaiting = computed(() => props.running && !hasSummary.value && props.rows.every(row => !row.busy))

const openedByUser = ref<boolean | null>(null)
const isOpen = computed(() => !hasSummary.value || (openedByUser.value ?? props.running))
</script>

<template>
  <UCollapsible
    :open="isOpen"
    :unmount-on-hide="false"
    :ui="{ content: 'motion-reduce:data-[state=open]:animate-none motion-reduce:data-[state=closed]:animate-none' }"
    data-testid="assistant-work-log"
    @update:open="(value: boolean) => { openedByUser = value }"
  >
    <template
      v-if="hasSummary"
      #default
    >
      <button
        type="button"
        class="tap-area flex w-full items-center gap-1 border-b border-default pb-2 text-start text-sm leading-6 text-muted hover:text-default"
        data-testid="assistant-work-summary"
      >
        <UChatShimmer
          v-if="running"
          :text="t('assistant.work.working')"
        />
        <span v-else>
          {{ t('assistant.work.steps', { count: summary.steps }, summary.steps) }}<template v-if="summary.failed > 0">
            {{ ' · ' }}<span class="text-error">{{ t('assistant.work.failedSteps', { count: summary.failed }) }}</span>
          </template>
        </span>
        <UIcon
          name="i-lucide-chevron-right"
          class="size-3.5 shrink-0 motion-safe:transition-transform"
          :class="{ 'rotate-90': isOpen }"
        />
      </button>
    </template>

    <template #content>
      <div :class="{ 'pt-2': hasSummary }">
        <template
          v-for="row in rows"
          :key="row.key"
        >
          <AssistantReasoning
            v-if="row.type === 'reasoning'"
            :part="row.part"
            :busy="row.busy"
          />
          <AssistantToolPart
            v-else
            :part="row.part"
            :busy="row.busy"
          />
        </template>
        <AssistantWorkRow
          v-if="isWaiting"
          icon="i-lucide-sparkles"
          :label="t('assistant.work.working')"
          busy
        />
      </div>
    </template>
  </UCollapsible>
</template>
