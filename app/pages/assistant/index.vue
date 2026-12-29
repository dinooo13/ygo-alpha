<script setup lang="ts">
import type { LocationQuery } from 'vue-router'
import type { AssistantConversationSummary } from '~~/shared/assistant-chat'
import type { AssistantDraft } from '~/composables/useAssistantChat'
import { ASSISTANT_COLUMN_CLASS } from '~/utils/assistant-layout'
import { hasMouseAndKeyboard } from '~/utils/focus'

// The start page (#203): the composer and a few examples. Its first message
// creates the conversation and moves on to it; until then nothing is stored,
// so "Neuer Chat" (`?new=1`) leaves no empty conversations behind.

usePageTitle('assistant.title')

const { t } = useI18n()
const apiError = useApiError()
const route = useRoute()

// Something to click on a first visit instead of a blank page (three examples
// from docs/Roadmap.md, Phase 8). Sent as the user's message, so they are in
// the interface language.
const EXAMPLE_PROMPT_KEYS = ['inventory', 'deck', 'photo'] as const
const EXAMPLE_PROMPT_ICONS = { inventory: 'i-lucide-archive', deck: 'i-lucide-layers', photo: 'i-lucide-camera' } as const
const examplePrompts = computed(() => EXAMPLE_PROMPT_KEYS.map(key => ({
  key,
  icon: EXAMPLE_PROMPT_ICONS[key],
  text: t(`assistant.index.examples.${key}`),
})))

// A question from the dashboard (#240), for the composer below. Taken before
// the first request, so it is gone with this page if the user leaves meanwhile.
const question = takeAssistantPrompt()

const { data: status } = await useAssistantStatus()

const { data: conversationsData, refresh: refreshConversations } = await useAssistantConversations()
const conversations = computed(() => conversationsData.value?.items ?? [])

// A returning user almost always wants to pick up where they left off: plain
// `/assistant` goes on to the newest thread. Replaced, so "back" doesn't end
// up here and bounce forward again.
function newestConversation(query: LocationQuery): string | null {
  const newest = status.value?.chat && query.new === undefined ? conversations.value[0] : undefined
  return newest ? `/assistant/${newest.id}` : null
}
// The user may have gone on while the list loaded: this page is gone then.
// Without it the current route is another page's, and a guard registered now
// would stay on that route: on a conversation's, it would undo every switch to
// another conversation.
let isStaying = getCurrentScope()?.active === true
const newest = isStaying ? newestConversation(route.query) : null
if (newest) {
  const failure = await navigateTo(newest, { replace: true })
  // Stopped, for example by a second click on the same link: the page stays.
  isStaying = Boolean(failure) && getCurrentScope()?.active === true
}
if (isStaying) {
  // From `?new=1` the sidebar's "Assistent" leads to this same page, whose setup
  // doesn't run again. Redirected before the URL changes, so "back" leads here.
  onBeforeRouteUpdate(async (to) => {
    if (to.query.new === undefined) {
      await refreshConversations()
    }
    return newestConversation(to.query) ?? true
  })
}

const { usage, isBlocked, refresh: refreshUsage } = useAssistantUsage()
const handoff = useAssistantHandoff()

const composer = useTemplateRef<{
  restoreDraft: (draft: AssistantDraft) => void
  focus: () => void
  send: () => void
  text: () => string
}>('composer')

const isStarting = ref(false)
const errorMessage = ref('')
const { hasLeft } = isStaying
  ? useRouteLeave(() => {
      isStarting.value = false
    })
  : { hasLeft: async () => true }

// The thread's code couldn't be loaded, usually after a deploy: Nuxt then opens
// the address as a page load (its chunk-reload plugin).
const chunkErrors = new Set<unknown>()
onScopeDispose(useNuxtApp().hook('app:chunkError', ({ error }) => {
  chunkErrors.add(error)
}))

