<script setup lang="ts">
/**
 * "Besitz: x" above a card's "Zum Inventar" button (#187): the copies the
 * user owns across all printings and collections. The line keeps its height
 * when there is nothing to show (no copies, still loading, request failed),
 * so a tile or a button row never moves when the count appears.
 *
 * With `cardId` and `cardName`, the count links to the card's panel in the
 * inventory (`/inventory?card=`), which lists every owned row. The link sits
 * above a tile's stretched link (`relative z-10`). Below `lg` its hit box
 * grows into the empty space above and below the line, never over the
 * buttons below it or what is above it: 32px tall on the tile (up to the
 * chips) and 40px in the overlay (up to the footer's edge). The gaps leave no
 * more room for the 44px of ADR 0016.
 */
const props = withDefaults(defineProps<{
  count?: number
  size?: 'xs' | 'sm'
  cardId?: number
  cardName?: string
}>(), {
  count: undefined,
  size: 'xs',
  cardId: undefined,
  cardName: undefined,
})

const { t, n } = useI18n()

const visible = computed(() => props.count !== undefined && props.count >= 1)
const linked = computed(() => visible.value && props.cardId !== undefined && props.cardName !== undefined)
const to = computed(() => ({ path: '/inventory', query: { card: String(props.cardId) } }))
const label = computed(() => t('card.ownedLink', { count: n(props.count ?? 0, 'integer'), name: props.cardName }))
</script>

<template>
  <p
    class="flex min-w-0 text-muted"
    data-testid="owned-line"
    :class="size === 'sm' ? 'h-5 text-sm leading-5' : 'h-4 text-xs leading-4'"
  >
    <NuxtLink
      v-if="linked"
      :to="to"
      :aria-label="label"
      data-testid="owned-link"
      class="group/owned relative z-10 inline-flex min-w-0 items-center gap-1 rounded-sm transition-colors hover:text-primary max-lg:after:absolute max-lg:after:inset-x-0 max-lg:after:-bottom-1"
      :class="size === 'sm' ? 'max-lg:after:-top-4' : 'max-lg:after:-top-3'"
    >
      <span
        class="truncate group-hover/owned:underline"
        data-testid="owned-count"
      >
        <i18n-t
          keypath="card.owned"
          scope="global"
        >
          <template #count>
            <span class="font-semibold tabular-nums text-default group-hover/owned:text-primary">{{ n(count!, 'integer') }}</span>
          </template>
        </i18n-t>
      </span>
      <UIcon
        name="i-lucide-arrow-right"
        class="size-3 shrink-0"
        aria-hidden="true"
      />
    </NuxtLink>
    <span
      v-else-if="visible"
      class="truncate"
      data-testid="owned-count"
    >
      <i18n-t
        keypath="card.owned"
        scope="global"
      >
        <template #count>
          <span class="font-semibold tabular-nums text-default">{{ n(count!, 'integer') }}</span>
        </template>
      </i18n-t>
    </span>
  </p>
</template>
