<script setup lang="ts">
import {
  DEFAULT_VALUE,
  MAX_ENTRY_QUANTITY,
  NO_COLLECTION_VALUE,
  entryRowStatus,
  needsRarity,
  pickPrinting,
  selectCandidate,
  selectedCandidate,
} from '~/utils/card-entry'
import type { EntryCandidate, EntryRow } from '~/utils/card-entry'
import type { CardDetailPreview } from '~/utils/card-detail'
import type { StackPrinting } from '~~/shared/printing'

interface PickedCatalogCard {
  id: number
  name: string
  nameDe: string | null
  type: string
  imageUrlSmall: string | null
  imageDe?: string | null
}

const props = defineProps<{
  row: EntryRow
  collections: Array<{ id: string, name: string }>
}>()

const emit = defineEmits<{
  update: [patch: Partial<EntryRow>]
  remove: []
}>()

const { t } = useI18n()
const { cardName, cardValue } = useCardText()

const isPickerOpen = ref(false)

const status = computed(() => entryRowStatus(props.row))
const selected = computed(() => selectedCandidate(props.row))

// The selected card's overlay (#114); it loads the card only once opened.
const isCardOpen = ref(false)
const selectedPreview = computed<CardDetailPreview | null>(() => selected.value
  ? {
      name: selected.value.name,
      nameDe: selected.value.nameDe,
      type: selected.value.type,
      frameType: selected.value.frameType,
      imageSmall: selected.value.imageSmall,
      imageDe: selected.value.imageDe,
      attribute: null,
      level: null,
      atk: null,
      def: null,
    }
  : null)

const statusMeta = computed(() => {
  switch (status.value) {
    case 'sicher':
      return { label: t('quickEntry.status.sicher'), color: 'success' as const }
    case 'unsicher':
      return { label: t('quickEntry.status.unsicher'), color: 'warning' as const }
    default:
      return { label: t('quickEntry.status.ohne_treffer'), color: 'error' as const }
  }
})

const candidateItems = computed(() => props.row.candidates.map(candidate => ({
  label: t('quickEntry.row.candidate', {
    name: cardName(candidate),
    matchedBy: t(`quickEntry.matchedBy.${candidate.matchedBy}`),
    score: Math.round(candidate.score * 100),
  }),
  value: String(candidate.cardId),
})))

const candidateValue = computed({
  get: () => props.row.selectedCardId === null ? undefined : String(props.row.selectedCardId),
  set: (value: string | undefined) => {
    emit('update', {
      ...selectCandidate(props.row.candidates.find(candidate => String(candidate.cardId) === value)),
      // The user just decided which card this line is.
      conflict: false,
    })
  },
})

// Set code and rarity of the copies (ADR 0034), both optional. The card's set
// codes load once the menu opens: a pasted list has up to 200 rows, and most
// of them never need it.
const setCodesWanted = ref(false)
const { setCodes: loadedSetCodes, loading: setCodesLoading } = useCardPrintings(
  () => setCodesWanted.value ? props.row.selectedCardId : null,
)
async function loadSetCodes() {
  // A failed load leaves the list empty: opening the menu tries again.
  if (setCodesWanted.value && !setCodesLoading.value && loadedSetCodes.value.length === 0) {
    setCodesWanted.value = false
    await nextTick()
  }
  setCodesWanted.value = true
}
// The row's own set code is always listed, also while (or if never) loaded.
const setCodes = computed(() => {
  const own = props.row.printing
  return own && !loadedSetCodes.value.some(entry => entry.setCode === own.setCode)
    ? [own, ...loadedSetCodes.value]
    : loadedSetCodes.value
})
const askRarity = computed(() => needsRarity(props.row))
const printingValue = computed({
  get: (): StackPrinting => ({ setCode: props.row.printing?.setCode ?? null, rarity: props.row.rarity }),
  set: (value: StackPrinting) => emit('update', pickPrinting(props.row, value, setCodes.value)),
})
// The row's printing, for the card overlay's image.
const overlayPrintings = computed(() => props.row.printing
  ? [{ setCode: props.row.printing.setCode, rarity: props.row.rarity, focused: true }]
  : [])

const quantityValue = computed({
  get: () => props.row.quantity,
  set: (value: number) => emit('update', {
    quantity: Math.min(MAX_ENTRY_QUANTITY, Math.max(1, Math.floor(Number(value) || 1))),
  }),
})

// The row's own collection; "Standard" inherits the default collection above
// the list (`row.collectionId === null`).
const collectionItems = computed(() => [
  { label: t('quickEntry.row.useDefault'), value: DEFAULT_VALUE },
  { label: t('inventory.noCollection'), value: NO_COLLECTION_VALUE },
  ...props.collections.map(collection => ({ label: collection.name, value: collection.id })),
])

const collectionOverride = computed({
  get: () => props.row.collectionId ?? DEFAULT_VALUE,
  set: (value: string) => emit('update', { collectionId: value === DEFAULT_VALUE ? null : value }),
})