/** The new conversation isn't needed after all: don't leave an empty one. */
function discardConversation(id: string) {
  handoff.discard(id)
  void $fetch(`/api/assistant/chat/${id}`, { method: 'DELETE' }).catch(() => {})
}

/**
 * Creates the conversation and hands its first message to the thread, which
 * sends it. The composer keeps the draft until this page is gone, so nothing
 * is lost when that fails: it can be sent again. Once the usage budget is used
 * up nothing is created; asked again right here, since it may have changed
 * since the page loaded.
 */
async function start(draft: AssistantDraft) {
  if (isStarting.value) {
    return
  }
  isStarting.value = true
  errorMessage.value = ''
  let created: AssistantConversationSummary | null = null
  try {
    await refreshUsage()
    if (isBlocked.value || await hasLeft()) {
      isStarting.value = false
      return
    }
    created = await $fetch<AssistantConversationSummary>('/api/assistant/chat', { method: 'POST' })
    if (await hasLeft()) {
      // Don't pull the user back.
      discardConversation(created.id)
      isStarting.value = false
      return
    }
    handoff.give(created.id, draft)
    // Stays "starting" until the page is gone, so a second Enter finds
    // nothing to send. Replaced: "back" leads to where the user came from.
    const failure = await navigateTo(`/assistant/${created.id}`, { replace: true })
    if (failure) {
      throw failure
    }
  }
  catch (error) {
    if (chunkErrors.has(error)) {
      // The page load finds the conversation, and the message as a draft.
      return
    }
    if (created) {
      discardConversation(created.id)
    }
    errorMessage.value = apiError(error, 'assistant.conversations.errors.create')
    isStarting.value = false
  }
}

/** An example goes out right away, with photos already attached, also when it is still there after a failed try; to other text it is only added. */
async function pickExample(example: string) {
  const written = composer.value?.text()
  if (written !== example) {
    composer.value?.restoreDraft({ text: example, files: [] })
    await nextTick()
  }
  if (written === '' || written === example) {
    composer.value?.send()
  }
  else {
    composer.value?.focus()
  }
}

/** The field is ready to type. */
function focusComposer() {
  if (hasMouseAndKeyboard()) {
    composer.value?.focus()
  }
}

onMounted(() => {
  if (status.value?.chat) {
    void refreshUsage()
    if (question) {
      composer.value?.restoreDraft({ text: question, files: [] })
    }
    focusComposer()
  }
})
</script>

<template>
  <AssistantShell
    :title="t('assistant.conversations.new')"
    :conversations="conversations"
    :active-id="null"
    @new-chat="focusComposer"
    @deleted="() => refreshConversations()"
  >
    <div class="min-h-0 flex-1 overflow-y-auto">
      <div
        class="flex min-h-full flex-col justify-center pb-[10vh]"
        :class="ASSISTANT_COLUMN_CLASS"
      >
        <div class="mb-4 text-center">
          <h2 class="text-2xl font-medium text-balance text-highlighted">
            {{ t('assistant.index.start') }}
          </h2>
          <p class="mx-auto mt-2 max-w-xl text-sm text-balance text-muted">
            {{ t('assistant.index.intro') }}
          </p>
        </div>

        <AssistantComposer
          ref="composer"
          :usage="usage"
          :starting="isStarting"
          :error="errorMessage || undefined"
          keep-draft
          @send="start"
          @refresh-usage="refreshUsage"
        />

        <ul class="mt-4 space-y-px px-1.5">
          <li
            v-for="prompt in examplePrompts"
            :key="prompt.key"
          >
            <UButton
              :icon="prompt.icon"
              :label="prompt.text"
              color="neutral"
              variant="ghost"
              block
              class="tap-target justify-start! gap-2.5 text-start text-muted hover:text-default"
              :ui="{ leadingIcon: 'size-4', label: 'whitespace-normal' }"
              :disabled="isStarting || isBlocked"
              @click="pickExample(prompt.text)"
            />
          </li>
        </ul>
      </div>
    </div>
  </AssistantShell>
</template>
