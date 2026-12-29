<script setup lang="ts">
import type { DashboardResponse } from '~~/shared/dashboard'

const { t, n } = useI18n()
const formatCount = useCount()
const { priceText } = useCardPrice()
usePageTitle('dashboard.title')

// Side by side, so no request waits for another. The profile is the layout's.
const dashboardFetch = useFetch<DashboardResponse>('/api/dashboard', {
  key: 'dashboard',
  headers: import.meta.server ? useRequestHeaders(['cookie']) : undefined,
})
const statusFetch = useAssistantStatus()
const profileFetch = useOwnProfile()
await Promise.all([dashboardFetch, statusFetch, profileFetch])
const { data: dashboard, refresh, pending } = dashboardFetch
const { data: assistantStatus } = statusFetch
const { data: ownProfile } = profileFetch

// The "duelist card" greeting (ADR 0016).
const greeting = computed(() => ownProfile.value?.displayName
  ? t('dashboard.hero.greeting', { name: ownProfile.value.displayName })
  : t('dashboard.hero.greetingNoName'))

const inventoryCount = computed(() => dashboard.value?.inventory.count ?? 0)
const deckCount = computed(() => dashboard.value?.decks.total ?? 0)
const tournamentCount = computed(() => dashboard.value?.tournaments.total ?? 0)

const isFirstRun = computed(() => dashboard.value && inventoryCount.value === 0 && deckCount.value === 0 && tournamentCount.value === 0)

const inventoryValue = computed(() => dashboard.value?.inventory.value ?? null)
const tournament = computed(() => dashboard.value?.tournaments.current ?? null)
const tournamentBadge = computed(() => {
  if (!tournament.value) {
    return { color: 'neutral' as const, label: t('dashboard.cards.tournaments.none') }
  }
  const { status, round, plannedRounds } = tournament.value
  if (status === 'registration') {
    return { color: 'info' as const, label: t('dashboard.cards.tournaments.registration') }
  }
  const current = n(round, 'integer')
  return {
    color: 'success' as const,
    label: plannedRounds === null
      ? t('dashboard.cards.tournaments.roundOpen', { current })
      : t('dashboard.cards.tournaments.round', { current, planned: n(plannedRounds, 'integer') }),
  }
})

const deckBadges = computed(() => {
  const decks = dashboard.value?.decks
  if (!decks || decks.total === 0) {
    return [{ key: 'none', color: 'neutral' as const, label: t('dashboard.cards.decks.none') }]
  }
  return [
    // Without a format there is nothing to say about being legal.
    ...decks.withFormat > 0
      ? [{ key: 'legal', color: decks.legal > 0 ? 'success' as const : 'neutral' as const, label: formatCount('dashboard.cards.decks.legal', decks.legal) }]
      : [],
    ...decks.incomplete > 0
      ? [{ key: 'incomplete', color: 'warning' as const, label: formatCount('dashboard.cards.decks.incomplete', decks.incomplete) }]
      : decks.physical > 0
        ? [{ key: 'complete', color: 'success' as const, label: t('decks.list.status.complete') }]
        : [],
  ]
})

const showsPrices = computed(() => Boolean(dashboard.value?.priceDate) && (
  (inventoryValue.value?.cents ?? 0) > 0 || dashboard.value!.missing.items.some(({ price }) => price !== null)))

interface OnboardingCard {
  key: 'inventory' | 'decks' | 'tournaments'
  icon: string
  title: string
  count: number
  description: string
  cta: string
  to: string
  listTo: string
}

