<script setup lang="ts">
import type { AssistantConversationSummary } from '~~/shared/assistant-chat'
import type { AssistantUIMessage } from '~~/shared/assistant-ui'
import type { AssistantDraft } from '~/composables/useAssistantChat'
import { ASSISTANT_COLUMN_CLASS } from '~/utils/assistant-layout'
import { buildAnswerSegments } from '~/utils/assistant-work-log'
import { hasMouseAndKeyboard, isFocusLost } from '~/utils/focus'

// One conversation's thread and composer on the AI SDK's chat client and
// Nuxt UI's chat components (docs/adr/0020-assistant-on-the-ai-sdk.md). Keyed
// by the conversation id in the page, so every conversation gets its own
// chat. An answer is rendered from its parts, in order (#203): plain text, the
// work log of what the model did in between (reasoning and tool calls), and
// proposals. A turn that didn't end in an answer says so in the thread.

const props = withDefaults(defineProps<{
  conversationId: string
  /** Sent once the conversation is loaded (an old link with `?prompt=`). */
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

/** The budget refused the turn: it ends like a completed one, but there is no answer to announce. */
let isRefused = false

const composer = useTemplateRef<{ restoreDraft: (draft: AssistantDraft) => void, focus: () => void }>('composer')
const handoff = useAssistantHandoff()
const { usage, isBlocked, refresh: refreshUsage, markBlocked } = useAssistantUsage()

const {
  conversation,
  messages,
  status,
  errorText,
  arePhotosGone,
  loadError,
  isCancelling,
  isWaiting,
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
    isRefused = true
    markBlocked(resetsAt)
    if (draft) {
      composer.value?.restoreDraft(draft)
    }
  },
  onUnsent: draft => composer.value?.restoreDraft(draft),
})

const thread = useTemplateRef<HTMLElement>('thread')

/** For a button that is gone or disabled after its click: the focus goes on to the field, or to the thread where that would open a phone's keyboard. */
function handOnFocus() {
  if (hasMouseAndKeyboard()) {
    composer.value?.focus()
  }
  else {
    thread.value?.focus({ preventScroll: true })
  }
}

function onSend(draft: AssistantDraft) {
  // Not when it was sent with Enter.
  if (document.activeElement instanceof HTMLButtonElement) {
    handOnFocus()
  }
  void send(draft)
}

function onStop() {
  handOnFocus()
  stop()
}

function onRetry() {
  handOnFocus()
  void retry()
}

function onRegenerate() {
  handOnFocus()
  void regenerate()
}

// The used-up budget locks the field, maybe while the user is in it.
watch(isBlocked, async (blocked) => {
  await nextTick()
  if (blocked && isFocusLost()) {
    thread.value?.focus({ preventScroll: true })
  }
})

/** While it waits for a turn it doesn't stream, the thread looks like one whose answer is about to start. */
const threadStatus = computed(() => isWaiting.value ? 'submitted' : status.value)
const isWorking = computed(() => threadStatus.value === 'submitted' || threadStatus.value === 'streaming')
const lastMessage = computed(() => messages.value.at(-1))

const canAnswerAgain = computed(() => !isBlocked.value && !arePhotosGone.value)

/** Whether the last answer may be replaced: while no turn runs, some budget is left, its question is complete, and none of its proposals was applied or rejected yet. */
function canRegenerate(message: AssistantUIMessage): boolean {
  return message.id === lastMessage.value?.id
    && !isWorking.value
    && !isCancelling.value
    && canAnswerAgain.value
    && errorText.value === ''
    && message.parts.every(part => part.type !== 'data-action' || actionView(part.data).status === 'pending')
}

/** False for an answer that broke off before its first part: the client keeps it, the server doesn't store it. */
function hasContent(message: AssistantUIMessage): boolean {
  return message.parts.some(part => part.type !== 'step-start')
}

type TurnNotice = { kind: 'error' | 'cancelled' | 'unanswered', text: string, canRetry: boolean }

/** How the thread's last turn ended, when that wasn't with an answer. Also for a question that was stored but never answered (or only with an empty message): its retry must not depend on an error, which a reload or a refused retry clears. */
const lastTurnNotice = computed<TurnNotice | null>(() => {
  const last = lastMessage.value
  if (isWorking.value || isCancelling.value || !last) {
    return null
  }
  if (errorText.value !== '') {
    return { kind: 'error', text: errorText.value, canRetry: canAnswerAgain.value }
  }
  return last.role === 'user' || (!hasContent(last) && !last.metadata?.cancelled)
    ? { kind: 'unanswered', text: t(arePhotosGone.value ? 'assistant.thread.unansweredPhotos' : 'assistant.thread.unanswered'), canRetry: canAnswerAgain.value }
    : null
})

