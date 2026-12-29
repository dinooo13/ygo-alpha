<script setup lang="ts">
import type { CardKind } from '~~/shared/card-kind'
import type { CardFacetOptions } from '~/components/card/CardFacetFilters.vue'
import { parseEuros } from '~~/shared/card-price'
import { INVENTORY_COPIES_FILTERS, INVENTORY_GALLERY_SORTS, INVENTORY_LIST_SORTS, inventoryGallerySort, inventoryListSort, offeredSorts, PLAYSET } from '~~/shared/inventory'
import type { InventoryCopiesFilter, InventoryListSort, InventoryView } from '~~/shared/inventory'
import { isSpellTrapProperty } from '~~/shared/card-property'
import { UNKNOWN_PRINTING_FILTER } from '~~/shared/printing'

export interface InventorySearchFilters {
  kind: CardKind[]
  type: string[]
  attribute: string[]
  race: string[]
  level: number[]
  /** Set ids and/or `UNKNOWN_PRINTING_FILTER` ("Printing unbekannt", ADR 0034). */
  set: string[]
  /** Rarity keys and/or `UNKNOWN_PRINTING_FILTER`. */
  rarity: string[]
  /** By all copies of the card; unset = any number. */
  copies?: InventoryCopiesFilter
  /** Only copies with a note. */
  notes: boolean
  /** Only copies without a price; the range below then doesn't count. */
  noPrice: boolean
  /** Euros as typed; '' = no limit. */
  priceMin: string
  priceMax: string
  /** Unset = the view's default ("recently changed" in "Liste", the name in "Galerie"). */
  sort?: InventoryListSort
}

/** The card facets plus the sets of the owned printings (`GET /api/inventory/search/facets`). */
export interface InventorySearchFacetOptions extends CardFacetOptions {
  sets?: Array<{ id: string, name: string }>
  hasUnknownPrinting?: boolean
  rarities?: string[]
  hasUnknownRarity?: boolean
}

const props = defineProps<{
  facets: InventorySearchFacetOptions
  /** Decides the sorts on offer: only "Liste" has "recently changed". */
  view: InventoryView
  /** Prices are shown (ADR 0043): without them nothing sorts or filters by price. */
  prices: boolean
}>()

const { t } = useI18n()

const filters = defineModel<InventorySearchFilters>('filters', { required: true })

// "Set / Printing": the sets of the set codes the user owns, and the copies
// without a set code. Set names come from YGOPRODeck, English only. Hidden
// until some copy has a printing: "unknown" alone filters nothing useful.
const setItems = computed(() => [
  ...(props.facets.hasUnknownPrinting ? [{ label: t('inventory.printing.unknown'), value: UNKNOWN_PRINTING_FILTER }] : []),
  ...(props.facets.sets ?? []).map(set => ({ label: set.name, value: set.id })),
])

const sortLabels: Record<InventoryListSort, string> = {
  'recent': 'inventory.search.sort.recent',
  'name': 'inventory.search.sort.nameAsc',
  '-name': 'inventory.search.sort.nameDesc',
  '-price': 'inventory.search.sort.priceDesc',
  'price': 'inventory.search.sort.priceAsc',
  '-value': 'inventory.search.sort.valueDesc',
  'value': 'inventory.search.sort.valueAsc',
  'quantity': 'inventory.search.sort.quantityDesc',
  'quantity-asc': 'inventory.search.sort.quantityAsc',
  'set-code': 'inventory.search.sort.setCode',
  'newest': 'inventory.search.sort.newest',
}
const sortItems = computed(() => offeredSorts<InventoryListSort>(props.view === 'list' ? INVENTORY_LIST_SORTS : INVENTORY_GALLERY_SORTS, props.prices)
  .map(value => ({ label: t(sortLabels[value]), value })))

const viewSort = (value?: InventoryListSort) => props.view === 'list' ? inventoryListSort(value, props.prices) : inventoryGallerySort(value, props.prices)
const sort = computed<InventoryListSort>({
  get: () => viewSort(filters.value.sort),
  // The view's default is stored as unset, so the other view gets its own.
  set: (value) => {
    filters.value.sort = value === viewSort() ? undefined : value
  },
})

// reka-ui reserves the empty value for "no selection".
const ANY_COPIES = 'any'
const copiesItems = computed(() => [
  { label: t('inventory.search.copies.any'), value: ANY_COPIES },
  ...INVENTORY_COPIES_FILTERS.map(value => ({ label: t(`inventory.search.copies.${value}`, { count: PLAYSET }), value })),
])
const copies = computed({
  get: () => filters.value.copies ?? ANY_COPIES,
  set: (value: string) => {
    filters.value.copies = INVENTORY_COPIES_FILTERS.find(filter => filter === value)
  },
})