function onPicked(card: PickedCatalogCard) {
  // A card the line already suggested keeps the line's set code.
  const known = props.row.candidates.find(entry => entry.cardId === card.id)
  const candidate: EntryCandidate = {
    cardId: card.id,
    name: card.name,
    nameDe: card.nameDe,
    type: card.type,
    frameType: null,
    imageSmall: card.imageUrlSmall ?? null,
    imageDe: card.imageDe ?? null,
    score: 1,
    matchedBy: 'exact',
    ...(known?.printing ? { printing: known.printing } : {}),
  }

  emit('update', {
    candidates: [candidate, ...props.row.candidates.filter(entry => entry.cardId !== candidate.cardId)],
    ...selectCandidate(candidate),
    conflict: false,
  })
  isPickerOpen.value = false
}
</script>

<template>
  <div
    class="space-y-3 p-4"
    :data-status="status"
  >
    <div class="flex items-start gap-3">
      <CardThumb
        :src="selected?.imageSmall"
        :src-de="selected?.imageDe"
        :alt="selected ? cardName(selected) : row.query"
        size="sm"
      />

      <div class="min-w-0 flex-1">
        <div class="flex flex-wrap items-center gap-2">
          <UBadge
            :color="statusMeta.color"
            variant="subtle"
            :label="statusMeta.label"
          />
          <span class="truncate font-mono text-xs text-muted">{{ row.raw }}</span>
          <UBadge
            v-if="row.setCode && !selected"
            color="neutral"
            variant="subtle"
            :label="row.setCode"
          />
        </div>
        <p class="mt-1 truncate text-sm font-medium text-highlighted">
          <button
            v-if="selected"
            type="button"
            aria-haspopup="dialog"
            class="block max-w-full truncate text-left transition-colors hover:text-primary"
            @click="() => { isCardOpen = true }"
          >
            {{ cardName(selected) }}
          </button>
          <template v-else>
            {{ t('quickEntry.status.ohne_treffer') }}
          </template>
        </p>
        <p
          v-if="selected"
          class="flex min-w-0 items-center gap-1.5 text-xs text-muted"
        >
          <CardFrameDot :type="selected.type" />
          <span class="truncate">{{ cardValue('type', selected.type) }}</span>
        </p>
        <p
          v-if="row.conflict"
          class="mt-1 text-xs text-warning"
        >
          {{ t('quickEntry.row.conflict') }}
        </p>
      </div>

      <LayoutRemoveButton
        :label="t('quickEntry.row.remove', { line: row.raw })"
        size="md"
        class="shrink-0"
        @click="emit('remove')"
      />
    </div>

    <!-- The stepper leads the second row: in the top row its tap targets
         would squeeze the card name on a phone. Its labels name the line. -->
    <div class="grid gap-3 sm:grid-cols-[auto_2fr_2fr_auto] sm:items-center">
      <CardQuantityStepper
        v-model="quantityValue"
        :min="1"
        :max="MAX_ENTRY_QUANTITY"
        size="xs"
        class="justify-self-start"
        :input-label="t('quickEntry.row.quantityFor', { line: row.raw })"
        :decrease-label="t('quickEntry.row.decreaseFor', { line: row.raw })"
        :increase-label="t('quickEntry.row.increaseFor', { line: row.raw })"
      />

      <USelect
        v-if="row.candidates.length > 0"
        v-model="candidateValue"
        :items="candidateItems"
        :placeholder="t('quickEntry.row.pickCandidate')"
        :aria-label="t('quickEntry.row.candidateFor', { line: row.raw })"
      />
      <p
        v-else
        class="self-center text-xs text-muted"
      >
        {{ t('quickEntry.row.noSuggestions') }}
      </p>

      <USelect
        v-model="collectionOverride"
        :items="collectionItems"
        :aria-label="t('quickEntry.row.collectionFor', { line: row.raw })"
      />

      <UButton
        icon="i-lucide-search"
        color="neutral"
        variant="outline"
        :label="t('quickEntry.row.catalog')"
        @click="() => { isPickerOpen = true }"
      />
    </div>

    <div
      v-if="selected"
      class="space-y-2"
      data-testid="entry-printing"
    >
      <InventoryPrintingSelect
        v-model="printingValue"
        :set-codes="setCodes"
        :loading="setCodesLoading"
        :ask-rarity="askRarity"
        :label="row.raw"
        @open-set-codes="loadSetCodes"
      />
      <p
        v-if="row.printing && askRarity"
        class="text-xs text-warning"
      >
        {{ t('quickEntry.row.severalRarities', { setCode: row.printing.setCode, count: row.printing.rarities.length }) }}
      </p>
    </div>

    <UModal
      v-model:open="isPickerOpen"
      :title="t('inventory.picker.title')"
    >
      <template #body>
        <InventoryCatalogCardPicker @select="onPicked" />
      </template>
    </UModal>

    <CardDetailModal
      v-model:open="isCardOpen"
      :card-id="selected?.cardId ?? null"
      :preview="selectedPreview"
      :owned-printings="overlayPrintings"
      variant="catalog"
    />
  </div>
</template>
