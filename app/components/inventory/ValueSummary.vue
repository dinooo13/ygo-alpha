<script setup lang="ts">
/**
 * What the shown cards are worth at Cardmarket's prices (ADR 0043): the sum
 * over all copies, how many of them have no price, and the source. A range
 * counts with its lowest price, so the sum then reads "from …".
 */
import type { CopiesValue } from '~~/shared/card-price'

defineProps<{
  value: CopiesValue
  /** The day of the prices, `YYYY-MM-DD`. */
  date: string
}>()

const { t } = useI18n()
const count = useCount()
const { priceText } = useCardPrice()
</script>

<template>
  <span
    class="flex flex-wrap items-baseline gap-x-3 gap-y-0.5"
    data-testid="inventory-value"
  >
    <span
      v-if="value.cents > 0"
      class="text-sm"
    >
      {{ t('inventory.price.value') }}
      <span class="font-numeric font-semibold tracking-[0.04em] text-highlighted tabular-nums">{{ priceText(value) }}</span>
    </span>
    <span v-if="value.unpriced > 0">{{ count('inventory.price.unpriced', value.unpriced) }}</span>
    <InventoryPriceSource :date="date" />
  </span>
</template>