const cards = computed<OnboardingCard[]>(() => [
  {
    icon: 'i-lucide-archive',
    title: t('dashboard.cards.inventory.title'),
    key: 'inventory',
    count: inventoryCount.value,
    description: formatCount('dashboard.cards.inventory.count', inventoryCount.value),
    cta: t('dashboard.cards.inventory.cta'),
    to: '/inventory/quick-entry',
    listTo: '/inventory',
  },
  {
    icon: 'i-lucide-layers',
    title: t('dashboard.cards.decks.title'),
    key: 'decks',
    count: deckCount.value,
    description: formatCount('dashboard.cards.decks.count', deckCount.value),
    cta: t('dashboard.cards.decks.cta'),
    to: '/decks?new=1',
    listTo: '/decks',
  },
  {
    icon: 'i-lucide-trophy',
    title: t('dashboard.cards.tournaments.title'),
    key: 'tournaments',
    count: tournamentCount.value,
    description: formatCount('dashboard.cards.tournaments.count', tournamentCount.value),
    cta: t('dashboard.cards.tournaments.cta'),
    to: '/tournaments/new',
    listTo: '/tournaments',
  },
])
</script>

<template>
  <div class="space-y-6 lg:space-y-8">
    <!-- The "duelist card": who is playing, on a lit arena surface. -->
    <section class="arena-surface relative overflow-hidden rounded-xl border border-default shadow-panel">
      <LayoutArcaneRings class="absolute top-1/2 -right-28 size-[26rem] -translate-y-1/2 opacity-80 max-md:-top-24 max-md:-right-48 max-md:translate-y-0 xl:right-0" />
      <div class="absolute top-1/2 right-20 hidden -translate-y-1/2 md:block xl:right-[9.5rem]">
        <LayoutCardFan card-class="w-16 xl:w-[4.5rem]" />
      </div>

      <div class="relative flex flex-col gap-5 p-6 sm:flex-row sm:items-center sm:p-8 md:pe-56">
        <ProfileAvatar
          v-if="ownProfile"
          :name="ownProfile.displayName"
          :handle="ownProfile.handle"
          size="3xl"
          class="size-16 shrink-0 text-[1.75rem] ring-2 ring-secondary/70 ring-offset-4 ring-offset-bg"
        />
        <div class="min-w-0">
          <h1 class="text-[0.6875rem] font-semibold tracking-[0.18em] text-secondary uppercase">
            {{ t('dashboard.title') }}
          </h1>
          <p class="mt-1.5 font-display text-[clamp(1.625rem,1.2rem+1.8vw,2.625rem)] leading-tight font-semibold break-words text-highlighted">
            {{ greeting }}
          </p>
          <p
            v-if="ownProfile"
            class="mt-1 text-sm text-muted"
          >
            {{ t('sharing.handle', { handle: ownProfile.handle }) }}
          </p>
          <p class="mt-3 max-w-2xl text-sm leading-6 text-toned">
            {{ t('dashboard.description') }}
          </p>
        </div>
      </div>

      <div
        class="gold-hairline absolute inset-x-0 bottom-0"
        aria-hidden="true"
      />
    </section>

    <section
      v-if="isFirstRun"
      class="panel flex flex-col gap-4 p-5 shadow-glow-gold sm:flex-row sm:items-center sm:p-6"
    >
      <span class="flex size-11 shrink-0 items-center justify-center rounded-full bg-secondary/10 text-secondary ring-1 ring-secondary/30">
        <UIcon
          name="i-lucide-sparkles"
          class="size-5"
          aria-hidden="true"
        />
      </span>
      <div class="min-w-0 flex-1">
        <h2 class="text-base font-semibold text-highlighted">
          {{ t('dashboard.firstRun.title') }}
        </h2>
        <p class="mt-1 text-sm leading-6 text-muted">
          {{ t('dashboard.firstRun.description') }}
        </p>
      </div>
      <UButton
        icon="i-lucide-zap"
        size="lg"
        class="btn-summon shrink-0 justify-center"
        :label="t('dashboard.firstRun.cta')"
        to="/inventory/quick-entry"
      />
    </section>

    <UAlert
      v-if="!dashboard"
      color="error"
      variant="subtle"
      icon="i-lucide-triangle-alert"
      :title="t('dashboard.error')"
      :actions="[{ label: t('common.retry'), color: 'neutral', variant: 'outline', loading: pending, onClick: () => refresh() }]"
    />

    <div
      v-if="dashboard"
      class="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3"
    >
      <article
        v-for="card in cards"
        :key="card.to"
        class="group panel relative flex flex-col p-5 transition-[box-shadow,border-color] duration-200 hover:border-primary/40 hover:shadow-lift"
      >
        <div class="flex items-center justify-between gap-3">
          <h2 class="flex min-w-0 items-center gap-3 text-sm font-semibold text-highlighted">
            <span class="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary ring-1 ring-primary/25">
              <UIcon
                :name="card.icon"
                class="size-[1.125rem]"
                aria-hidden="true"
              />
            </span>
            <NuxtLink
              :to="card.listTo"
              class="stretched-link truncate rounded-sm transition-colors group-hover:text-primary"
            >
              {{ card.title }}
            </NuxtLink>
          </h2>
          <UIcon
            name="i-lucide-arrow-up-right"
            class="size-4 shrink-0 text-dimmed transition-colors group-hover:text-primary"
            aria-hidden="true"
          />
        </div>

        <p class="lp-counter mt-6 self-start">
          {{ n(card.count, 'integer') }}
        </p>
        <p class="mt-2 text-sm text-muted">
          {{ card.description }}
        </p>

        <!-- One line under the count (#240), always there, so the three cards look alike. -->
        <div class="mt-3 flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
          <template v-if="card.key === 'inventory'">
            <p
              v-if="inventoryValue"
              data-testid="dashboard-value"
            >
              {{ t('dashboard.cards.inventory.value') }}
              <span class="font-numeric font-semibold tracking-[0.04em] text-highlighted tabular-nums">{{ inventoryValue.cents > 0 ? priceText(inventoryValue) : t('dashboard.noPrice') }}</span>
            </p>
            <p v-if="inventoryValue && inventoryValue.unpriced > 0">
              {{ formatCount('inventory.price.unpriced', inventoryValue.unpriced) }}
            </p>
          </template>
          <template v-else-if="card.key === 'decks'">
            <UBadge
              v-for="badge in deckBadges"
              :key="badge.key"
              :color="badge.color"
              variant="subtle"
              :label="badge.label"
              :data-status="badge.key"
            />
          </template>
          <template v-else>
            <UBadge
              :color="tournamentBadge.color"
              variant="subtle"
              :label="tournamentBadge.label"
              data-testid="dashboard-tournament"
            />
            <p
              v-if="tournament"
              class="min-w-0 wrap-anywhere"
            >
              <NuxtLink
                :to="`/tournaments/${tournament.id}`"
                class="tap-area relative z-10 rounded-sm text-default hover:text-primary hover:underline"
              >{{ tournament.name }}</NuxtLink>
              <template v-if="tournament.deckName">
                {{ ` ${t('dashboard.cards.tournaments.deck', { deck: tournament.deckName })}` }}
              </template>
            </p>
          </template>
        </div>

        <div class="flex-1" />
        <UButton
          class="relative z-10 mt-5 justify-center"
          color="neutral"
          variant="outline"
          :label="card.cta"
          :to="card.to"
        />
      </article>
    </div>

    <div
      v-if="dashboard"
      class="space-y-2"
    >
      <!-- Without prices there is no third widget; with three in two columns, the last one is wide. -->
      <div
        class="grid gap-4 md:grid-cols-2"
        :class="dashboard.priceDate ? 'xl:grid-cols-3 md:max-xl:*:last:col-span-2' : ''"
      >
        <DashboardRecentDecks :decks="dashboard.decks.recent" />
        <DashboardMissingCards
          :missing="dashboard.missing"
          :has-physical-decks="dashboard.decks.physical > 0"
          :hide-prices="!dashboard.priceDate"
        />
        <DashboardTopCards
          v-if="dashboard.priceDate"
          :cards="dashboard.topCards"
          :has-inventory="inventoryCount > 0"
        />
      </div>
      <InventoryPriceSource
        v-if="dashboard.priceDate && showsPrices"
        :date="dashboard.priceDate"
        class="block text-end"
      />
    </div>

    <DashboardAssistantBar
      v-if="assistantStatus?.chat"
      :has-decks="deckCount > 0"
    />
  </div>
</template>
