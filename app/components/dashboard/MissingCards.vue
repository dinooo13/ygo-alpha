<script setup lang="ts">
/**
 * The cards the physical decks lack, to buy or trade for (#240). The number is
 * the shortage over all decks (`shared/dashboard.ts`), and what "+" puts on the
 * wishlist.
 */
import type { DashboardResponse } from '~~/shared/dashboard'
import { wishlistQuantity } from '~/utils/deck-shortfall'

const props = defineProps<{
  missing: DashboardResponse['missing']
  /** Whether any physical deck has cards in it; else nothing can be missing. */
  hasPhysicalDecks: boolean
  /** Prices are off: no column for them. */
  hidePrices: boolean
}>()

const { t, n } = useI18n()
const count = useCount()
const { cardName } = useCardText()
const wishlist = useWishlistToggle(computed(() => props.missing.items.filter(item => item.wishlisted).map(item => item.catalogCardId)))

const more = computed(() => props.missing.cards - props.missing.items.length)

function decksText(decks: string[]): string {
  return decks.length === 1 ? decks[0]! : t('dashboard.missing.decks', { name: decks[0]!, more: n(decks.length - 1, 'integer') })
}
</script>

<template>
  <DashboardWidgetPanel
    :title="t('dashboard.missing.title')"
    :link="{ label: t('dashboard.missing.link'), to: '/wishlist' }"
  >
    <template v-if="missing.items.length > 0">
      <p class="text-xs text-muted">
        {{ count('dashboard.missing.total', missing.copies) }}
      </p>
      <ul class="divide-y divide-default">
        <DashboardCardRow
          v-for="item in missing.items"
          :key="item.catalogCardId"
          :card="item"
          :to="`/catalog?card=${item.catalogCardId}`"
          :price="hidePrices ? undefined : item.price"
          data-testid="dashboard-missing-card"
        >
          <span class="font-semibold text-default tabular-nums">{{ t('dashboard.missing.copies', { count: n(item.missing, 'integer') }) }}</span>
          <span aria-hidden="true"> · </span>
          <span :title="item.decks.join(', ')">{{ decksText(item.decks) }}</span>
          <span
            v-if="wishlist.errorFor(item.catalogCardId)"
            role="alert"
            class="block truncate text-error"
          >{{ wishlist.errorFor(item.catalogCardId) }}</span>
          <template #action>
            <UTooltip :text="wishlist.isWishlisted(item.catalogCardId) ? t('wishlist.button.remove') : t('wishlist.button.add')">
              <UButton
                :icon="wishlist.isWishlisted(item.catalogCardId) ? 'i-lucide-heart-off' : 'i-lucide-heart'"
                color="neutral"
                variant="outline"
                size="xs"
                class="tap-target relative z-10"
                :loading="wishlist.isSaving(item.catalogCardId)"
                :aria-label="wishlist.isWishlisted(item.catalogCardId)
                  ? t('dashboard.missing.unwish', { name: cardName(item) })
                  : t('dashboard.missing.wish', { name: cardName(item), count: n(wishlistQuantity(item.missing), 'integer') })"
                @click="wishlist.toggle(item.catalogCardId, wishlistQuantity(item.missing))"
              />
            </UTooltip>
          </template>
        </DashboardCardRow>
      </ul>
      <p
        v-if="more > 0"
        class="mt-auto pt-3 text-xs text-muted"
      >
        {{ count('dashboard.missing.more', more) }}
      </p>
    </template>
    <DashboardWidgetEmpty
      v-else-if="hasPhysicalDecks"
      icon="i-lucide-check"
      color="success"
      :title="t('dashboard.missing.complete.title')"
      :description="t('dashboard.missing.complete.description')"
    />
    <DashboardWidgetEmpty
      v-else
      icon="i-lucide-shopping-cart"
      :title="t('dashboard.missing.empty.title')"
      :description="t('dashboard.missing.empty.description')"
    />
  </DashboardWidgetPanel>
</template>
