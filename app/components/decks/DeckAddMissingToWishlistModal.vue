<script setup lang="ts">
import type { WishlistMissingResult } from '~~/shared/sharing'
import type { MissingCard } from '~/utils/deck-shortfall'
import { wishedCopies, wishlistQuantity } from '~/utils/deck-shortfall'

/**
 * "Fehlende Karten auf die Wunschliste" (#178, #241): lists every card the
 * deck is short of (Main + Extra + Side) with the missing count, and wishes
 * for them. A new entry gets the note "Benötigt für <Deck>"; a card already
 * wished keeps its note, and its quantity only goes up to the missing count.
 * The server decides that in one transaction, so what this page knows of the
 * wishlist may be stale: it only previews the change.
 */
const props = defineProps<{
  open: boolean
  /** From `missingCards` (`~/utils/deck-shortfall`), with the wishlist state. */
  cards: MissingCard[]
  /** Copies already wished, per catalog card. */
  wishedQuantities: Record<number, number>
  deckName: string
  /** A public wishlist shows its notes, so the deck's name, to everyone. */
  isWishlistPublic?: boolean
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  /** After every confirm, also after a failure or with nothing added: reload the wishlist state. */
  added: [catalogCardIds: number[]]
}>()

const { t, n } = useI18n()
const { cardName } = useCardText()
const apiError = useApiError()
const toast = useToast()
const count = useCount()

const openProxy = computed({
  get: () => props.open,
  set: value => emit('update:open', value),
})

const isSaving = ref(false)
const errorMessage = ref('')

watch(() => props.open, (open) => {
  if (open) {
    errorMessage.value = ''
  }
})

const rows = computed(() => props.cards.map(card => ({
  ...card,
  ...wishedCopies(card, props.wishedQuantities[card.catalogCardId]),
})))
const copiesToAdd = computed(() => rows.value.reduce((sum, row) => sum + row.toAdd, 0))
const hasNew = computed(() => rows.value.some(row => !row.wishlisted))
const hasWishlisted = computed(() => rows.value.some(row => row.wishlisted))
const note = computed(() => t('decks.editor.missingToWishlist.note', { name: props.deckName }))

async function confirm() {
  const cards = rows.value
    .filter(row => row.toAdd > 0)
    .map(row => ({ catalogCardId: row.catalogCardId, quantity: wishlistQuantity(row.missing) }))
  if (cards.length === 0 || isSaving.value) {
    return
  }

  isSaving.value = true
  errorMessage.value = ''
  let changed: number[] = []
  try {
    const result = await $fetch<WishlistMissingResult>('/api/wishlist/missing', {
      method: 'POST',
      body: { cards, note: note.value },
    })
    changed = [...result.added, ...result.raised]
    const actions = [{
      label: t('decks.editor.missingToWishlist.openWishlist'),
      color: 'neutral' as const,
      variant: 'outline' as const,
      onClick: () => navigateTo('/wishlist'),
    }]
    toast.add(result.copies > 0
      ? { title: count('decks.editor.missingToWishlist.success', result.copies), icon: 'i-lucide-check', color: 'success', actions }
      // All of them were wished elsewhere since the page loaded.
      : { title: t('decks.editor.missingToWishlist.allWished'), icon: 'i-lucide-heart', actions })
    openProxy.value = false
  }
  catch (error) {
    errorMessage.value = apiError(error, 'decks.editor.missingToWishlist.failed')
  }
  finally {
    isSaving.value = false
    // Also when nothing was added: the page's state may have been stale.
    emit('added', changed)
  }
}
</script>

<template>
  <UModal
    v-model:open="openProxy"
    :title="t('decks.editor.missingToWishlist.title')"
    :description="t('decks.editor.missingToWishlist.description')"
  >
    <template #body>
      <div class="space-y-4">
        <p
          v-if="cards.length === 0"
          class="text-sm text-muted"
        >
          {{ t('decks.editor.missingToWishlist.nothingMissing') }}
        </p>

        <ul
          v-else
          class="max-h-72 divide-y divide-default overflow-y-auto rounded-md border border-default text-sm"
          :aria-label="t('decks.editor.missingToWishlist.listLabel')"
          data-testid="missing-cards"
        >
          <li
            v-for="card in rows"
            :key="card.catalogCardId"
            class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-3 py-1.5"
            :data-wishlisted="card.wishlisted ? '' : undefined"
          >
            <!-- min-w-40: on a phone the badge wraps below the name instead of cutting it off. -->
            <span class="min-w-40 flex-1 truncate text-highlighted">{{ cardName(card) }}</span>
            <span class="flex shrink-0 items-center gap-2 text-xs">
              <UBadge
                v-if="card.wishlisted"
                size="sm"
                variant="subtle"
                color="neutral"
                icon="i-lucide-heart"
                :label="card.toAdd > 0
                  ? t('decks.editor.missingToWishlist.raise', { from: n(card.from, 'integer'), to: n(card.to, 'integer') })
                  : t('decks.editor.missingToWishlist.alreadyWished')"
              />
              <span
                class="font-semibold tabular-nums"
                :class="card.toAdd > 0 ? 'text-warning' : 'text-muted'"
              >
                {{ count('decks.editor.missingToWishlist.missingCount', card.missing) }}
              </span>
            </span>
          </li>
        </ul>

        <p
          v-if="cards.length > 0 && copiesToAdd === 0"
          class="text-sm text-muted"
          role="status"
        >
          {{ t('decks.editor.missingToWishlist.allWished') }}
        </p>
        <template v-else>
          <p
            v-if="hasNew"
            class="text-xs break-words text-muted"
            data-testid="missing-note"
          >
            {{ t(isWishlistPublic ? 'decks.editor.missingToWishlist.noteHintPublic' : 'decks.editor.missingToWishlist.noteHint', { note }) }}
          </p>
          <p
            v-if="hasWishlisted"
            class="text-xs text-muted"
          >
            {{ t('decks.editor.missingToWishlist.existingHint') }}
          </p>
        </template>

        <p
          v-if="errorMessage"
          role="alert"
          class="text-sm text-error"
        >
          {{ errorMessage }}
        </p>

        <div class="flex flex-wrap justify-end gap-2">
          <UButton
            type="button"
            color="neutral"
            variant="ghost"
            :label="copiesToAdd > 0 ? t('common.cancel') : t('common.close')"
            @click="() => { openProxy = false }"
          />
          <UButton
            v-if="copiesToAdd > 0"
            icon="i-lucide-heart"
            :loading="isSaving"
            :label="count('decks.editor.missingToWishlist.confirm', copiesToAdd)"
            @click="confirm"
          />
        </div>
      </div>
    </template>
  </UModal>
</template>
