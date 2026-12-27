<script setup lang="ts">
import type { AssistantConversationListItem } from '~~/shared/assistant-chat'
import { formatRelativeTime, groupConversationsByAge } from '~/utils/conversation-age'

const props = defineProps<{
  items: AssistantConversationListItem[]
  /** null on the start page: "Neuer Chat" is where the user is. */
  activeId: string | null
}>()

const emit = defineEmits<{
  /** "Neuer Chat" was followed, also when the start page is open already. */
  newChat: []
  deleted: [id: string]
}>()

/** Gold marks where the user is (ADR 0016), as in the app's navigation. */
const MARKER_CLASS = 'before:absolute before:inset-y-2 before:start-0 before:w-0.5 before:rounded-full before:bg-secondary'

const { confirm } = useConfirm()
const { t, d, locale } = useI18n()
const apiError = useApiError()
const now = useClientNow()
const headingId = useId()

// Groups and times follow the visitor's clock, so the server renders one
// group without a heading. It takes up its space but stays invisible until
// the page has hydrated: headings that push the rows apart would be worse.
const groups = computed(() => now.value === null
  ? [{ age: null, items: props.items }]
  : groupConversationsByAge(props.items, now.value))

function timeOf(item: AssistantConversationListItem): string {
  return now.value === null ? '' : formatRelativeTime(item.updatedAt, now.value, locale.value) ?? d(new Date(item.updatedAt), 'date')
}

// Every conversation is a page of its own, so the list starts at its top
// again: bring the open one back into view.
const list = useTemplateRef<HTMLElement>('list')
onMounted(async () => {
  await nextTick()
  list.value?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest' })
})

const deletingId = ref<string | null>(null)
const errorMessage = ref('')

function menuItems(item: AssistantConversationListItem) {
  return [{
    label: t('common.delete'),
    icon: 'i-lucide-trash-2',
    color: 'error' as const,
    onSelect: () => onDelete(item),
  }]
}

async function onDelete(item: AssistantConversationListItem) {
  const confirmed = await confirm({
    title: t('assistant.conversations.confirmDelete.title'),
    description: t('assistant.conversations.confirmDelete.description', { title: item.title }),
  })
  if (!confirmed) {
    return
  }

  deletingId.value = item.id
  errorMessage.value = ''
  try {
    await $fetch(`/api/assistant/chat/${item.id}`, { method: 'DELETE' })
    emit('deleted', item.id)
  }
  catch (error) {
    errorMessage.value = apiError(error, 'assistant.conversations.errors.delete')
  }
  finally {
    deletingId.value = null
  }
}
</script>

<template>
  <nav
    class="flex h-full min-h-0 flex-col"
    :aria-label="t('assistant.conversations.title')"
  >
    <!-- A link, so nothing is created until the first message is sent. -->
    <UButton
      to="/assistant?new=1"
      icon="i-lucide-square-pen"
      :label="t('assistant.conversations.new')"
      color="neutral"
      variant="ghost"
      block
      class="tap-target relative shrink-0 justify-start! gap-2.5"
      :ui="{ leadingIcon: 'size-4' }"
      :class="activeId === null ? ['bg-primary/10 text-highlighted', MARKER_CLASS] : ''"
      :aria-current="activeId === null ? 'page' : undefined"
      @click="emit('newChat')"
    />
    <p
      v-if="errorMessage"
      class="px-2.5 pt-2 text-xs text-error"
      role="alert"
    >
      {{ errorMessage }}
    </p>

    <div
      ref="list"
      class="mt-3 min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-y-contain pb-3"
      :class="{ invisible: now === null }"
    >
      <section
        v-for="group in groups"
        :key="group.age ?? 'all'"
        :aria-labelledby="group.age ? `${headingId}-${group.age}` : undefined"
      >
        <h2
          v-if="group.age"
          :id="`${headingId}-${group.age}`"
          class="px-2.5 pb-1 text-xs font-medium text-muted"
        >
          {{ t(`assistant.conversations.age.${group.age}`) }}
        </h2>
        <ul class="space-y-px">
          <li
            v-for="item in group.items"
            :key="item.id"
            class="group relative flex min-h-11 items-center gap-2 rounded-md px-2.5 text-sm transition-colors hover:bg-elevated/60 has-aria-expanded:bg-elevated/60 motion-reduce:transition-none lg:min-h-8"
            :class="item.id === activeId ? ['bg-primary/10', MARKER_CLASS] : ''"
          >
            <!-- The link covers the row; the menu sits above it. -->
            <NuxtLink
              :to="`/assistant/${item.id}`"
              class="min-w-0 flex-1 truncate after:absolute after:inset-0 after:rounded-md focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-focus"
              :class="item.id === activeId ? 'font-medium text-highlighted' : 'text-default'"
              :aria-current="item.id === activeId ? 'page' : undefined"
            >
              {{ item.title }}
            </NuxtLink>
            <!-- With a mouse or the keyboard the menu takes the time's place; on touch both are there. -->
            <time
              :datetime="item.updatedAt"
              class="shrink-0 text-xs text-muted tabular-nums [@media(hover:hover)]:group-hover:opacity-0 [@media(hover:hover)]:group-has-focus-visible:opacity-0 [@media(hover:hover)]:group-has-aria-expanded:opacity-0"
            >{{ timeOf(item) }}</time>
            <UDropdownMenu
              :items="menuItems(item)"
              :content="{ align: 'end' }"
            >
              <UTooltip :text="t('assistant.conversations.menu')">
                <UButton
                  icon="i-lucide-more-horizontal"
                  color="neutral"
                  variant="ghost"
                  size="xs"
                  class="tap-target relative z-10 -me-1.5 shrink-0 text-muted max-lg:-me-2.5 [@media(hover:hover)]:absolute [@media(hover:hover)]:end-2.5 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-has-focus-visible:opacity-100 [@media(hover:hover)]:aria-expanded:opacity-100"
                  :aria-label="t('assistant.conversations.options', { title: item.title })"
                  :loading="deletingId === item.id"
                />
              </UTooltip>
            </UDropdownMenu>
          </li>
        </ul>
      </section>

      <p
        v-if="items.length === 0"
        class="px-2.5 text-sm text-muted"
      >
        {{ t('assistant.conversations.empty') }}
      </p>
    </div>
  </nav>
</template>
