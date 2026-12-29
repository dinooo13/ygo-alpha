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
          <div class="flex items-baseline gap-1">
            <p class="truncate">
              <span class="font-semibold text-default tabular-nums">{{ t('dashboard.missing.copies', { count: n(item.missing, 'integer') }) }}</span>
              <span aria-hidden="true"> · </span>{{ item.decks[0] }}
            </p>
            <!-- All the decks, on hover, focus and tap, as on the deck page. On
                 phones it is wide enough to tap, since the row is a link too. -->
            <UPopover
              v-if="item.decks.length > 1"
              mode="hover"
              enable-touch
              :open-delay="150"
              :content="{ side: 'top', align: 'end' }"
            >
              <button
                type="button"
                class="tap-area relative z-10 shrink-0 rounded-sm tabular-nums max-lg:-mx-4 max-lg:px-4 underline decoration-dotted underline-offset-2"
                :aria-label="t('dashboard.missing.allDecks', { decks: item.decks.join(', ') })"
              >
                {{ t('dashboard.missing.moreDecks', { count: n(item.decks.length - 1, 'integer') }) }}
              </button>
              <template #content>
                <ul class="max-h-64 max-w-72 space-y-0.5 overflow-y-auto p-3 text-sm text-default">
                  <li
                    v-for="(name, index) in item.decks"
                    :key="index"
                    class="wrap-anywhere"
                  >
                    {{ name }}
                  </li>
                </ul>
              </template>
            </UPopover>
          </div>
          <p
            v-if="wishlist.errorFor(item.catalogCardId)"
            role="alert"
            class="text-error"
          >
            {{ wishlist.errorFor(item.catalogCardId) }}
          </p>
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
