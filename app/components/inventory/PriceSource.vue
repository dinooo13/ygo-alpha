<script setup lang="ts">
/**
 * Where the prices next to it come from and from which day (ADR 0043). Stands
 * wherever prices are shown: Cardmarket is named and linked as their source.
 */
import { cardmarketHomeUrl } from '~~/shared/card-price'
import { formatIsoDate } from '~/utils/rule-description'
import { DEFAULT_APP_LOCALE, isAppLocale } from '~~/shared/locale'

const props = defineProps<{
  /** `YYYY-MM-DD` */
  date: string
}>()

const { t, d, locale } = useI18n()
const href = computed(() => cardmarketHomeUrl(isAppLocale(locale.value) ? locale.value : DEFAULT_APP_LOCALE))
const dateText = computed(() => formatIsoDate({ t, d }, props.date))
</script>

<template>
  <i18n-t
    keypath="inventory.price.source"
    tag="span"
    scope="global"
    class="text-xs text-muted"
  >
    <template #cardmarket>
      <a
        :href="href"
        target="_blank"
        rel="noopener noreferrer"
        class="underline underline-offset-2 hover:text-default"
        :aria-label="t('inventory.price.sourceLink')"
      >Cardmarket</a>
    </template>
    <template #date>
      {{ dateText }}
    </template>
  </i18n-t>
</template>
