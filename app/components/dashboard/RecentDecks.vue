<script setup lang="ts">
/**
 * The last updated decks and how ready they are (#240). The ownership pills are
 * the deck list's (`useDeckStatus`), so both always say the same. "Ready" is
 * more than owning the cards: the deck is legal in its format, too.
 */
import type { DashboardDeck } from '~~/shared/dashboard'

defineProps<{ decks: DashboardDeck[] }>()

const { t, n } = useI18n()
const { formatName } = useFormatLabel()
const statusPills = useDeckStatus()

/** The pills under the name: a complete deck says so in its "40/40 owned". */
function pills(deck: DashboardDeck) {
  const ownership = statusPills(deck).filter(({ key }) => key !== 'complete')
  if (deck.complete && deck.legal) {
    return [{ key: 'ready', label: t('dashboard.decks.ready'), color: 'success' as const, icon: 'i-lucide-check' }]
  }
  return deck.legal === false && deck.cardCount > 0
    ? [{ key: 'notLegal', label: t('validation.badge.notLegal'), color: 'error' as const, icon: undefined }, ...ownership]
    : ownership
}
</script>

<template>
  <DashboardWidgetPanel
    :title="t('dashboard.decks.title')"
    :link="{ label: t('dashboard.decks.link'), to: '/decks' }"
  >
    <ul
      v-if="decks.length > 0"
      class="divide-y divide-default"
    >
      <li
        v-for="deck in decks"
        :key="deck.id"
        class="group relative py-3 last:pb-0"
        data-testid="dashboard-deck"
      >
        <div class="flex items-start justify-between gap-3">
          <NuxtLink
            :to="`/decks/${deck.id}`"
            class="stretched-link line-clamp-2 min-w-0 rounded-sm text-sm font-medium break-words text-highlighted transition-colors group-hover:text-primary"
          >
            {{ deck.name }}
          </NuxtLink>
          <UBadge
            v-if="deck.physical && deck.cardCount > 0"
            :color="deck.missingCount === 0 ? 'success' : 'warning'"
            variant="subtle"
            class="shrink-0 tabular-nums"
            :label="t('dashboard.decks.owned', { owned: n(deck.cardCount - deck.missingCount, 'integer'), total: n(deck.cardCount, 'integer') })"
          />
        </div>
        <div class="mt-2 flex flex-wrap items-center gap-1.5">
          <UBadge
            v-if="deck.formatName"
            color="neutral"
            variant="subtle"
            icon="i-lucide-scroll-text"
            :label="formatName({ id: deck.formatId, name: deck.formatName })"
          />
          <UBadge
            v-for="pill in pills(deck)"
            :key="pill.key"
            :color="pill.color"
            variant="subtle"
            :icon="pill.icon"
            :label="pill.label"
            :data-status="pill.key"
          />
        </div>
      </li>
    </ul>
    <DashboardWidgetEmpty
      v-else
      icon="i-lucide-layers"
      :title="t('dashboard.decks.empty.title')"
      :description="t('dashboard.decks.empty.description')"
    />
  </DashboardWidgetPanel>
</template>
