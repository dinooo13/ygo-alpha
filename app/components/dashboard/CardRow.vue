<script setup lang="ts">
/** A card in a dashboard widget (#240): the whole row is a link, `action` sits above it. */
import type { CardPrice } from '~~/shared/card-price'

const props = defineProps<{
  card: { name: string, nameDe: string | null, imageSmall: string | null, imageDe: string | null }
  to: string
  /** null = no price ("—"); left out while prices are off. */
  price?: CardPrice | null
}>()

const { t } = useI18n()
const { cardName } = useCardText()
const { priceText } = useCardPrice()

const name = computed(() => cardName(props.card))
</script>

<template>
  <li class="group relative flex items-center gap-3 py-2 last:pb-0">
    <CardThumb
      aria-hidden="true"
      size="xs"
      :src="card.imageSmall"
      :src-de="card.imageDe"
      :alt="name"
    />
    <div class="min-w-0 flex-1">
      <NuxtLink
        :to="to"
        class="stretched-link line-clamp-2 rounded-sm text-sm font-medium wrap-anywhere text-highlighted transition-colors group-hover:text-primary"
        :title="name"
      >
        {{ name }}
      </NuxtLink>
      <p class="truncate text-xs text-muted">
        <slot />
      </p>
    </div>
    <span
      v-if="price !== undefined"
      class="shrink-0 font-numeric text-sm font-semibold tracking-[0.04em] tabular-nums"
      :class="price ? 'text-highlighted' : 'text-muted'"
      data-testid="dashboard-price"
    >
      <template v-if="price">{{ priceText(price) }}</template>
      <template v-else>
        <span aria-hidden="true">{{ t('dashboard.noPrice') }}</span>
        <span class="sr-only">{{ t('inventory.price.product.noPrice') }}</span>
      </template>
    </span>
    <slot name="action" />
  </li>
</template>
