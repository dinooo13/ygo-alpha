<script setup lang="ts">
import type { AssistantConversationListItem } from '~~/shared/assistant-chat'

/**
 * The frame the start page and a conversation share (#203): the page title,
 * the conversation list beside the content from `lg` up, and in a slideover
 * below it, opened from the title row.
 */
const props = defineProps<{
  title: string
  conversations: AssistantConversationListItem[]
  /** The open conversation; null on the start page. */
  activeId: string | null
}>()

const emit = defineEmits<{
  newChat: []
  deleted: [id: string]
}>()

const { t } = useI18n()

const { data: status } = await useAssistantStatus()

// A new account's start page has nothing to list and is a "Neuer Chat" itself.
const hasList = computed(() => props.activeId !== null || props.conversations.length > 0)

const isListOpen = ref(false)

const route = useRoute()
watch(() => route.fullPath, () => {
  isListOpen.value = false
})

function onNewChat() {
  // On the start page the link leads nowhere new, so the route doesn't close it.
  isListOpen.value = false
  emit('newChat')
}
</script>

<template>
  <div class="flex h-[calc(100dvh-5.5rem)] min-h-0 flex-col gap-4 lg:h-[calc(100dvh-4rem)] lg:gap-6">
    <!-- Exactly the height below the mobile header (56px) and the main
         padding (2 × 16px; 2 × 32px from lg), so the page itself never scrolls:
         the content scrolls inside and the composer stays in view. -->
    <LayoutPageHeader
      :eyebrow="t('assistant.title')"
      :title="title"
      truncate
      class="shrink-0 max-sm:flex-row max-sm:items-start max-sm:gap-3"
    >
      <template
        v-if="status?.chat && hasList"
        #actions
      >
        <!-- Icon-only on phones, so the title keeps its row. -->
        <UButton
          icon="i-lucide-messages-square"
          :label="t('assistant.conversations.title')"
          :aria-label="t('assistant.conversations.title')"
          :ui="{ label: 'max-sm:sr-only' }"
          color="neutral"
          variant="outline"
          class="tap-target lg:hidden"
          @click="() => { isListOpen = true }"
        />
      </template>
    </LayoutPageHeader>

    <AssistantUnavailableNotice v-if="!status?.chat" />

    <div
      v-else
      class="flex min-h-0 flex-1"
    >
      <!-- No box of its own: a quiet column, set off by a hairline. -->
      <aside
        v-if="hasList"
        class="hidden w-64 shrink-0 border-e border-default pe-3 lg:block"
      >
        <AssistantConversationList
          :items="conversations"
          :active-id="activeId"
          @new-chat="onNewChat"
          @deleted="(id) => emit('deleted', id)"
        />
      </aside>

      <USlideover
        v-if="hasList"
        v-model:open="isListOpen"
        side="left"
        :title="t('assistant.conversations.title')"
        class="lg:hidden"
        :ui="{ body: 'p-2 sm:p-2' }"
      >
        <template #body>
          <AssistantConversationList
            :items="conversations"
            :active-id="activeId"
            @new-chat="onNewChat"
            @deleted="(id) => emit('deleted', id)"
          />
        </template>
      </USlideover>

      <!-- No surface of its own: the content stands on the page. Up to the
           screen's edges on a phone, where the column brings the padding. -->
      <section class="flex min-w-0 flex-1 flex-col max-lg:-mx-4">
        <slot />
      </section>
    </div>
  </div>
</template>