const isBadPrice = (text: string) => !filters.value.noPrice && text.trim() !== '' && parseEuros(text) === null
const hasBadPrice = computed(() => isBadPrice(filters.value.priceMin) || isBadPrice(filters.value.priceMax))
const priceHintId = useId()
const hasPriceFilter = computed(() => props.prices
  && (filters.value.noPrice || [filters.value.priceMin, filters.value.priceMax].some(text => parseEuros(text) !== null)))

// The badge on "Mehr Filter": the filters set in there, the price as one.
const activeCount = computed(() => [
  filters.value.rarity.length > 0,
  filters.value.race.some(isSpellTrapProperty),
  filters.value.copies,
  hasPriceFilter.value,
  filters.value.notes,
].filter(Boolean).length)

function resetFilters() {
  // Mutate the shared filters object in place (rather than reassigning
  // `filters.value`) so fields owned by the parent (q, inText, inNotes, page) that
  // this panel doesn't render controls for are left untouched. The
  // collection is the page's scope (URL), not a filter — Reset keeps it.
  filters.value.kind = []
  filters.value.type = []
  filters.value.attribute = []
  filters.value.race = []
  filters.value.level = []
  filters.value.set = []
  filters.value.rarity = []
  filters.value.copies = undefined
  filters.value.notes = false
  filters.value.noPrice = false
  filters.value.priceMin = ''
  filters.value.priceMax = ''
  filters.value.sort = undefined
}
</script>

<template>
  <div class="flex flex-wrap items-center gap-2">
    <CardFacetFilters
      v-model:kind="filters.kind"
      v-model:type="filters.type"
      v-model:attribute="filters.attribute"
      v-model:race="filters.race"
      v-model:level="filters.level"
      :facets="facets"
      menu-class="w-36"
      monster-races
    />
    <USelectMenu
      v-if="(facets.sets?.length ?? 0) > 0 || filters.set.length > 0"
      v-model="filters.set"
      multiple
      value-key="value"
      :items="setItems"
      :placeholder="t('inventory.search.set')"
      :aria-label="t('inventory.search.set')"
      class="w-48"
    />
    <CardMoreFilters :active="activeCount">
      <CardRarityFilter
        v-model="filters.rarity"
        :rarities="facets.rarities ?? []"
        :unknown="facets.hasUnknownRarity"
      />
      <CardPropertyFilter
        v-model:race="filters.race"
        :races="facets.races"
      />
      <UFormField
        :label="t('inventory.search.copies.label')"
        :help="t('inventory.search.copies.help')"
      >
        <USelect
          v-model="copies"
          :items="copiesItems"
          :aria-label="t('inventory.search.copies.label')"
          class="w-full"
        />
      </UFormField>
      <fieldset
        v-if="prices"
        class="space-y-2"
      >
        <legend class="mb-1 text-sm font-medium text-default">
          {{ t('inventory.price.perCard') }}
        </legend>
        <div class="flex items-center gap-2">
          <UInput
            v-for="field in (['priceMin', 'priceMax'] as const)"
            :key="field"
            v-model="filters[field]"
            inputmode="decimal"
            :disabled="filters.noPrice"
            :placeholder="t(`inventory.search.${field}`)"
            :aria-label="t(`inventory.search.${field}Label`)"
            :color="isBadPrice(filters[field]) ? 'error' : undefined"
            :highlight="isBadPrice(filters[field])"
            :aria-invalid="isBadPrice(filters[field]) || undefined"
            :aria-describedby="isBadPrice(filters[field]) ? priceHintId : undefined"
            trailing-icon="i-lucide-euro"
            class="min-w-0 flex-1"
          />
        </div>
        <p
          v-if="hasBadPrice"
          :id="priceHintId"
          class="text-sm text-error"
        >
          {{ t('inventory.search.priceHint') }}
        </p>
        <UCheckbox
          v-model="filters.noPrice"
          :label="t('inventory.search.noPrice')"
        />
      </fieldset>
      <UCheckbox
        v-model="filters.notes"
        :label="t('inventory.search.notes')"
      />
    </CardMoreFilters>
    <UButton
      icon="i-lucide-rotate-ccw"
      color="neutral"
      variant="ghost"
      :label="t('inventory.search.reset')"
      @click="resetFilters"
    />
    <UFormField
      :label="t('inventory.search.sortLabel')"
      class="ms-auto flex items-center gap-2"
    >
      <USelect
        v-model="sort"
        :items="sortItems"
        :aria-label="t('inventory.search.sortLabel')"
        class="w-60"
      />
    </UFormField>
  </div>
</template>
