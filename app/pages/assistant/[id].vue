<script setup lang="ts">
import type { AssistantConversationSummary } from '~~/shared/assistant-chat'

usePageTitle('assistant.title')

const { t } = useI18n()

const route = useRoute()
const router = useRouter()
const conversationId = computed(() => route.params.id as string)

const { data: conversationsData, refresh: refreshConversations } = await useAssistantConversations()
const conversations = computed(() => conversationsData.value?.items ?? [])

// The open conversation's summary (its title), from the thread once it has
// loaded it. The title follows the list, which is refreshed after every turn
// (the first message names a new conversation) and when the model names the
// conversation (#129).
const loadedConversation = ref<AssistantConversationSummary | null>(null)
const title = computed(() => {
  const current = loadedConversation.value
  if (!current || current.id !== conversationId.value) {
    return t('assistant.title')
  }
  return (conversations.value.find(item => item.id === current.id) ?? current).title
})

// An old link with a prompt: the thread sends it once it has loaded the
// conversation. The start page hands its message over in memory instead
// (`useAssistantHandoff`).
const initialPrompt = ref(typeof route.query.prompt === 'string' ? route.query.prompt : '')

watch(conversationId, () => {
  initialPrompt.value = ''
})

onMounted(async () => {
  // Out of the URL before the thread can have sent it, so a reload doesn't
  // send it again.
  if (route.query.prompt !== undefined) {
    await router.replace({ query: {} })
  }

  // The list may be from before this conversation was created: refresh, so it
  // shows up right away.
  await refreshConversations()
})

async function onDeleted(id: string) {
  await refreshConversations()
  if (id === conversationId.value) {
    const next = conversations.value[0]
    await navigateTo(next ? `/assistant/${next.id}` : '/assistant')
  }
}
</script>

<template>
  <AssistantShell
    :title="title"
    :conversations="conversations"
    :active-id="conversationId"
    @deleted="onDeleted"
  >
    <AssistantChatThread
      :key="conversationId"
      :conversation-id="conversationId"
      :initial-prompt="initialPrompt"
      @loaded="(summary) => { loadedConversation = summary }"
      @turn-end="refreshConversations"
      @title-change="refreshConversations"
    />
  </AssistantShell>
</template>