function noticeOf(message: AssistantUIMessage): TurnNotice | null {
  if (lastTurnNotice.value && message.id === threadMessages.value.at(-1)?.id) {
    return lastTurnNotice.value
  }
  if (!message.metadata?.cancelled) {
    return null
  }
  const needsPhotos = message.id === lastMessage.value?.id && arePhotosGone.value
  return { kind: 'cancelled', text: t(needsPhotos ? 'assistant.thread.cancelledPhotos' : 'assistant.thread.cancelled'), canRetry: canRegenerate(message) }
}

// UChatMessages leaves out a message without parts; this keeps one that only holds a notice.
const NOTICE_ONLY: AssistantUIMessage['parts'] = [{ type: 'step-start' }]

// `step-start` parts only mark the model's steps; a message with nothing else
// (yet) isn't shown, so the "working" line stays until there is. A notice
// stands in the answer it is about, else in an answer of its own: only the
// last message of UChatMessages is as high as the view, so anything below the
// messages would be far away from them.
const threadMessages = computed<AssistantUIMessage[]>(() => {
  const list = messages.value.map((message) => {
    const parts = message.parts.filter(part => part.type !== 'step-start')
    return { ...message, parts: parts.length === 0 && message.metadata?.cancelled ? NOTICE_ONLY : parts }
  })
  const last = list.at(-1)
  if (!lastTurnNotice.value || !last) {
    return list
  }
  if (last.role === 'user') {
    return [...list, { id: `${last.id}-notice`, role: 'assistant', parts: NOTICE_ONLY }]
  }
  return last.parts.length > 0 ? list : [...list.slice(0, -1), { ...last, parts: NOTICE_ONLY }]
})

/** Of an answer the thread only waits for, the finished steps are stored: the "working" line under them says the rest. */
function segmentsOf(message: AssistantUIMessage) {
  return buildAnswerSegments(message.parts, isWorking.value && !isWaiting.value && message.id === lastMessage.value?.id)
}

function photosOf(message: AssistantUIMessage): Array<{ index: number, url?: string }> {
  return message.parts.flatMap(part => part.type === 'file' || part.type === 'data-image' ? [part] : [])
    .map((part, index) => part.type === 'file' ? { index: index + 1, url: part.url } : { index: part.data.index })
}

function textOf(message: AssistantUIMessage): string {
  return message.parts.flatMap(part => part.type === 'text' && part.text.trim() !== '' ? [part.text] : []).join('\n\n')
}

// Said to screen readers instead of the streaming text. An error speaks for itself (`role="alert"`).
const announcement = ref('')
watch(isWorking, (working) => {
  if (working) {
    isRefused = false
    announcement.value = t('assistant.thread.answering')
  }
  else if (isRefused || lastTurnNotice.value?.kind === 'error') {
    announcement.value = ''
  }
  else if (isCancelling.value || lastMessage.value?.metadata?.cancelled) {
    announcement.value = t('assistant.thread.cancelled')
  }
  else {
    announcement.value = lastTurnNotice.value?.text ?? t('assistant.thread.answered')
  }
})

// `aria-label` is a native attribute the button passes through; its props
// type only knows button props.
const autoScrollButton = computed(() => ({ 'aria-label': t('assistant.thread.scrollToBottom') }) as Record<string, string>)

// The thread shows once the budget is known too, so a blocked user never sees
// a composer that works for a moment.
const isReady = ref(false)
const isReloading = ref(false)
let isLeft = false
/** An old link's prompt, until it is sent or in the composer. */
let prompt = props.initialPrompt

onBeforeUnmount(() => {
  isLeft = true
})

/** Loads the conversation, then goes on with the message that waits for it; "Erneut versuchen" after a failed load does the same. */
async function open() {
  const isReload = isReady.value
  isReloading.value = isReload
  await Promise.all([load(), refreshUsage()])
  isReloading.value = false
  isReady.value = true
  await nextTick()
  // Left meanwhile: the message stays with the handoff, as a draft.
  if (loadError.value || isLeft) {
    return
  }
  if (isReload && isFocusLost()) {
    handOnFocus()
  }
  // The start page's message, handed out only once. From here on it is either
  // sent or in the composer, where `send` puts it too while another turn runs.
  const started = handoff.take(props.conversationId, messages.value)
  const draft = started?.draft ?? (prompt === '' ? null : { text: prompt, files: [] })
  prompt = ''
  if (draft && (isBlocked.value || started?.send === false)) {
    composer.value?.restoreDraft(draft)
    handoff.discard(props.conversationId)
    return
  }
  if (started && hasMouseAndKeyboard()) {
    // The user was typing a moment ago and can go on.
    composer.value?.focus()
  }
  if (draft) {
    await send(draft)
    if (errorText.value === '') {
      handoff.discard(props.conversationId)
    }
    else {
      handoff.keep(props.conversationId)
    }
  }
}

