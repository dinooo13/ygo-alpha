<script setup lang="ts">
import { UNKNOWN_PRINTING_FILTER } from '~~/shared/printing'
import { rarityLabel } from '~~/shared/rarity'

/** The rarity filter of the catalog and the inventory (#239), a multi-select over the rarities there are. */
const props = defineProps<{
  /** Rarity keys, in `RARITIES` order. */
  rarities: string[]
  /** Offers the copies without a rarity, too (`UNKNOWN_PRINTING_FILTER`). */
  unknown?: boolean
}>()

const rarity = defineModel<string[]>({ required: true })

const { t } = useI18n()

const items = computed(() => [
  ...(props.unknown ? [{ label: t('inventory.rarity.unknown'), value: UNKNOWN_PRINTING_FILTER }] : []),
  ...props.rarities.map(value => ({ label: rarityLabel(value) ?? value, value })),
])
</script>

<template>
  <UFormField
    v-if="rarities.length > 0 || rarity.length > 0"
    :label="t('card.field.rarity')"
  >
    <USelectMenu
      v-model="rarity"
      multiple
      value-key="value"
      :items="items"
      :placeholder="t('card.moreFilters.any')"
      :aria-label="t('card.field.rarity')"
      class="w-full"
    />
  </UFormField>
</template>
