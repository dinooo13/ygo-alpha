<script setup lang="ts">
/**
 * "Liste einfügen" of a card rule (#218): one card per line, matched by quick
 * entry's `POST /api/inventory/entry/suggest`. Certain matches go into the
 * rule at once; the other lines stay here until a card is picked or they are
 * skipped. Nothing is saved: the format editor does that.
 */
import { MAX_FILTER_ENTRIES } from '~~/shared/rule-formats'
import { isEntryRowResolved, selectedCandidate } from '~/utils/card-entry'
import type { EntryCandidate, EntryRow, EntrySuggestResult } from '~/utils/card-entry'
import { cardListLines, chunkCardListLines, MAX_CARD_LIST_LINES, sortCardListMatches } from '~/utils/format-card-list'

const props = defineProps<{
  open: boolean
  /** The rule's status ("Verboten"): a list applies to this rule only. */
  statusLabel: string
  /** The cards already in the rule. */
  cardIds: number[]
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  'add': [cards: EntryCandidate[]]
}>()

const { t, n } = useI18n()
const count = useCount()
const apiError = useApiError()
const toast = useToast()

const openProxy = computed({
  get: () => props.open,
  set: value => emit('update:open', value),
})

// Names and codes, the same in every language.
const PLACEHOLDER = ['Pot of Greed', 'Dark Magician', 'SDY-006', '46986414'].join('\n')

const text = ref('')
const rows = ref<EntryRow[]>([])
const added = ref(0)
const skipped = ref(0)
const errorMessage = ref('')
const isMatching = ref(false)
let request: AbortController | undefined

const isReview = computed(() => rows.value.length > 0)

// Closing the dialog drops a running lookup, so it can't add cards later.
watch(() => props.open, (open) => {
  request?.abort()
  if (open) {
    text.value = ''
    rows.value = []
    added.value = 0
    skipped.value = 0
    errorMessage.value = ''
  }
})
onBeforeUnmount(() => request?.abort())

/** Hands the cards to the rule, or says why they don't fit. */
function addToRule(cards: EntryCandidate[]): boolean {
  const total = props.cardIds.length + cards.length
  if (total > MAX_FILTER_ENTRIES) {
    errorMessage.value = t('formats.cardList.errors.tooManyCards', { max: n(MAX_FILTER_ENTRIES, 'integer'), count: n(total, 'integer') })
    return false
  }
  if (cards.length > 0) {
    emit('add', cards)
    added.value += cards.length
  }
  return true
}

function finish() {
  toast.add({
    title: count('formats.cardList.added', added.value),
    description: skipped.value > 0 ? count('formats.cardList.skipped', skipped.value) : undefined,
    icon: 'i-lucide-check',
    color: 'success',
  })
  openProxy.value = false
}

async function match() {
  const lines = cardListLines(text.value)
  if (lines.length === 0) {
    errorMessage.value = t('formats.cardList.errors.empty')
    return
  }
  if (lines.length > MAX_CARD_LIST_LINES) {
    errorMessage.value = t('formats.cardList.errors.tooManyLines', { max: n(MAX_CARD_LIST_LINES, 'integer') })
    return
  }

  const current = new AbortController()
  request = current
  isMatching.value = true
  errorMessage.value = ''
  try {
    // One batch after the other; nothing is added until all are back, so a
    // failed one leaves the rule and the text as they were.
    const results: EntrySuggestResult[] = []
    for (const items of chunkCardListLines(lines)) {
      const response = await $fetch<{ results: EntrySuggestResult[] }>('/api/inventory/entry/suggest', {
        method: 'POST',
        body: { items },
        signal: current.signal,
      })
      results.push(...response.results)
    }
    if (current.signal.aborted) {
      return
    }

    const matches = sortCardListMatches(results, props.cardIds)
    if (!addToRule(matches.cards)) {
      return
    }
    skipped.value = matches.skipped
    rows.value = matches.open
    if (matches.open.length === 0) {
      finish()
    }
  }
  catch (error) {
    if (!current.signal.aborted) {
      errorMessage.value = apiError(error, 'formats.cardList.errors.matchFailed')
    }
  }
  finally {
    if (request === current) {
      isMatching.value = false
    }
  }
}

