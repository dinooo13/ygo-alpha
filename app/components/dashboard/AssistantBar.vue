<script setup lang="ts">
/**
 * "Ask the assistant" on the dashboard (#240). Text and chips only fill the
 * composer of a new chat (`askAssistant`). While the usage budget is used up
 * (ADR 0039) the bar is locked and says until when, like the composer.
 */
import { ASSISTANT_MESSAGE_TEXT_MAX } from '~~/shared/assistant-chat'

const props = defineProps<{
  /** Without a deck, the chips don't ask about "my deck". */
  hasDecks: boolean
}>()

const { t } = useI18n()
const headingId = useId()
const { usage, isBlocked, refresh } = useAssistantUsage()
onMounted(refresh)

const text = ref('')
const chips = computed(() => (props.hasDecks ? ['missing', 'legality', 'build'] : ['starter', 'formats', 'build'])
  .map(key => ({ key, text: t(`dashboard.assistant.chips.${key}`) })))

async function ask(question: string) {
  if (question.trim() !== '' && !isBlocked.value) {
    await askAssistant(question.trim())
  }
}
</script>

<template>
  <section
    :aria-labelledby="headingId"
    class="panel p-5"
    data-testid="dashboard-assistant"
  >
    <h2
      :id="headingId"
      class="flex items-center gap-2 text-sm font-semibold text-highlighted"
    >
      <UIcon
        name="i-lucide-sparkles"
        class="size-4 text-secondary"
        aria-hidden="true"
      />
      {{ t('dashboard.assistant.title') }}
    </h2>
    <AssistantUsageNotice
      :usage="usage"
      class="mt-3"
    />
    <form
      class="mt-3 flex gap-2"
      @submit.prevent="ask(text)"
    >
      <UInput
        v-model="text"
        size="lg"
        class="min-w-0 flex-1"
        autocomplete="off"
        :maxlength="ASSISTANT_MESSAGE_TEXT_MAX"
        :placeholder="t('dashboard.assistant.placeholder')"
        :aria-label="t('dashboard.assistant.label')"
        :disabled="isBlocked"
      />
      <UButton
        type="submit"
        icon="i-lucide-arrow-right"
        size="lg"
        class="tap-target shrink-0"
        :aria-label="t('dashboard.assistant.submit')"
        :disabled="isBlocked || text.trim() === ''"
      />
    </form>
    <ul class="mt-3 flex flex-wrap gap-2">
      <li
        v-for="chip in chips"
        :key="chip.key"
      >
        <UButton
          :label="chip.text"
          color="neutral"
          variant="outline"
          size="sm"
          class="tap-target rounded-full text-start"
          :ui="{ label: 'whitespace-normal' }"
          :disabled="isBlocked"
          @click="ask(chip.text)"
        />
      </li>
    </ul>
  </section>
</template>
