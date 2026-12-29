<script setup lang="ts">
import { isSpellTrapProperty } from '~~/shared/card-property'

/**
 * "Zauber-/Fallenart" (Continuous, Counter, …, #239). The API keeps it in the
 * same list as the monster types, so this and the "Monsterart" menu
 * (`CardFacetFilters` with `monster-races`) each change their part of one
 * `race` model: "Drache" and "Permanent" together find both.
 */
const props = defineProps<{
  /** The `race` facet, monster types included. */
  races: string[]
}>()

const race = defineModel<string[]>('race', { required: true })

const { t } = useI18n()
const { cardValueOptions } = useCardText()

const items = computed(() => cardValueOptions('race', props.races.filter(isSpellTrapProperty)))
const selection = computed({
  get: () => race.value.filter(isSpellTrapProperty),
  set: (value: string[]) => {
    race.value = [...race.value.filter(item => !isSpellTrapProperty(item)), ...value]
  },
})
</script>

<template>
  <UFormField
    v-if="items.length > 0 || selection.length > 0"
    :label="t('card.field.property')"
  >
    <USelectMenu
      v-model="selection"
      multiple
      value-key="value"
      :items="items"
      :placeholder="t('card.moreFilters.any')"
      :aria-label="t('card.field.property')"
      class="w-full"
    />
  </UFormField>
</template>
