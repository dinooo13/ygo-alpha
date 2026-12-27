<script setup lang="ts">
import type { AssistantConversationSummary } from '~~/shared/assistant-chat'
import type { AssistantUIMessage } from '~~/shared/assistant-ui'
import type { AssistantDraft } from '~/composables/useAssistantChat'
import { isToolPart } from '~/utils/assistant-tool-activity'

// One conversation's thread and composer on the AI SDK's chat client and
// Nuxt UI's chat components (docs/adr/0020-assistant-on-the-ai-sdk.md). Keyed
// by the conversation id in the page, so every conversation gets its own
// chat. Each message is rendered from its parts, in order: text, the
// model's reasoning (collapsed, also while streaming — #128), tool chips and
// proposals.

const props = withDefaults(defineProps<{
  conversationId: string
  /** Sent once the conversation is loaded (an example prompt from /assistant). */
  initialPrompt?: string
}>(), {
  initialPrompt: '',
})

const emit = defineEmits<{
  /** The conversation's summary, once loaded (its title). */
  loaded: [conversation: AssistantConversationSummary]
  /** A turn ended (however): its title and place in the list may have changed. */
  turnEnd: []
  /** The model named the conversation (#129): its title changed. */
  titleChange: []
}>()

const { t } = useI18n()

const composer = useTemplateRef<{ restoreDraft: (draft: AssistantDraft) => void }>('composer')
const { usage, isBlocked, refresh: refreshUsage, markBlocked } = useAssistantUsage()

const {
  conversation,
  messages,
  status,
  errorText,
  loadError,
  isCancelling,
  load,
  send,
  stop,
  retry,
  regenerate,
  updateAction,
  actionView,
} = useAssistantChat(props.conversationId, {
  onTurnEnd: () => emit('turnEnd'),
  onTitleChange: () => emit('titleChange'),
  onUsage: refreshUsage,
  onBudgetExhausted: ({ draft, resetsAt }) => {
    markBlocked(resetsAt)
    if (draft) {
      composer.value?.restoreDraft(draft)
    }
  },
})

// `step-start` parts only mark the model's steps; a message with nothing
// else (yet) isn't shown, so the "typing" indicator stays until there is.
const threadMessages = computed<AssistantUIMessage[]>(() => messages.value.map(message => ({
  ...message,
  parts: message.parts.filter(part => part.type !== 'step-start'),
})))

const isTurnRunning = computed(() => status.value === 'submitted' || status.value === 'streaming')
const lastMessageId = computed(() => messages.value.at(-1)?.id)

/** "Neu erzeugen" on the last answer: while no turn runs, some budget is left, and none of its proposals was applied or rejected yet. */
function canRegenerate(message: AssistantUIMessage): boolean {
  return message.id === lastMessageId.value
    && !isTurnRunning.value
    && !isBlocked.value
    && status.value !== 'error'
    && message.parts.every(part => part.type !== 'data-action' || actionView(part.data).status === 'pending')
}

// `aria-label` is a native attribute the button passes through; its props
// type only knows button props.
const autoScrollButton = computed(() => ({ 'aria-label': t('assistant.thread.scrollToBottom') }) as Record<string, string>)

// The thread shows once the budget is known too, so a blocked user never sees
// a composer that works for a moment.
const isReady = ref(false)

onMounted(async () => {
  await Promise.all([load(), refreshUsage()])
  isReady.value = true
  if (props.initialPrompt === '' || loadError.value) {
    return
  }
  const draft = { text: props.initialPrompt, files: [] }
  if (isBlocked.value) {
    await nextTick()
    composer.value?.restoreDraft(draft)
    return
  }
  await send(draft)
})

watch(conversation, (summary) => {
  if (summary) {
    emit('loaded', summary)
  }
})
</script>

<template>
  <p
    v-if="loadError"
    class="p-4 text-sm text-error"
  >
    {{ loadError }}
  </p>

  <template v-else-if="isReady">
    <div
      data-testid="assistant-thread"
      class="min-h-0 flex-1 overflow-y-auto overscroll-y-contain p-4"
    >
      <p
        v-if="threadMessages.length === 0"
        class="text-sm text-muted"
      >
        {{ t('assistant.thread.empty') }}
      </p>

      <UChatMessages
        :messages="threadMessages"
        :status="status"
        should-auto-scroll
        :auto-scroll="autoScrollButton"
        :assistant="{ icon: 'i-lucide-sparkles', variant: 'naked', side: 'left' }"
        :user="{ variant: 'solid', side: 'right' }"
      >
        <template #files="{ parts }">
          <img
            v-for="(part, index) in parts"
            :key="index"
            :src="part.url"
            :alt="t('assistant.thread.photo', { index: index + 1 })"
            class="size-16 rounded-md object-cover ring-1 ring-default"
          >
        </template>

        <template #content="{ message }">
          <template v-if="message.role === 'user'">
            <ul
              v-if="message.parts.some(part => part.type === 'data-image')"
              class="mb-1.5 flex flex-wrap gap-1"
            >
              <template
                v-for="(part, index) in message.parts"
                :key="index"
              >
                <li
                  v-if="part.type === 'data-image'"
                  class="inline-flex items-center gap-1 rounded-full bg-on-primary/15 px-2 py-0.5 text-xs"
                >
                  <UIcon
                    name="i-lucide-image"
                    class="size-3"
                  />
                  {{ t('assistant.thread.photo', { index: part.data.index }) }}
                </li>
              </template>
            </ul>
            <template
              v-for="(part, index) in message.parts"
              :key="index"
            >
              <AssistantMessageText
                v-if="part.type === 'text' && part.text !== ''"
                :text="part.text"
              />
            </template>
          </template>

          <template v-else>
            <template
              v-for="(part, index) in message.parts"
              :key="`${message.id}-${index}`"
            >
              <AssistantMessageText
                v-if="part.type === 'text' && part.text.trim() !== ''"
                :text="part.text"
                markdown
                :streaming="part.state === 'streaming' && isTurnRunning && message.id === lastMessageId"
                class="w-fit max-w-full rounded-2xl rounded-bl-md bg-elevated px-3.5 py-2.5 text-default ring-1 ring-default sm:max-w-[85%]"
              />
              <AssistantReasoning
                v-else-if="part.type === 'reasoning'"
                :text="part.text"
                :streaming="part.state === 'streaming' && isTurnRunning && message.id === lastMessageId"
              />
              <AssistantToolPart
                v-else-if="isToolPart(part)"
                :part="part"
              />
              <AssistantActionCard
                v-else-if="part.type === 'data-action'"
                :action="actionView(part.data)"
                @updated="updateAction"
              />
            </template>

            <div
              v-if="canRegenerate(message)"
              class="flex items-center gap-2 text-xs text-muted"
            >
              <UButton
                icon="i-lucide-refresh-cw"
                :label="t('assistant.thread.regenerate')"
                color="neutral"
                variant="link"
                size="xs"
                class="px-0"
                @click="regenerate"
              />
            </div>
          </template>
        </template>
      </UChatMessages>
    </div>

    <p
      v-if="errorText"
      class="px-4 pb-2 text-sm text-error"
      role="alert"
    >
      {{ errorText }}
    </p>

    <AssistantComposer
      ref="composer"
      :status="status"
      :cancelling="isCancelling"
      :usage="usage"
      @send="send"
      @stop="stop"
      @retry="retry"
      @refresh-usage="refreshUsage"
    />
  </template>
</template>
