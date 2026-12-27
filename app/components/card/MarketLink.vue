<script setup lang="ts">
/**
 * A link to the card's Cardmarket page in a new tab (#185): the wishlist
 * row, the inventory's list rows and gallery tiles, and the inventory's
 * detail panel. A cart icon with a tooltip on every page (#199): that is
 * where the card is bought. Built from the English card name in `shared/cardmarket.ts`,
 * in the interface language; it points at the card, not a printing (see
 * there). It sits above a row's or tile's stretched link (`relative z-10`).
 */
import { cardmarketCardUrl } from '~~/shared/cardmarket'
import { DEFAULT_APP_LOCALE, isAppLocale } from '~~/shared/locale'

// The tooltip renders no element of its own: a parent's class goes to the
// button either way.
defineOptions({ inheritAttrs: false })

const props = withDefaults(defineProps<{
  /** The English catalog name; the URL is built from it. */
  name: string
  /** The name as shown (German when there is one), for the aria-label. */
  displayName: string
  size?: 'xs' | 'sm' | 'md'
  variant?: 'ghost' | 'outline'
}>(), {
  size: 'xs',
  variant: 'ghost',
})

// The interface language as `useUiLocale` reads it, without its cookie and
// profile refs: this renders once per row and tile.
const { t, locale } = useI18n()
const href = computed(() => cardmarketCardUrl(props.name, isAppLocale(locale.value) ? locale.value : DEFAULT_APP_LOCALE))
</script>

<template>
  <UTooltip :text="t('card.cardmarketTooltip')">
    <UButton
      :to="href"
      external
      target="_blank"
      rel="noopener noreferrer"
      icon="i-lucide-shopping-cart"
      color="neutral"
      :variant="variant"
      :size="size"
      :aria-label="t('card.cardmarket', { name: displayName })"
      v-bind="$attrs"
      class="tap-target relative z-10"
    />
  </UTooltip>
</template>
