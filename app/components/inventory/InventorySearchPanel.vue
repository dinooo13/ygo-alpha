<script setup lang="ts">
import type { CardKind } from '~~/shared/card-kind'
import type { CardFacetOptions } from '~/components/card/CardFacetFilters.vue'
import { INVENTORY_GALLERY_SORTS, INVENTORY_LIST_SORTS, inventoryGallerySort, inventoryListSort } from '~~/shared/inventory'
import type { InventoryListSort, InventoryView } from '~~/shared/inventory'
import { UNKNOWN_PRINTING_FILTER } from '~~/shared/printing'

export interface InventorySearchFilters {
  kind: CardKind[]
  type: string[]
  attribute: string[]
  race: string[]
  level: number[]
  /** Set ids and/or `UNKNOWN_PRINTING_FILTER` ("Printing unbekannt", ADR 0034). */
  set: string[]
  /** Unset = the view's default ("recently changed" in "Liste", the name in "Galerie"). */
  sort?: InventoryListSort
}

/** The card facets plus the sets of the owned printings (`GET /api/inventory/search/facets`). */
export interface InventorySearchFacetOptions extends CardFacetOptions {
  sets?: Array<{ id: string, name: string }>
  hasUnknownPrinting?: boolean
}

const props = defineProps<{
  facets: InventorySearchFacetOptions
  /** Decides the sorts on offer: only "Liste" has "recently changed". */
  view: InventoryView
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
  'quantity': 'inventory.search.sort.quantity',
  'newest': 'inventory.search.sort.newest',
}
const sortItems = computed(() => (props.view === 'list' ? INVENTORY_LIST_SORTS : INVENTORY_GALLERY_SORTS)
  .map(value => ({ label: t(sortLabels[value]), value })))

const viewSort = (value?: InventoryListSort) => props.view === 'list' ? inventoryListSort(value) : inventoryGallerySort(value)
const sort = computed<InventoryListSort>({
  get: () => viewSort(filters.value.sort),
  // The view's default is stored as unset, so the other view gets its own.
  set: (value) => {
    filters.value.sort = value === viewSort() ? undefined : value
  },
})

function resetFilters() {
  // Mutate the shared filters object in place (rather than reassigning
  // `filters.value`) so fields owned by the parent (q, inText, page) that
  // this panel doesn't render controls for are left untouched. The
  // collection is the page's scope (URL), not a filter — Reset keeps it.
  filters.value.kind = []
  filters.value.type = []
  filters.value.attribute = []
  filters.value.race = []
  filters.value.level = []
  filters.value.set = []
  filters.value.sort = undefined
}
</script>

<template>
  <div class="space-y-3">
    <div class="flex flex-wrap items-center gap-2">
      <CardFacetFilters
        v-model:kind="filters.kind"
        v-model:type="filters.type"
        v-model:attribute="filters.attribute"
        v-model:race="filters.race"
        v-model:level="filters.level"
        :facets="facets"
        menu-class="w-36"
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
      <UButton
        icon="i-lucide-rotate-ccw"
        color="neutral"
        variant="ghost"
        :label="t('inventory.search.reset')"
        @click="resetFilters"
      />
    </div>

    <div class="flex justify-end">
      <UFormField
        :label="t('inventory.search.sortLabel')"
        class="flex items-center gap-2"
      >
        <USelect
          v-model="sort"
          :items="sortItems"
          :aria-label="t('inventory.search.sortLabel')"
          class="w-40"
        />
      </UFormField>
    </div>
  </div>
</template>
