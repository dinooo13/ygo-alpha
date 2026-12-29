<script setup lang="ts">
import type { WishlistItemView, WishlistResponse } from '~~/shared/sharing'
import type { CardDetailPreview } from '~/utils/card-detail'

const PAGE_SIZE = 24

usePageTitle('wishlist.title')

const { t, n: formatNumber } = useI18n()
const count = useCount()
const toast = useToast()
const { cardName } = useCardText()

const searchInput = ref('')
const debouncedSearch = ref('')
const page = ref(1)

let debounceTimer: ReturnType<typeof setTimeout> | undefined
watch(searchInput, (value) => {
  clearTimeout(debounceTimer)
  debounceTimer = setTimeout(() => {
    debouncedSearch.value = value.trim()
    page.value = 1
  }, 300)
})

const query = computed(() => ({
  q: debouncedSearch.value || undefined,
  page: page.value,
  pageSize: PAGE_SIZE,
}))

const { data, pending, refresh } = await useFetch<WishlistResponse>('/api/wishlist', {
  query,
  headers: import.meta.server ? useRequestHeaders(['cookie']) : undefined,
  default: () => ({ items: [], total: 0, page: 1, pageSize: PAGE_SIZE }),
  watch: [query],
})

const { data: ownProfile } = await useOwnProfile()
const { data: collectionsData, refresh: refreshCollections } = await useCollections()

const items = computed(() => data.value?.items ?? [])
const total = computed(() => data.value?.total ?? 0)
const totalPages = computed(() => Math.max(1, Math.ceil(total.value / PAGE_SIZE)))

// The rows save on their own; the header shows one status for all of them (#199).
const { pending: savesPending, failed: saveFailed, track: trackSave, settled: savesSettled } = useSaveActivity()

// A refresh after a removal or "Zum Inventar" keeps the list mounted: the skeleton would unmount
// the other rows and drop the answers to their queued writes (#199). Answers
// that arrive while it runs are kept, and laid over its possibly older list.
const quietRefreshes = ref(0)
const refreshingQuietly = computed(() => quietRefreshes.value > 0)
const updatedDuringRefresh = new Map<string, WishlistItemView>()

// "Cardmarket-Wants kopieren" (#241): gone on an empty wishlist, disabled
// when a search finds nothing. It copies what the list shows, so it follows
// the applied search, not the typed one.
const isLoadingList = computed(() => pending.value && !refreshingQuietly.value)
const canCopyWants = computed(() => total.value > 0 || isLoadingList.value)
const showCopyWants = computed(() => canCopyWants.value || debouncedSearch.value !== '')

function applyUpdates(updates: Iterable<WishlistItemView>) {
  if (!data.value) {
    return
  }
  const byId = new Map([...updates].map(updated => [updated.id, updated]))
  data.value = {
    ...data.value,
    items: data.value.items.map(item => byId.get(item.id) ?? item),
  }
}

async function refreshQuietly() {
  quietRefreshes.value += 1
  try {
    await refresh()
  }
  finally {
    quietRefreshes.value -= 1
    applyUpdates(updatedDuringRefresh.values())
    if (quietRefreshes.value === 0) {
      updatedDuringRefresh.clear()
    }
  }
}

function onUpdated(updated: WishlistItemView) {
  if (refreshingQuietly.value) {
    updatedDuringRefresh.set(updated.id, updated)
  }
  applyUpdates([updated])
}

async function onRemoved(id: string) {
  if (!data.value) {
    return
  }
  data.value = {
    ...data.value,
    items: data.value.items.filter(item => item.id !== id),
    total: Math.max(0, data.value.total - 1),
  }
  // The removed row may have been the last one on the page — reconcile with
  // the server rather than leaving a stale empty page.
  if (data.value.items.length === 0 && page.value > 1) {
    page.value -= 1
  }
  else {
    await refreshQuietly()
  }
}

// The card overlay (#114), opened from a row.
const overlayCard = ref<{ id: number, preview: CardDetailPreview } | null>(null)
const isOverlayOpen = ref(false)

function openCardOverlay(item: WishlistItemView) {
  overlayCard.value = {
    id: item.catalogCardId,
    preview: {
      name: item.name,
      nameDe: item.nameDe,
      type: item.type,
      imageSmall: item.imageSmall,
      imageDe: item.imageDe,
      attribute: null,
      level: null,
      atk: null,
      def: null,
    },
  }
  isOverlayOpen.value = true
}

// "Zum Inventar" (#196): the bought copies go into the inventory, starting
// at the wished quantity, and come off the wish unless the box is unticked:
// a wish that is met leaves the list, a bigger one keeps the rest.
const addingItem = ref<WishlistItemView | null>(null)
// The row's shown quantity: a stepper write still queued counts (the
// item here only changes once it lands).
const addingWished = ref(1)
const isAddToInventoryOpen = ref(false)
const addingCard = computed(() => {
  const item = addingItem.value
  return item ? { id: item.catalogCardId, name: item.name, nameDe: item.nameDe, type: item.type } : null
})

function openAddToInventory(item: WishlistItemView, wished: number) {
  addingItem.value = item
  addingWished.value = wished
  isAddToInventoryOpen.value = true
}