function updateRow(id: string, patch: Partial<EntryRow>) {
  rows.value = rows.value.map(row => row.id === id ? { ...row, ...patch } : row)
}

function skipRow(id: string) {
  const rest = rows.value.filter(row => row.id !== id)
  if (rest.length === 0) {
    finish()
    return
  }
  rows.value = rest
}

/** The cards picked for the open lines, without those the rule already has. */
const picked = computed(() => {
  const byId = new Map<number, EntryCandidate>()
  for (const row of rows.value) {
    const card = selectedCandidate(row)
    if (card && !props.cardIds.includes(card.cardId)) {
      byId.set(card.cardId, card)
    }
  }
  return [...byId.values()]
})
const resolvedCount = computed(() => rows.value.filter(isEntryRowResolved).length)
const withoutCardCount = computed(() => rows.value.length - resolvedCount.value)

function addPicked() {
  errorMessage.value = ''
  const duplicates = resolvedCount.value - picked.value.length
  if (addToRule(picked.value)) {
    skipped.value += duplicates
    finish()
  }
}
</script>

<template>
  <!-- A click beside the dialog must not drop the open lines. -->
  <UModal
    v-model:open="openProxy"
    :title="t('formats.cardList.title', { status: statusLabel })"
    :description="isReview ? t('formats.cardList.reviewDescription') : t('formats.cardList.description')"
    :dismissible="!isReview"
    :ui="{ content: 'sm:max-w-3xl', description: 'pe-10' }"
  >
    <template #body>
      <form
        v-if="!isReview"
        class="space-y-4"
        @submit.prevent="match"
      >
        <UFormField :label="t('formats.cardList.label')">
          <UTextarea
            v-model="text"
            :rows="10"
            class="w-full"
            :disabled="isMatching"
            autofocus
            :placeholder="PLACEHOLDER"
          />
        </UFormField>

        <p
          v-if="errorMessage"
          role="alert"
          class="text-sm text-error"
        >
          {{ errorMessage }}
        </p>

        <div class="flex justify-end gap-2">
          <UButton
            type="button"
            color="neutral"
            variant="ghost"
            :label="t('common.cancel')"
            @click="() => { openProxy = false }"
          />
          <UButton
            type="submit"
            icon="i-lucide-list-plus"
            :loading="isMatching"
            :label="t('formats.cardList.submit')"
          />
        </div>
      </form>

      <form
        v-else
        class="space-y-4"
        @submit.prevent="addPicked"
      >
        <div
          role="status"
          class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm"
        >
          <span class="text-success">{{ count('formats.cardList.added', added) }}</span>
          <span
            v-if="skipped > 0"
            class="text-muted"
          >{{ count('formats.cardList.skipped', skipped) }}</span>
          <span class="text-warning">{{ count('formats.cardList.open', rows.length) }}</span>
        </div>

        <ul class="divide-y divide-default rounded-lg border border-default">
          <li
            v-for="row in rows"
            :key="row.id"
          >
            <DecksDeckImportRow
              :row="row"
              hide-quantity
              @update="patch => updateRow(row.id, patch)"
              @remove="skipRow(row.id)"
            />
          </li>
        </ul>

        <p
          v-if="withoutCardCount > 0"
          class="text-xs text-warning"
        >
          {{ count('formats.cardList.withoutCard', withoutCardCount) }}
        </p>

        <p
          v-if="errorMessage"
          role="alert"
          class="text-sm text-error"
        >
          {{ errorMessage }}
        </p>

        <div class="flex justify-end gap-2">
          <UButton
            type="button"
            color="neutral"
            variant="ghost"
            :label="t('formats.cardList.skipAll')"
            @click="finish"
          />
          <UButton
            type="submit"
            icon="i-lucide-list-plus"
            :disabled="resolvedCount === 0"
            :label="t('formats.cardList.addPicked')"
          />
        </div>
      </form>
    </template>
  </UModal>
</template>
