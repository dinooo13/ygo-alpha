<script setup lang="ts">
import { toolCallLabel, toolIcon, toolOutcomeSummary, toolPartCall, toolPartOutcome } from '~/utils/assistant-tool-activity'
import type { AssistantToolPartLike } from '~/utils/assistant-tool-activity'

// One tool call of an answer as a line of the work log (ADR 0014/0020): what
// the assistant does ("Sucht im Katalog: Dark Magician", with the deck's name
// instead of its id, #53, and the card's name in the card language instead of
// its id once `get_card` is done, #128), then what came out of it. A failed
// call opens to show the (technical, English) error the model got.
const props = defineProps<{
  part: AssistantToolPartLike
  busy: boolean
}>()

const { t, n } = useI18n()
const { cardName } = useCardText()

const call = computed(() => toolPartCall(props.part, cardName))
const result = computed(() => toolPartOutcome(props.part))
const isFailed = computed(() => result.value.state === 'error')
const outcome = computed(() => result.value.outcome
  && toolOutcomeSummary(t, call.value.name, !isFailed.value, result.value.outcome, count => n(count, 'integer')))
const errorDetail = computed(() => isFailed.value ? result.value.outcome?.error : undefined)
</script>

<template>
  <AssistantWorkRow
    :icon="isFailed ? 'i-lucide-circle-x' : toolIcon(call.name)"
    :label="toolCallLabel(t, call)"
    :outcome="outcome"
    :busy="busy"
    :failed="isFailed"
    :expandable="Boolean(errorDetail)"
    data-testid="assistant-tool"
    :data-outcome="result.state"
  >
    {{ errorDetail }}
  </AssistantWorkRow>
</template>