onMounted(open)

watch(conversation, (summary) => {
  if (summary) {
    emit('loaded', summary)
  }
})
</script>

<template>
  <div
    v-if="loadError"
    class="py-4 sm:py-6"
    :class="ASSISTANT_COLUMN_CLASS"
  >
    <AssistantTurnNotice
      kind="error"
      :text="loadError"
      can-retry
      :retrying="isReloading"
      @retry="open"
    />
  </div>

  <template v-else-if="isReady">
    <p
      role="status"
      class="sr-only"
    >
      {{ announcement }}
    </p>

    <!-- Not a tab stop of its own: it holds the focus when the control that had it is gone. -->
    <div
      ref="thread"
      role="region"
      :aria-label="t('assistant.thread.label')"
      tabindex="-1"
      data-testid="assistant-thread"
      class="min-h-0 flex-1 overflow-y-auto overscroll-y-contain py-4 focus:outline-none sm:py-6"
    >
      <div :class="ASSISTANT_COLUMN_CLASS">
        <p
          v-if="threadMessages.length === 0"
          class="text-sm text-muted"
        >
          {{ t('assistant.thread.empty') }}
        </p>

        <UChatMessages
          :messages="threadMessages"
          :status="threadStatus"
          should-auto-scroll
          :auto-scroll="autoScrollButton"
          :assistant="{ variant: 'naked', side: 'left' }"
          :user="{ variant: 'naked', side: 'right' }"
        >
          <template #indicator>
            <AssistantWorkRow
              icon="i-lucide-sparkles"
              :label="t('assistant.work.working')"
              busy
            />
          </template>

          <template #content="{ message }">
            <span class="sr-only">{{ t(message.role === 'user' ? 'assistant.thread.you' : 'assistant.thread.assistant') }}</span>
            <div
              v-if="message.role === 'user'"
              class="flex flex-col items-end gap-1.5"
            >
              <ul
                v-if="photosOf(message).length > 0"
                class="flex flex-wrap justify-end gap-1.5"
              >
                <li
                  v-for="photo in photosOf(message)"
                  :key="photo.index"
                >
                  <img
                    v-if="photo.url"
                    :src="photo.url"
                    :alt="t('assistant.thread.photo', { index: photo.index })"
                    class="size-14 rounded-lg object-cover ring-1 ring-default"
                  >
                  <!-- The photo itself is never stored (ADR 0010). -->
                  <span
                    v-else
                    class="inline-flex items-center gap-1.5 rounded-lg bg-accented px-2.5 py-1 text-xs text-default dark:bg-elevated"
                  >
                    <UIcon
                      name="i-lucide-image"
                      class="size-3.5"
                    />
                    {{ t('assistant.thread.photo', { index: photo.index }) }}
                  </span>
                </li>
              </ul>
              <AssistantMessageText
                v-if="textOf(message) !== ''"
                :text="textOf(message)"
                class="max-w-full rounded-2xl bg-accented px-3.5 py-2 text-default dark:bg-elevated"
              />
            </div>

            <template v-else>
              <template
                v-for="segment in segmentsOf(message)"
                :key="`${message.id}-${segment.key}`"
              >
                <AssistantMessageText
                  v-if="segment.type === 'text'"
                  :text="segment.text"
                  markdown
                  :streaming="segment.streaming"
                  class="text-default"
                />
                <AssistantWorkLog
                  v-else-if="segment.type === 'work'"
                  :rows="segment.rows"
                  :running="segment.running"
                />
                <AssistantActionCard
                  v-else
                  :action="actionView(segment.action)"
                  @updated="updateAction"
                />
              </template>
              <AssistantTurnNotice
                v-if="noticeOf(message)"
                v-bind="noticeOf(message)!"
                @retry="onRetry"
              />
            </template>
          </template>

          <template #actions="{ message }">
            <AssistantMessageActions
              v-if="message.parts !== NOTICE_ONLY"
              :text="textOf(message)"
              :can-regenerate="message.role === 'assistant' && !message.metadata?.cancelled && canRegenerate(message)"
              @regenerate="onRegenerate"
            />
          </template>
        </UChatMessages>
      </div>
    </div>

    <AssistantComposer
      ref="composer"
      :class="ASSISTANT_COLUMN_CLASS"
      :status="status"
      :cancelling="isCancelling"
      :waiting="isWaiting"
      :usage="usage"
      @send="onSend"
      @stop="onStop"
      @refresh-usage="refreshUsage"
    />
  </template>
</template>
