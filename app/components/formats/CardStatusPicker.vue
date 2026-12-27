<script setup lang="ts">
// Picks individual catalog cards for a `card_status` rule: a debounced search
// against /api/catalog/cards plus removable chips for the selected cards, and
// "Liste einfügen" for many cards at once (#218).
// Names of already-selected cards come from the format response
// (`cardNames`, already in the card language), so editing a saved rule never
// shows bare passcodes.

import type { EntryCandidate } from '~/utils/card-entry'

interface CatalogSearchItem {
  id: number
  name: string
  nameDe: string | null
  type: string
}

const props = defineProps<{
  modelValue: number[]
  cardNames: Record<string, string>
  /** The rule's status in words; the list dialog says which rule it fills. */
  statusLabel: string
  disabled?: boolean
  label?: string
}>()

const emit = defineEmits<{
  'update:modelValue': [value: number[]]
  'resolved': [cards: Array<{ id: number, name: string }>]
}>()

const { t } = useI18n()
const { cardName, cardValue } = useCardText()

const search = ref('')
const results = ref<CatalogSearchItem[]>([])
const isSearching = ref(false)

let debounceTimer: ReturnType<typeof setTimeout> | undefined

watch(search, (value) => {
  clearTimeout(debounceTimer)
  const term = value.trim()
  if (term === '') {
    results.value = []
    return
  }

  debounceTimer = setTimeout(async () => {
    isSearching.value = true
    try {
      const response = await $fetch<{ items: CatalogSearchItem[] }>('/api/catalog/cards', {
        query: { q: term, pageSize: 8, sort: 'name' },
      })
      results.value = response.items ?? []
    }
    catch {
      results.value = []
    }
    finally {
      isSearching.value = false
    }
  }, 300)
})

function nameFor(id: number): string {
  return props.cardNames[String(id)] ?? `#${id}`
}

function addCard(card: CatalogSearchItem) {
  if (!props.modelValue.includes(card.id)) {
    emit('resolved', [{ id: card.id, name: cardName(card) }])
    emit('update:modelValue', [...props.modelValue, card.id])
  }
  search.value = ''
  results.value = []
}

const isListOpen = ref(false)

/** `cards` are new to the rule (CardListModal). */
function addListCards(cards: EntryCandidate[]) {
  emit('resolved', cards.map(card => ({ id: card.cardId, name: cardName(card) })))
  emit('update:modelValue', [...props.modelValue, ...cards.map(card => card.cardId)])
}

function removeCard(id: number) {
  emit('update:modelValue', props.modelValue.filter(entry => entry !== id))
}
</script>

<template>
  <div class="space-y-2">
    <!-- A pasted banlist is 100 cards and more: it scrolls instead of pushing
         the rest of the format off the page. -->
    <div
      v-if="modelValue.length > 0"
      class="flex max-h-72 flex-wrap gap-1.5 overflow-y-auto"
    >
      <span
        v-for="id in modelValue"
        :key="id"
        class="inline-flex items-center gap-1 rounded-full bg-elevated py-0.5 pl-2.5 pr-1 text-xs text-default"
      >
        {{ nameFor(id) }}
        <UButton
          icon="i-lucide-x"
          color="neutral"
          variant="ghost"
          size="xs"
          :disabled="disabled"
          :aria-label="t('formats.cardPicker.remove', { name: nameFor(id) })"
          class="tap-target"
          @click="removeCard(id)"
        />
      </span>
    </div>
    <p
      v-else
      class="text-xs text-muted"
    >
      {{ t('formats.cardPicker.none') }}
    </p>

    <div class="flex flex-wrap items-center gap-2">
      <UInput
        v-model="search"
        icon="i-lucide-search"
        :disabled="disabled"
        :placeholder="t('formats.cardPicker.searchPlaceholder')"
        :aria-label="label ?? t('formats.cardPicker.searchLabel')"
      />
      <UButton
        v-if="!disabled"
        icon="i-lucide-clipboard-paste"
        color="neutral"
        variant="outline"
        :label="t('formats.cardList.button')"
        @click="() => { isListOpen = true }"
      />
    </div>

    <ul
      v-if="results.length > 0"
      class="max-h-48 divide-y divide-default overflow-y-auto rounded-lg border border-default"
    >
      <li
        v-for="card in results"
        :key="card.id"
      >
        <button
          type="button"
          class="flex w-full flex-col items-start px-3 py-1.5 text-left hover:bg-elevated/50"
          :disabled="disabled"
          @click="addCard(card)"
        >
          <span class="text-sm text-highlighted">{{ cardName(card) }}</span>
          <span class="text-xs text-muted">{{ cardValue('type', card.type) }}</span>
        </button>
      </li>
    </ul>

    <p
      v-else-if="isSearching"
      class="text-xs text-muted"
    >
      {{ t('formats.cardPicker.searching') }}
    </p>

    <FormatsCardListModal
      v-if="!disabled"
      v-model:open="isListOpen"
      :status-label="statusLabel"
      :card-ids="modelValue"
      @add="addListCards"
    />
  </div>
</template>
