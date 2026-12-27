<script setup lang="ts">
/**
 * The deck editor's section of the card overlay (`CardDetailModal`
 * `#context`, owner feedback in #148).
 *
 * - One row per section the card may be in (`allowedSectionsForCard`: Main
 *   and Side, or Extra and Side for Extra Deck monsters), each with the
 *   shared `CardQuantityStepper`. Going to 0 removes the card from that
 *   section without asking, as the row stepper does; the line stays, so the
 *   card can be added back from here.
 * - The page does the writes through its `setQuantity` (absolute
 *   quantities), so the list and the overlay show the same deck. The page
 *   queues the writes (`useQueuedWrites`): the steppers show the wanted
 *   value at once and stay enabled, so keyboard focus stays on − / +.
 * - The heading repeats the page's save status (#199): the overlay covers
 *   the deck header that shows it.
 * - The owned line (#184, ADR 0036): in a physical deck it adds the free
 *   copies (owned, not held by another physical deck) once the card is in the
 *   deck, amber when they don't cover it; a virtual deck shows no counts.
 */
import { allowedSectionsForCard, DECK_SECTIONS, MAX_DECK_CARD_QUANTITY } from '~~/shared/deck-sections'
import type { DeckSection, DeckSectionCard } from '~~/shared/deck-sections'
import { cardAvailability } from '~~/shared/deck-availability'

const props = withDefaults(defineProps<{
  /** `type`/`frameType` decide the sections. */
  card: DeckSectionCard
  quantities: Record<DeckSection, number>
  owned: number
  /** Physical (default) or virtual deck (#184). */
  physical?: boolean
  /** Copies the user's other physical decks hold; `null` while the card isn't in the deck. */
  heldElsewhere?: number | null
  /** Kept for callers that need it; the deck editor queues its writes instead. */
  disabled?: boolean
  /** The page's queued writes, for the save status. */
  pending?: number
  /** The page's last write error; the page's own error line is hidden behind the overlay. */
  error?: string
}>(), {
  physical: true,
  heldElsewhere: null,
  disabled: false,
  pending: 0,
  error: undefined,
})

const emit = defineEmits<{ set: [section: DeckSection, quantity: number] }>()

const { t, n } = useI18n()

const sections = computed(() => allowedSectionsForCard(props.card))
// Every section, not just the allowed ones: the server makes other rows
// impossible, but the sum of everything is the honest total.
const inDeck = computed(() => DECK_SECTIONS.reduce((sum, section) => sum + props.quantities[section], 0))

const availability = computed(() => cardAvailability(inDeck.value, props.owned, props.heldElsewhere ?? 0))
const ownedClass = computed(() => {
  if (availability.value.state === 'not_owned') {
    return 'font-semibold text-error'
  }
  return availability.value.state === 'in_other_decks' ? 'font-semibold text-warning' : 'text-muted'
})
const ownedLine = computed(() => {
  const params = { owned: n(props.owned, 'integer'), inDeck: n(inDeck.value, 'integer') }
  return props.heldElsewhere === null
    ? t('decks.editor.addPanel.ownedInDeck', params)
    : t('decks.editor.overlay.ownedFreeInDeck', { ...params, free: n(availability.value.free, 'integer') })
})

function sectionName(section: DeckSection): string {
  return t(`decks.section.${section}`)
}
</script>

<template>
  <section class="space-y-3">
    <!-- The owned line has its own row on phones: beside it, the save status
         would wrap it and move the steppers. -->
    <div class="flex flex-col gap-x-3 gap-y-0.5 sm:flex-row sm:items-baseline sm:justify-between">
      <div class="flex shrink-0 items-center gap-3">
        <h3 class="text-sm font-semibold text-highlighted">
          {{ t('decks.editor.overlay.title') }}
        </h3>
        <LayoutSaveStatus
          :pending="pending"
          :error="Boolean(error)"
        />
      </div>
      <p
        v-if="physical"
        class="text-xs tabular-nums"
        :class="ownedClass"
        data-testid="overlay-owned"
      >
        {{ ownedLine }}
      </p>
    </div>

    <p
      v-if="error"
      role="alert"
      class="text-sm text-error"
    >
      {{ error }}
    </p>

    <ul class="space-y-2">
      <li
        v-for="section in sections"
        :key="section"
        class="flex items-center justify-between gap-3 rounded-lg border border-default bg-elevated/40 p-3"
        :data-section="section"
      >
        <span class="text-sm font-medium text-highlighted">{{ sectionName(section) }}</span>
        <CardQuantityStepper
          :model-value="quantities[section]"
          :min="0"
          :max="MAX_DECK_CARD_QUANTITY"
          size="sm"
          :disabled="disabled"
          :input-label="t('decks.editor.overlay.quantity', { section: sectionName(section) })"
          :decrease-label="t('decks.editor.overlay.decrease', { section: sectionName(section) })"
          :increase-label="t('decks.editor.overlay.increase', { section: sectionName(section) })"
          @update:model-value="(value: number) => emit('set', section, value)"
        />
      </li>
    </ul>
  </section>
</template>
