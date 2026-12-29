<script setup lang="ts">
/** The most expensive printings the user owns (#240), by Cardmarket's trend price (ADR 0043). */
import type { DashboardTopCard } from '~~/shared/dashboard'
import { printingLabel } from '~~/shared/printing'

defineProps<{
  cards: DashboardTopCard[]
  /** The inventory has cards, only none with a price. */
  hasInventory: boolean
}>()

const { t } = useI18n()
</script>

<template>
  <DashboardWidgetPanel
    :title="t('dashboard.topCards.title')"
    :link="{ label: t('dashboard.topCards.link'), to: '/inventory?sort=-price' }"
  >
    <ul
      v-if="cards.length > 0"
      class="divide-y divide-default"
    >
      <DashboardCardRow
        v-for="(card, index) in cards"
        :key="index"
        :card="card"
        :to="`/inventory?card=${card.catalogCardId}`"
        :price="card.price"
        data-testid="dashboard-top-card"
      >
        <p class="truncate">
          {{ printingLabel(card) }}
        </p>
      </DashboardCardRow>
    </ul>
    <DashboardWidgetEmpty
      v-else
      icon="i-lucide-gem"
      :title="hasInventory ? t('dashboard.topCards.unpriced.title') : t('dashboard.topCards.empty.title')"
      :description="hasInventory ? t('dashboard.topCards.unpriced.description') : t('dashboard.topCards.empty.description')"
    />
  </DashboardWidgetPanel>
</template>