async function settleWish(item: WishlistItemView, wished: number, added: number): Promise<number> {
  const left = Math.max(0, wished - added)
  if (left === 0) {
    await $fetch(`/api/wishlist/${item.id}`, { method: 'DELETE' })
  }
  else {
    await $fetch(`/api/wishlist/${item.id}`, { method: 'PATCH', body: { quantity: left } })
  }
  // A row answer recorded during a quiet refresh is older than this write.
  updatedDuringRefresh.delete(item.id)
  return left
}

async function onAddedToInventory(result: { quantity: number, settleWish: boolean }) {
  // Taken now: the dialog may open for another card while this one waits.
  const item = addingItem.value
  const wished = addingWished.value
  if (!item) {
    return
  }
  // The collections' copy counts, shared with the other pages.
  void refreshCollections()
  const title = t('wishlist.toast.addedToInventory', { name: cardName(item), count: formatNumber(result.quantity, 'integer') }, result.quantity)
  let description: string | undefined
  if (result.settleWish) {
    // A row's stepper write still out would answer after the settlement and
    // put the older quantity back on screen; let it land first.
    await savesSettled()
    try {
      const left = await settleWish(item, wished, result.quantity)
      description = left === 0 ? t('wishlist.toast.wishDone') : count('wishlist.toast.wishLeft', left)
    }
    catch {
      // The copies are in; only the wish is stale. Say so, keep the wish.
      toast.add({ title, description: t('wishlist.errors.settleFailed'), color: 'warning' })
      await refreshQuietly()
      return
    }
  }
  toast.add({ title, description, color: 'success' })
  // Owned counts changed; a removed wish may have emptied the last page.
  await refreshQuietly()
  if (data.value && data.value.items.length === 0 && page.value > 1) {
    page.value -= 1
  }
}

function previousPage() {
  page.value = Math.max(1, page.value - 1)
}
function nextPage() {
  page.value = Math.min(totalPages.value, page.value + 1)
}
</script>

<template>
  <div class="space-y-6">
    <LayoutPageHeader :title="t('wishlist.title')">
      <template #description>
        <span class="flex items-center gap-3">
          <!-- Announced: a removal shows no toast, and the save status is
               silent for screen readers. -->
          <span aria-live="polite">{{ count('wishlist.cardCount', total) }}</span>
          <LayoutSaveStatus
            :pending="savesPending"
            :error="Boolean(saveFailed)"
          />
        </span>
      </template>
      <template #actions>
        <SharingVisibilityBadge :visibility="ownProfile?.wishlistVisibility ?? null" />
        <NuxtLink
          to="/profile#wishlist"
          class="text-sm font-medium text-primary hover:underline"
        >
          {{ t('wishlist.changeVisibility') }}
        </NuxtLink>
        <WishlistCopyWantsButton
          v-if="showCopyWants"
          :q="debouncedSearch"
          :settled="savesSettled"
          :disabled="!canCopyWants"
        />
      </template>
    </LayoutPageHeader>

    <UInput
      v-model="searchInput"
      icon="i-lucide-search"
      :placeholder="t('wishlist.search.placeholder')"
      :aria-label="t('wishlist.search.label')"
      class="w-full max-w-xl"
    />

    <div
      v-if="isLoadingList"
      class="space-y-2"
    >
      <USkeleton
        v-for="n in 3"
        :key="n"
        class="h-20 w-full"
      />
    </div>

    <LayoutEmptyState
      v-else-if="items.length === 0"
      icon="i-lucide-heart"
      :title="t('wishlist.empty.title')"
      :description="t('wishlist.empty.description')"
    >
      <template #actions>
        <UButton
          icon="i-lucide-book-open"
          :label="t('wishlist.empty.cta')"
          to="/catalog"
        />
      </template>
    </LayoutEmptyState>

    <ul
      v-else
      class="panel divide-y divide-default overflow-hidden"
    >
      <WishlistRow
        v-for="item in items"
        :key="item.id"
        :item="item"
        :track="trackSave"
        @updated="onUpdated"
        @removed="onRemoved"
        @open="openCardOverlay(item)"
        @add-to-inventory="wished => openAddToInventory(item, wished)"
      />
    </ul>

    <InventoryAddToInventoryModal
      v-model:open="isAddToInventoryOpen"
      :card="addingCard"
      :collections="collectionsData?.items ?? []"
      :preset-quantity="addingWished"
      :wished-quantity="addingItem ? addingWished : 0"
      @saved="onAddedToInventory"
    />

    <CardDetailModal
      v-model:open="isOverlayOpen"
      :card-id="overlayCard?.id ?? null"
      :preview="overlayCard?.preview ?? null"
      variant="catalog"
    />

    <div
      v-if="total > PAGE_SIZE"
      class="flex items-center justify-center gap-2"
    >
      <UButton
        icon="i-lucide-chevron-left"
        color="neutral"
        variant="outline"
        :disabled="page <= 1"
        :aria-label="t('common.pagination.previous')"
        @click="previousPage"
      />
      <span class="min-w-28 text-center text-sm text-toned">
        {{ t('common.pagination.pageOf', { page, total: totalPages }) }}
      </span>
      <UButton
        icon="i-lucide-chevron-right"
        color="neutral"
        variant="outline"
        :disabled="page >= totalPages"
        :aria-label="t('common.pagination.next')"
        @click="nextPage"
      />
    </div>
  </div>
</template>
